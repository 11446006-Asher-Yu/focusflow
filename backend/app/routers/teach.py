"""教 AI 學弟 API（v0.13）。流程與提示詞在 app/teach.py。

權限：
  練習本身：只有本人看得到、操作得到；開始或繼續練習時要能打開這門課（修課中、已發布）
  教師／管理員：只看得到學生「交給老師」的練習（shared_at 不為 NULL），只能看不能改
  刪除：本人隨時可以真的刪除（同問答紀錄，撤銷修課後也能刪）
"""
from typing import Annotated

from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, StringConstraints

from .. import teach
from ..config import settings
from ..db import pool
from ..deps import CurrentUser
from ..pipeline import PipelineError
from ..pipeline.embedding import EMBEDDING_RULE, embed_texts, query_text, to_pgvector
from ..qa import _retrieve
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["teach"])

Topic = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]

SESSION_COLUMNS = """s.session_id, s.course_id, s.topic, s.status, s.score_accuracy, s.score_completeness,
                     s.score_clarity, s.score_total, s.shared_at, s.created_at, s.finished_at"""


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def _ai_err(e: PipelineError) -> HTTPException:
    return _err(503 if e.code == "generation_unconfigured" else 502, e.code, e.message)


def _student_turns(turns: list[dict]) -> int:
    return sum(1 for t in turns if t["role"] == "student")


def _load(cur, session_id: int) -> dict | None:
    cur.execute(f"""SELECT {SESSION_COLUMNS}, s.user_id, s.feedback, u.name AS student_name
                    FROM teach_sessions s JOIN users u ON u.user_id = s.user_id
                    WHERE s.session_id = %s""", (session_id,))
    return cur.fetchone()


def _detail(cur, session: dict) -> dict:
    cur.execute("SELECT seq, role, content, created_at FROM teach_turns WHERE session_id = %s ORDER BY seq",
                (session["session_id"],))
    session["turns"] = cur.fetchall()
    cur.execute("""SELECT rank, video_id, video_title, start_sec, end_sec, excerpt, source
                   FROM teach_sources WHERE session_id = %s ORDER BY rank""", (session["session_id"],))
    session["sources"] = cur.fetchall()
    session["max_rounds"] = settings.teach_max_rounds
    session["max_chars"] = settings.teach_max_chars
    session["rounds_used"] = _student_turns(session["turns"])
    return session


def _own_session(cur, session_id: int, user: dict, lock: bool = False) -> dict:
    cur.execute(f"SELECT {SESSION_COLUMNS}, s.user_id FROM teach_sessions s WHERE s.session_id = %s"
                + (" FOR UPDATE" if lock else ""), (session_id,))
    s = cur.fetchone()
    if s is None or s["user_id"] != user["user_id"]:
        raise _err(404, "teach_not_found", "找不到這個練習")
    return s


