"""教 AI 學弟 API（v0.13）。流程與提示詞在 app/teach.py。

權限：
  練習本身：只有本人看得到、操作得到；開始或繼續練習時要能打開這門課（修課中、已發布）
  教師／管理員：只看得到學生「交給老師」的練習（shared_at 不為 NULL），只能看不能改
  刪除：本人隨時可以真的刪除（同問答紀錄，撤銷修課後也能刪）
  老師出題（v0.16）：回答老師出的題目時，練習結束自動交給老師、不能收回（開始前會提示學生）
"""
from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, StringConstraints

from .. import coins, notify, teach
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
                     s.score_clarity, s.score_total, s.shared_at, s.created_at, s.finished_at, s.assignment_id"""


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
    # 這次練習拿到的學分幣（同主題同天補差額，所以可能是 0）
    cur.execute("""SELECT COALESCE(SUM(amount), 0) AS n FROM coin_transactions
                   WHERE source_type = 'teach' AND source_ref = %s""", (f"teach:{session['session_id']}",))
    session["coins_earned"] = cur.fetchone()["n"]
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
    topic: Topic | None = None
    assignment_id: int | None = None       # 回答老師出的題目：主題用題目的，結束時自動交給老師


@router.post("/courses/{course_id}/teach", status_code=201)
def start(course_id: int, body: StartBody, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        topic = body.topic
        if body.assignment_id is not None:
            cur.execute("SELECT topic, closed_at FROM teach_assignments WHERE assignment_id = %s AND course_id = %s",
                        (body.assignment_id, course_id))
            a = cur.fetchone()
            if a is None:
                raise _err(404, "assignment_not_found", "找不到這個題目")
            if a["closed_at"] is not None:
                raise _err(409, "assignment_closed", "老師已經關閉這個題目")
            topic = a["topic"]
    if not topic:
        raise _err(400, "topic_required", "請輸入要講解的主題")
    try:
        qvec = to_pgvector(embed_texts([query_text(topic)])[0])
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
        opening = teach.junior_reply(topic, sources, [])
    except PipelineError as e:
        raise _ai_err(e)

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """INSERT INTO teach_sessions (user_id, course_id, topic, prompt_tokens, output_tokens, assignment_id)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING session_id""",
            (user["user_id"], course_id, topic, opening.prompt_tokens, opening.output_tokens, body.assignment_id))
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
                      feedback = %s, prompt_tokens = prompt_tokens + %s, output_tokens = output_tokens + %s,
                      shared_at = CASE WHEN assignment_id IS NOT NULL THEN now() ELSE shared_at END
               WHERE session_id = %s""",
            (feedback["accuracy"], feedback["completeness"], feedback["clarity"], feedback["total"],
             Jsonb({k: feedback[k] for k in ("summary", "correct", "missing", "wrong")}),
             reply.prompt_tokens, reply.output_tokens, session_id))
        # 學分幣：依分數級距；同主題同日只算最高分；老師出的題目第一次完成另加（docs/currency-plan.md 第三節）
        cur.execute("SELECT session_id, user_id, course_id, topic, score_total, assignment_id FROM teach_sessions "
                    "WHERE session_id = %s", (session_id,))
        coins.teach_reward(cur, cur.fetchone())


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
        if s["assignment_id"] is not None and not body.shared:
            raise _err(409, "assignment_submitted", "老師出的題目完成後會自動交給老師，不能收回")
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


# ---------------------------------------------------------------- 老師出題（v0.16）

class AssignmentBody(BaseModel):
    topic: Topic
    instructions: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    due_date: date | None = None            # 截止日（台灣時間當天 23:59:59）；NULL＝不設


class AssignmentPatch(BaseModel):
    topic: Topic | None = None
    instructions: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    due_date: date | None = None
    clear_due: bool = False
    closed: bool | None = None


ASSIGNMENT_COLUMNS = """a.assignment_id, a.course_id, a.topic, a.instructions, a.due_at, a.closed_at, a.created_at"""
DUE_SQL = "((%s::date + 1)::timestamp - interval '1 second') AT TIME ZONE 'Asia/Taipei'"


