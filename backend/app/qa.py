"""問答流程（手冊 UC-04、圖 6-1-8／6-1-9、FR-13～FR-16）。

一次提問：
  1. 交易 A：鎖住這位使用者（advisory lock）→ 檢查今日次數 → 建立 pending 提問。
     pending 也算進今日次數，兩個請求同時送出也不會超過上限；失敗（failed）與常見問題快取命中不扣次數
     （快取命中不呼叫 AI 服務、沒有成本；手冊是快取命中也計入，見 docs/requirements.md）。
  2. 常見問題快取（只用於沒有對話歷史的提問）
       第一層：正規化後文字完全相同 → 不呼叫 AI 服務
       第二層：問題向量與快取問題的餘弦相似度 ≥ 0.95
  3. 兩層都沒命中：只在這門課、已完成處理的影片裡找最相近的 15 個片段 → 生成回答
  4. 交易 B：寫入回答與引用片段快照；可回答、且沒有對話歷史的才寫入快取（拒答不快取）
"""
import json
import logging
import unicodedata

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import coins
from .config import settings
from .db import pool
from .pipeline import PipelineError
from .pipeline.embedding import EMBEDDING_RULE, embed_texts, query_text, to_pgvector
from .pipeline.generation import NO_MATCH_ANSWER, Evidence, generate_answer

log = logging.getLogger(__name__)

NOT_READY_ANSWER = "這門課的影片還沒有可以搜尋的內容，請等教師上傳的影片處理完成後再提問。"


class QAError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def normalize_question(text: str) -> str:
    """全形轉半形、英文轉小寫、去掉空白與標點，讓「什麼是外鍵？」與「什麼是外鍵」視為同一題。"""
    text = unicodedata.normalize("NFKC", text).lower()
    return "".join(ch for ch in text if not (ch.isspace() or unicodedata.category(ch).startswith("P")))


def clear_course_faqs(cur, course_ids) -> int:
    """影片處理完成、重新辨識、掛載或解除掛載時清除相關課程的快取（FR-16）。"""
    cur.execute("DELETE FROM faqs WHERE course_id = ANY(%s)", (list(course_ids),))
    cleared = cur.rowcount
    # 教 AI 學弟的建議主題也依影片內容產生，一起作廢（v0.13）
    cur.execute("UPDATE courses SET teach_topics = NULL WHERE course_id = ANY(%s)", (list(course_ids),))
    return cleared


def clear_faqs_for_video(cur, video_id: int) -> None:
    cur.execute("DELETE FROM faqs WHERE course_id IN (SELECT course_id FROM course_videos WHERE video_id = %s)",
                (video_id,))
    cur.execute("UPDATE courses SET teach_topics = NULL "
                "WHERE course_id IN (SELECT course_id FROM course_videos WHERE video_id = %s)", (video_id,))


def used_today(cur, user_id: int) -> int:
    """今天用掉的次數：不含失敗與常見問題快取命中（未拍板 candidate）。"""
    cur.execute(
        """SELECT count(*) AS n FROM questions
           WHERE user_id = %s AND status <> 'failed' AND NOT from_faq
             AND (asked_at AT TIME ZONE 'Asia/Taipei')::date = (now() AT TIME ZONE 'Asia/Taipei')::date""",
        (user_id,),
    )
    return cur.fetchone()["n"]


def has_limit(user: dict) -> bool:
    """預設不限次數（DAILY_QUESTION_LIMIT=0，使用者決定：學習不該被題數限制）。
    設成正數時只限制學生；教師與管理員在自己的課程測試問答不受限。"""
    return settings.daily_question_limit > 0 and user["role"] == "student"


# ---------------------------------------------------------------- 1. 建立提問