def _context(session_id: int, user: dict) -> tuple[dict, list[dict], list[dict]]:
    """讀出繼續練習需要的主題、對話與評分依據（不持有連線，呼叫 AI 前用）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _own_session(cur, session_id, user)
        if s["status"] != "active":
            raise _err(409, "teach_finished", "這個練習已經結束")
        get_course_for_view(cur, s["course_id"], user)          # 撤銷修課或課程下架後不能繼續
        d = _detail(cur, s)
    return s, d["turns"], d["sources"]


# ---------------------------------------------------------------- 學生：列表與建議主題

@router.get("/courses/{course_id}/teach")
def list_sessions(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        cur.execute(f"""SELECT {SESSION_COLUMNS} FROM teach_sessions s
                        WHERE s.user_id = %s AND s.course_id = %s ORDER BY s.created_at DESC LIMIT 100""",
                    (user["user_id"], course_id))
        sessions = cur.fetchall()
        cur.execute(
            """SELECT EXISTS (SELECT 1 FROM segments s
                              JOIN videos v ON v.video_id = s.video_id AND v.status = 'completed'
                              JOIN course_videos cv ON cv.video_id = s.video_id AND cv.course_id = %s
                              WHERE s.embedding IS NOT NULL AND s.embedding_model = %s) AS ready""",
            (course_id, EMBEDDING_RULE))
        ready = cur.fetchone()["ready"]
    return {"sessions": sessions, "ready": ready, "max_rounds": settings.teach_max_rounds,
            "max_chars": settings.teach_max_chars}


@router.get("/courses/{course_id}/teach/topics")
def topics(course_id: int, user: CurrentUser):
    """建議主題：第一次請求時由 Gemini 從課程片段整理並快取；影片內容改變時清除（qa.clear_course_faqs）。
    整理失敗不報錯，回傳空清單（學生仍可自己輸入主題）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        cur.execute("SELECT teach_topics FROM courses WHERE course_id = %s", (course_id,))
        cached = cur.fetchone()["teach_topics"]
        if cached is not None:
            return {"topics": cached}
        # 平均取樣各影片的片段，總長約 8000 字
        cur.execute(
            """SELECT s.text FROM segments s
               JOIN videos v ON v.video_id = s.video_id AND v.status = 'completed'
               JOIN course_videos cv ON cv.video_id = s.video_id AND cv.course_id = %s
               ORDER BY cv.position, s.start_sec""", (course_id,))
        texts = [r["text"] for r in cur.fetchall()]
    if not texts:
        return {"topics": []}
    step = max(1, len(texts) // 60)
    excerpts, total = [], 0
    for t in texts[::step]:
        if total + len(t) > 8000:
            break
        excerpts.append(t)
        total += len(t)
    try:
        result = teach.suggest_topics(excerpts)
    except PipelineError:
        return {"topics": []}
    with pool.connection() as conn:
        conn.execute("UPDATE courses SET teach_topics = %s WHERE course_id = %s", (Jsonb(result), course_id))
    return {"topics": result}


# ---------------------------------------------------------------- 學生：練習

class StartBody(BaseModel):
    topic: Topic


@router.post("/courses/{course_id}/teach", status_code=201)
def start(course_id: int, body: StartBody, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
    try:
        qvec = to_pgvector(embed_texts([query_text(body.topic)])[0])
    except PipelineError as e:
        raise _ai_err(e)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = _retrieve(cur, course_id, qvec, settings.teach_top_k)
    if not rows:
        raise _err(409, "course_not_ready", "這門課的影片還沒有可以搜尋的內容，等影片處理完成後再來練習")
    sources = [{"rank": i + 1, "segment_id": r["segment_id"], "video_id": r["video_id"],
                "video_title": r["video_title"], "start_sec": r["start_sec"], "end_sec": r["end_sec"],
                "excerpt": r["text"], "source": r["source"]} for i, r in enumerate(rows)]
    try:
        opening = teach.junior_reply(body.topic, sources, [])
    except PipelineError as e:
        raise _ai_err(e)

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """INSERT INTO teach_sessions (user_id, course_id, topic, prompt_tokens, output_tokens)
               VALUES (%s, %s, %s, %s, %s) RETURNING session_id""",
            (user["user_id"], course_id, body.topic, opening.prompt_tokens, opening.output_tokens))
        sid = cur.fetchone()["session_id"]
        cur.executemany(
            """INSERT INTO teach_sources (session_id, rank, segment_id, video_id, video_title, start_sec, end_sec,
                                          excerpt, source) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            [(sid, s["rank"], s["segment_id"], s["video_id"], s["video_title"], s["start_sec"], s["end_sec"],
              s["excerpt"], s["source"]) for s in sources])
        cur.execute("INSERT INTO teach_turns (session_id, seq, role, content) VALUES (%s, 1, 'junior', %s)",
                    (sid, opening.data["message"]))
        cur.execute("INSERT INTO usage_logs (user_id, course_id, event, metadata) VALUES (%s, %s, 'teach', %s)",
                    (user["user_id"], course_id, Jsonb({"session_id": sid})))
    return get_session(sid, user)


class TurnBody(BaseModel):
    content: str


def _finish(session_id: int, user: dict, topic: str, sources: list[dict], turns: list[dict],
            extra_student: str | None = None) -> None:
    """評分並結束練習。extra_student：最後一輪的解釋，與評分結果在同一個交易寫入。"""
    all_turns = turns + ([{"role": "student", "content": extra_student}] if extra_student else [])
    feedback, reply = teach.evaluate(topic, sources, all_turns)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _own_session(cur, session_id, user, lock=True)
        cur.execute("SELECT count(*) AS n FROM teach_turns WHERE session_id = %s", (session_id,))
        if s["status"] != "active" or cur.fetchone()["n"] != len(turns):
            raise _err(409, "teach_changed", "這個練習在別的視窗有更新，請重新整理")
        if extra_student:
            cur.execute("INSERT INTO teach_turns (session_id, seq, role, content) VALUES (%s, %s, 'student', %s)",
                        (session_id, len(turns) + 1, extra_student))
        cur.execute(
            """UPDATE teach_sessions SET status = 'finished', finished_at = now(), updated_at = now(),
                      score_accuracy = %s, score_completeness = %s, score_clarity = %s, score_total = %s,
                      feedback = %s, prompt_tokens = prompt_tokens + %s, output_tokens = output_tokens + %s
               WHERE session_id = %s""",
            (feedback["accuracy"], feedback["completeness"], feedback["clarity"], feedback["total"],
             Jsonb({k: feedback[k] for k in ("summary", "correct", "missing", "wrong")}),
             reply.prompt_tokens, reply.output_tokens, session_id))


@router.post("/teach/{session_id}/turns")
def add_turn(session_id: int, body: TurnBody, user: CurrentUser):
    content = body.content.strip()
    if not content:
        raise _err(400, "explanation_empty", "請輸入你的解釋")
    if len(content) > settings.teach_max_chars:
        raise _err(400, "explanation_too_long", f"每次最多 {settings.teach_max_chars} 個字")
    s, turns, sources = _context(session_id, user)
    used = _student_turns(turns)
    if used >= settings.teach_max_rounds:
        raise _err(409, "teach_rounds_used", "已經解釋完所有回合，請按「結束並看回饋」")
    try:
        if used + 1 >= settings.teach_max_rounds:
            # 最後一輪：不再追問，直接評分
            _finish(session_id, user, s["topic"], sources, turns, extra_student=content)
            return get_session(session_id, user)
        reply = teach.junior_reply(s["topic"], sources, turns + [{"role": "student", "content": content}])
    except PipelineError as e:
        raise _ai_err(e)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur2 = _own_session(cur, session_id, user, lock=True)
        cur.execute("SELECT count(*) AS n FROM teach_turns WHERE session_id = %s", (session_id,))
        if cur2["status"] != "active" or cur.fetchone()["n"] != len(turns):
            raise _err(409, "teach_changed", "這個練習在別的視窗有更新，請重新整理")
        cur.executemany("INSERT INTO teach_turns (session_id, seq, role, content) VALUES (%s, %s, %s, %s)",
                        [(session_id, len(turns) + 1, "student", content),
                         (session_id, len(turns) + 2, "junior", reply.data["message"])])
        cur.execute("""UPDATE teach_sessions SET updated_at = now(), prompt_tokens = prompt_tokens + %s,
                              output_tokens = output_tokens + %s WHERE session_id = %s""",
                    (reply.prompt_tokens, reply.output_tokens, session_id))
    return get_session(session_id, user)


@router.post("/teach/{session_id}/finish")
def finish(session_id: int, user: CurrentUser):
    s, turns, sources = _context(session_id, user)
    if _student_turns(turns) == 0:
        raise _err(409, "explanation_required", "至少解釋一次才能看回饋")
    try:
        _finish(session_id, user, s["topic"], sources, turns)
    except PipelineError as e:
        raise _ai_err(e)
    return get_session(session_id, user)


class ShareBody(BaseModel):
    shared: bool


@router.post("/teach/{session_id}/share")
def share(session_id: int, body: ShareBody, user: CurrentUser):
    """交給老師／收回（使用者決定，2026-12-04：練習時自己決定要不要交給老師看）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _own_session(cur, session_id, user, lock=True)
        if s["status"] != "finished":
            raise _err(409, "teach_not_finished", "練習結束、看完回饋後才能交給老師")
        if body.shared and s["shared_at"] is None:
            get_course_for_view(cur, s["course_id"], user)
        cur.execute("UPDATE teach_sessions SET shared_at = CASE WHEN %s THEN COALESCE(shared_at, now()) END, "
                    "updated_at = now() WHERE session_id = %s RETURNING shared_at", (body.shared, session_id))
        return {"shared_at": cur.fetchone()["shared_at"]}


@router.delete("/teach/{session_id}")
def delete(session_id: int, user: CurrentUser):
    """刪除自己的練習：對話、評分與引用一起永久刪除（交給老師的也一併消失）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _own_session(cur, session_id, user, lock=True)
        cur.execute("DELETE FROM teach_sessions WHERE session_id = %s", (session_id,))
    return {"ok": True}


@router.get("/teach/{session_id}")
def get_session(session_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _load(cur, session_id)
        if s is None:
            raise _err(404, "teach_not_found", "找不到這個練習")
        if s["user_id"] == user["user_id"]:
            s["viewer"] = "owner"
        else:
            if s["shared_at"] is None or user["role"] not in ("teacher", "admin"):
                raise _err(404, "teach_not_found", "找不到這個練習")
            get_course_for_manage(cur, s["course_id"], user)
            s["viewer"] = "teacher"
        s.pop("user_id")
        if s["viewer"] == "owner":
            s.pop("student_name")
        return _detail(cur, s)


# ---------------------------------------------------------------- 教師：學生交來的練習

@router.get("/courses/{course_id}/teach/shared")
def shared_sessions(course_id: int, user: CurrentUser):
    if user["role"] not in ("teacher", "admin"):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(f"""SELECT {SESSION_COLUMNS}, u.name AS student_name, u.email AS student_email
                        FROM teach_sessions s JOIN users u ON u.user_id = s.user_id
                        WHERE s.course_id = %s AND s.shared_at IS NOT NULL
                        ORDER BY s.shared_at DESC LIMIT 200""", (course_id,))
        sessions = cur.fetchall()
        # 依主題彙總：練習人次、平均分數（主題用正規化前的文字，大小寫與空白不同視為不同主題）
        cur.execute("""SELECT topic, count(*) AS n, count(DISTINCT user_id) AS students,
                              round(avg(score_total)) AS avg_total, round(avg(score_accuracy)) AS avg_accuracy,
                              round(avg(score_completeness)) AS avg_completeness,
                              round(avg(score_clarity)) AS avg_clarity
                       FROM teach_sessions WHERE course_id = %s AND shared_at IS NOT NULL
                       GROUP BY topic ORDER BY count(*) DESC, topic LIMIT 30""", (course_id,))
        by_topic = cur.fetchall()
        # 最近被指出「漏掉」或「講錯」的重點，讓教師知道哪裡要補強
        cur.execute("""SELECT s.topic, x.kind, x.item->>'point' AS point, x.item->>'correction' AS correction
                       FROM teach_sessions s,
                            LATERAL (SELECT 'missing' AS kind, e AS item FROM jsonb_array_elements(s.feedback->'missing') e
                                     UNION ALL
                                     SELECT 'wrong', e FROM jsonb_array_elements(s.feedback->'wrong') e) x
                       WHERE s.course_id = %s AND s.shared_at IS NOT NULL
                       ORDER BY s.shared_at DESC LIMIT 20""", (course_id,))
        gaps = cur.fetchall()
    return {"sessions": sessions, "by_topic": by_topic, "gaps": gaps}