def _require_teacher(user: dict) -> None:
    if user["role"] not in ("teacher", "admin"):
        raise _err(403, "forbidden", "沒有權限")


def _manage_assignment(cur, assignment_id: int, user: dict) -> dict:
    _require_teacher(user)
    cur.execute(f"SELECT {ASSIGNMENT_COLUMNS} FROM teach_assignments a WHERE a.assignment_id = %s", (assignment_id,))
    a = cur.fetchone()
    if a is None:
        raise _err(404, "assignment_not_found", "找不到這個題目")
    get_course_for_manage(cur, a["course_id"], user)
    return a


@router.post("/courses/{course_id}/teach/assignments", status_code=201)
def create_assignment(course_id: int, body: AssignmentBody, user: CurrentUser):
    """出題：已發布課程的有效修課學生會收到網站通知（草稿課程不通知，發布後學生在課程頁看得到）。"""
    _require_teacher(user)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(f"""INSERT INTO teach_assignments (course_id, topic, instructions, due_at, created_by)
                        VALUES (%s, %s, %s, {DUE_SQL if body.due_date else "NULL"}, %s)
                        RETURNING assignment_id""",
                    (course_id, body.topic, body.instructions,
                     *([body.due_date] if body.due_date else []), user["user_id"]))
        aid = cur.fetchone()["assignment_id"]
        notified = notify.teach_assignment(cur, aid)
        cur.execute(f"SELECT {ASSIGNMENT_COLUMNS} FROM teach_assignments a WHERE a.assignment_id = %s", (aid,))
        return {"assignment": cur.fetchone(), "notified": notified}


@router.get("/courses/{course_id}/teach/assignments")
def list_assignments(course_id: int, user: CurrentUser):
    """教師：所有題目與完成人數。學生：還開放的題目與自己的作答狀況（最高分、次數、是否遲交）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if user["role"] in ("teacher", "admin"):
            get_course_for_manage(cur, course_id, user)
            cur.execute(f"""
                SELECT {ASSIGNMENT_COLUMNS},
                       (SELECT count(*) FROM enrollments e WHERE e.course_id = a.course_id AND e.status = 'active') AS students,
                       (SELECT count(DISTINCT s.user_id) FROM teach_sessions s
                         JOIN enrollments e ON e.student_id = s.user_id AND e.course_id = a.course_id AND e.status = 'active'
                         WHERE s.assignment_id = a.assignment_id AND s.status = 'finished') AS done,
                       (SELECT round(avg(best)) FROM (SELECT max(s.score_total) AS best FROM teach_sessions s
                         WHERE s.assignment_id = a.assignment_id AND s.status = 'finished' GROUP BY s.user_id) b) AS avg_best
                FROM teach_assignments a WHERE a.course_id = %s ORDER BY a.created_at DESC""", (course_id,))
            return {"assignments": cur.fetchall()}
        get_course_for_view(cur, course_id, user)
        cur.execute(f"""
            SELECT {ASSIGNMENT_COLUMNS},
                   (SELECT count(*) FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                     AND s.user_id = %(u)s AND s.status = 'finished') AS attempts,
                   (SELECT max(s.score_total) FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                     AND s.user_id = %(u)s AND s.status = 'finished') AS best_score,
                   (SELECT min(s.finished_at) FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                     AND s.user_id = %(u)s AND s.status = 'finished') AS first_done_at,
                   (SELECT s.session_id FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                     AND s.user_id = %(u)s AND s.status = 'active' ORDER BY s.created_at DESC LIMIT 1) AS active_session_id
            FROM teach_assignments a
            WHERE a.course_id = %(c)s AND a.closed_at IS NULL
            ORDER BY (a.due_at IS NULL), a.due_at, a.created_at DESC""", {"u": user["user_id"], "c": course_id})
        return {"assignments": cur.fetchall()}


@router.get("/teach/assignments/{assignment_id}")
def assignment_detail(assignment_id: int, user: CurrentUser):
    """教師：每位有效修課學生的作答狀況（最高分那次、次數、是否遲交），以及這題常見的缺漏。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        a = _manage_assignment(cur, assignment_id, user)
        cur.execute("""
            SELECT u.user_id, u.name, u.email,
                   count(s.session_id) AS attempts,
                   max(s.score_total) AS best_score,
                   (array_agg(s.session_id ORDER BY s.score_total DESC, s.finished_at)
                      FILTER (WHERE s.session_id IS NOT NULL))[1] AS best_session_id,
                   min(s.finished_at) AS first_done_at
            FROM enrollments e
            JOIN users u ON u.user_id = e.student_id
            LEFT JOIN teach_sessions s ON s.user_id = e.student_id AND s.assignment_id = %s AND s.status = 'finished'
            WHERE e.course_id = %s AND e.status = 'active'
            GROUP BY u.user_id, u.name, u.email
            ORDER BY (count(s.session_id) = 0) DESC, u.name""", (assignment_id, a["course_id"]))
        students = cur.fetchall()
        for st in students:
            st["late"] = bool(a["due_at"] and st["first_done_at"] and st["first_done_at"] > a["due_at"])
        cur.execute("""SELECT x.kind, x.item->>'point' AS point, x.item->>'correction' AS correction
                       FROM teach_sessions s,
                            LATERAL (SELECT 'missing' AS kind, e AS item FROM jsonb_array_elements(s.feedback->'missing') e
                                     UNION ALL
                                     SELECT 'wrong', e FROM jsonb_array_elements(s.feedback->'wrong') e) x
                       WHERE s.assignment_id = %s AND s.status = 'finished'
                       ORDER BY s.finished_at DESC LIMIT 20""", (assignment_id,))
        gaps = cur.fetchall()
    return {"assignment": a, "students": students, "gaps": gaps}