def create_question(user: dict, course_id: int, text: str, conversation_id: int | None,
                    channel: str = "web") -> dict:
    """建立提問。網頁的提問屬於某個對話串；LINE 的提問不分對話串（追問脈絡見 _history）。"""
    text = text.strip()
    if not text:
        raise QAError(400, "question_empty", "請輸入問題")
    if len(text) > settings.question_max_chars:
        raise QAError(400, "question_too_long", f"問題最多 {settings.question_max_chars} 個字")

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(%s)", (user["user_id"],))
        if has_limit(user) and used_today(cur, user["user_id"]) >= settings.daily_question_limit:
            raise QAError(429, "daily_limit_exceeded",
                          f"今天的 {settings.daily_question_limit} 次提問已用完，明天再來"
                          "（網頁與 LINE 合併計算；直接由常見問題回覆的不計）")
        if channel == "line":
            conversation_id = None
        elif conversation_id is not None:
            cur.execute("SELECT conversation_id FROM conversations WHERE conversation_id = %s AND user_id = %s "
                        "AND course_id = %s", (conversation_id, user["user_id"], course_id))
            if cur.fetchone() is None:
                raise QAError(403, "conversation_access_denied", "找不到這個對話")
            cur.execute("UPDATE conversations SET updated_at = now() WHERE conversation_id = %s", (conversation_id,))
        else:
            cur.execute("INSERT INTO conversations (user_id, course_id, title) VALUES (%s, %s, %s) "
                        "RETURNING conversation_id", (user["user_id"], course_id, text[:40]))
            conversation_id = cur.fetchone()["conversation_id"]
        cur.execute(
            """INSERT INTO questions (user_id, course_id, conversation_id, channel, question_text)
               VALUES (%s, %s, %s, %s, %s) RETURNING question_id""",
            (user["user_id"], course_id, conversation_id, channel, text),
        )
        question_id = cur.fetchone()["question_id"]
        cur.execute("INSERT INTO usage_logs (user_id, course_id, event, metadata) VALUES (%s, %s, 'ask', %s)",
                    (user["user_id"], course_id, Jsonb({"question_id": question_id, "channel": channel})))
    return {"question_id": question_id, "conversation_id": conversation_id}


# ---------------------------------------------------------------- 2～4. 回答

def _history(cur, question: dict) -> list[tuple[str, str]]:
    if question["channel"] == "line":
        # LINE：目前課程、切換課程之後的最近幾題（手冊：切換課程時清空對話紀錄）
        cur.execute(
            """SELECT q.question_text, q.answer_text FROM questions q
               JOIN line_accounts la ON la.user_id = q.user_id
               WHERE q.user_id = %s AND q.course_id = %s AND q.channel = 'line' AND q.question_id < %s
                 AND q.asked_at >= la.context_since AND q.status IN ('answered', 'no_match')
               ORDER BY q.question_id DESC LIMIT %s""",
            (question["user_id"], question["course_id"], question["question_id"], settings.qa_history_turns),
        )
        return [(r["question_text"], r["answer_text"]) for r in reversed(cur.fetchall())]
    cur.execute(
        """SELECT question_text, answer_text FROM questions
           WHERE conversation_id = %s AND question_id < %s AND status IN ('answered', 'no_match')
           ORDER BY question_id DESC LIMIT %s""",
        (question["conversation_id"], question["question_id"], settings.qa_history_turns),
    )
    return [(r["question_text"], r["answer_text"]) for r in reversed(cur.fetchall())]


def _faq_by_text(cur, course_id: int, normalized: str) -> dict | None:
    cur.execute("SELECT faq_id, answer_text, sources FROM faqs WHERE course_id = %s AND normalized_question = %s",
                (course_id, normalized))
    return cur.fetchone()


def _faq_by_vector(cur, course_id: int, qvec: str) -> dict | None:
    cur.execute(
        """SELECT faq_id, answer_text, sources, 1 - (question_embedding <=> %s::vector) AS similarity
           FROM faqs WHERE course_id = %s AND question_embedding IS NOT NULL
           ORDER BY question_embedding <=> %s::vector LIMIT 1""",
        (qvec, course_id, qvec),
    )
    row = cur.fetchone()
    return row if row and row["similarity"] >= settings.faq_similarity else None


def _retrieve(cur, course_id: int, qvec: str, k: int | None = None) -> list[dict]:
    # pgvector 0.6 的 HNSW 先取 ef_search 個最近鄰再套用 WHERE；調高 ef_search，
    # 避免其他課程的片段佔滿候選名單、使這門課取不到 15 個
    cur.execute("SET LOCAL hnsw.ef_search = 200")
    cur.execute(
        """SELECT s.segment_id, s.video_id, v.title AS video_title, s.start_sec, s.end_sec, s.text, s.source,
                  1 - (s.embedding <=> %(q)s::vector) AS score
           FROM segments s
           JOIN videos v         ON v.video_id = s.video_id AND v.status = 'completed'
           JOIN course_videos cv ON cv.video_id = s.video_id AND cv.course_id = %(c)s
           WHERE s.embedding IS NOT NULL AND s.embedding_model = %(rule)s
           ORDER BY s.embedding <=> %(q)s::vector
           LIMIT %(k)s""",
        {"q": qvec, "c": course_id, "rule": EMBEDDING_RULE, "k": k or settings.qa_top_k},
    )
    return cur.fetchall()


def _ask_reward(cur, question_id: int) -> None:
    """問 AI 的學分幣：快取命中、no_match、failed 不發；同一天同一門課問題文字完全相同只發一次。"""
    user_id, course_id, text = cur.execute(
        "SELECT user_id, course_id, question_text FROM questions WHERE question_id = %s", (question_id,)).fetchone()
    duplicate = cur.execute(
        """SELECT 1 FROM coin_transactions t JOIN questions q ON t.source_ref = 'question:' || q.question_id
           WHERE t.user_id = %s AND t.source_type = 'ask' AND q.course_id = %s AND q.question_text = %s
             AND t.created_at >= %s LIMIT 1""",
        (user_id, course_id, text, coins.today_start())).fetchone()
    if not duplicate:
        coins.award(cur, user_id, "ask", f"question:{question_id}", course_id)