@router.patch("/teach/assignments/{assignment_id}")
def update_assignment(assignment_id: int, body: AssignmentPatch, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _manage_assignment(cur, assignment_id, user)
        sets, params = ["updated_at = now()"], []
        if body.topic is not None:
            sets.append("topic = %s"); params.append(body.topic)
        if body.instructions is not None:
            sets.append("instructions = %s"); params.append(body.instructions)
        if body.clear_due:
            sets.append("due_at = NULL")
        elif body.due_date is not None:
            sets.append(f"due_at = {DUE_SQL}"); params.append(body.due_date)
        if body.closed is not None:
            sets.append("closed_at = CASE WHEN %s THEN COALESCE(closed_at, now()) END"); params.append(body.closed)
        cur.execute(f"UPDATE teach_assignments SET {', '.join(sets)} WHERE assignment_id = %s",
                    (*params, assignment_id))
        cur.execute(f"SELECT {ASSIGNMENT_COLUMNS} FROM teach_assignments a WHERE a.assignment_id = %s", (assignment_id,))
        return {"assignment": cur.fetchone()}


@router.delete("/teach/assignments/{assignment_id}")
def delete_assignment(assignment_id: int, user: CurrentUser):
    """刪除題目：學生已完成的練習保留（仍交給老師），只是不再屬於這個題目。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _manage_assignment(cur, assignment_id, user)
        cur.execute("DELETE FROM teach_assignments WHERE assignment_id = %s", (assignment_id,))
        # 題目刪了，出題／提醒通知也一併移除，免得學生點通知卻找不到題目
        cur.execute("""DELETE FROM notifications
                       WHERE type = 'teach_assignment'
                         AND (dedupe_key = %s OR dedupe_key LIKE %s)""",
                    (f"teach_assignment:{assignment_id}", f"teach_remind:{assignment_id}:%"))
    return {"ok": True}


@router.post("/teach/assignments/{assignment_id}/remind")
def remind_assignment(assignment_id: int, user: CurrentUser):
    """提醒還沒完成的有效修課學生（網站通知）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        a = _manage_assignment(cur, assignment_id, user)
        if a["closed_at"] is not None:
            raise _err(409, "assignment_closed", "題目已關閉，不能提醒")
        return {"notified": notify.teach_assignment(cur, assignment_id, remind=True)}