def _finish(question_id: int, status: str, answer: str | None, sources: list[dict], from_faq: bool = False,
            error_code: str | None = None, faq: dict | None = None, result=None) -> None:
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM question_sources WHERE question_id = %s", (question_id,))
        cur.execute(
            """UPDATE questions SET status = %s, answer_text = %s, from_faq = %s, error_code = %s,
                                    answered_at = CASE WHEN %s = 'failed' THEN NULL ELSE now() END,
                                    prompt_tokens = %s, output_tokens = %s
               WHERE question_id = %s""",
            (status, answer, from_faq, error_code, status,
             getattr(result, "prompt_tokens", None), getattr(result, "output_tokens", None), question_id),
        )
        if status == "answered" and not from_faq:
            _ask_reward(cur, question_id)
        if sources:
            cur.executemany(
                """INSERT INTO question_sources (question_id, rank, segment_id, video_id, video_title,
                                                 start_sec, end_sec, excerpt, score, source)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                [(question_id, i + 1, s.get("segment_id"), s["video_id"], s["video_title"], s["start_sec"],
                  s["end_sec"], s["excerpt"], s.get("score"), s.get("source", "speech"))
                 for i, s in enumerate(sources)],
            )
        if faq:
            cur.execute(
                """INSERT INTO faqs (course_id, normalized_question, question_text, answer_text, sources,
                                     question_embedding)
                   VALUES (%s, %s, %s, %s, %s, %s::vector)
                   ON CONFLICT (course_id, normalized_question) DO NOTHING""",
                (faq["course_id"], faq["normalized"], faq["question_text"], answer, Jsonb(sources), faq["qvec"]),
            )


def _faq_hit(cur, faq: dict, question_id: int) -> None:
    cur.execute("UPDATE faqs SET hit_count = hit_count + 1, last_hit_at = now() WHERE faq_id = %s", (faq["faq_id"],))
    sources = faq["sources"] if isinstance(faq["sources"], list) else json.loads(faq["sources"])
    cur.connection.commit()
    _finish(question_id, "answered", faq["answer_text"], sources, from_faq=True)


def answer_question(question_id: int) -> None:
    """執行回答流程；可預期的失敗記為 failed（不扣次數），學生可按「重新產生」。
    非預期的錯誤也記為 failed，避免提問卡在 pending（pending 會算進今日次數）。"""
    try:
        _answer(question_id)
    except Exception:
        log.exception("question %s: unexpected error", question_id)
        _finish(question_id, "failed", None, [], error_code="internal_error")


def _answer(question_id: int) -> None:
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM questions WHERE question_id = %s", (question_id,))
        q = cur.fetchone()
        history = _history(cur, q)
        normalized = normalize_question(q["question_text"])

        # 第一層快取：文字完全相同（不呼叫 AI 服務）
        if not history and (faq := _faq_by_text(cur, q["course_id"], normalized)):
            return _faq_hit(cur, faq, question_id)

        try:
            qvec = to_pgvector(embed_texts([query_text(q["question_text"])])[0])
        except PipelineError as e:
            conn.commit()
            return _finish(question_id, "failed", None, [], error_code=e.code)

        # 第二層快取：語意相似
        if not history and (faq := _faq_by_vector(cur, q["course_id"], qvec)):
            return _faq_hit(cur, faq, question_id)

        rows = _retrieve(cur, q["course_id"], qvec)
        conn.commit()

    if not rows:
        return _finish(question_id, "no_match", NOT_READY_ANSWER, [])

    evidences = [Evidence(i + 1, r["video_title"], float(r["start_sec"]), float(r["end_sec"]), r["text"],
                          r["source"]) for i, r in enumerate(rows)]
    try:
        result = generate_answer(q["question_text"], evidences, history)
    except PipelineError as e:
        log.warning("question %s: generation failed %s", question_id, e.code)
        return _finish(question_id, "failed", None, [], error_code=e.code)

    if result.no_match:
        return _finish(question_id, "no_match", NO_MATCH_ANSWER, [], result=result)
    sources = [{"segment_id": rows[n - 1]["segment_id"], "video_id": rows[n - 1]["video_id"],
                "video_title": rows[n - 1]["video_title"], "start_sec": float(rows[n - 1]["start_sec"]),
                "end_sec": float(rows[n - 1]["end_sec"]), "excerpt": rows[n - 1]["text"],
                "score": round(float(rows[n - 1]["score"]), 4), "source": rows[n - 1]["source"]}
               for n in result.used]
    faq = None if history else {"course_id": q["course_id"], "normalized": normalized,
                                "question_text": q["question_text"], "qvec": qvec}
    _finish(question_id, "answered", result.text, sources, faq=faq, result=result)


# ---------------------------------------------------------------- 讀取

QUESTION_COLUMNS = """q.question_id, q.conversation_id, q.question_text, q.answer_text, q.status, q.from_faq,
                      q.error_code, q.asked_at, q.answered_at"""


def load_questions(cur, where: str, params: tuple) -> list[dict]:
    cur.execute(f"SELECT {QUESTION_COLUMNS} FROM questions q WHERE {where} ORDER BY q.question_id", params)
    questions = cur.fetchall()
    if questions:
        cur.execute(
            """SELECT question_id, rank, video_id, video_title, start_sec, end_sec, excerpt, score, source
               FROM question_sources WHERE question_id = ANY(%s) ORDER BY question_id, rank""",
            ([q["question_id"] for q in questions],),
        )
        by_q: dict[int, list] = {}
        for s in cur.fetchall():
            by_q.setdefault(s.pop("question_id"), []).append(s)
        for q in questions:
            q["sources"] = by_q.get(q["question_id"], [])
    return questions


ERROR_MESSAGES = {
    "embedding_failed": "AI 服務暫時無法使用，請稍後按「重新產生」",
    "embedding_unconfigured": "系統尚未設定 AI 服務金鑰",
    "generation_failed": "回答產生失敗，請按「重新產生」",
    "generation_unconfigured": "系統尚未設定 AI 服務金鑰",
}


def error_message(code: str | None) -> str | None:
    return ERROR_MESSAGES.get(code, "回答產生失敗，請按「重新產生」") if code else None

