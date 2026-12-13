"""網頁問答 API（手冊 UC-04、FR-13～FR-16）。流程細節在 app/qa.py。"""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel

from .. import qa
from ..config import settings
from ..db import pool
from ..deps import CurrentUser, require_roles
from ..pipeline.embedding import EMBEDDING_RULE
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["questions"])
ManageUser = Annotated[dict, Depends(require_roles("teacher", "admin"))]


def _err(e: qa.QAError) -> HTTPException:
    return HTTPException(e.status, {"code": e.code, "message": e.message})


def _with_messages(questions: list[dict]) -> list[dict]:
    for q in questions:
        q["error_message"] = qa.error_message(q["error_code"]) if q["status"] == "failed" else None
    return questions


def _status(cur, user: dict, course_id: int) -> dict:
    cur.execute(
        """SELECT count(*) AS n FROM segments s
           JOIN videos v ON v.video_id = s.video_id AND v.status = 'completed'
           JOIN course_videos cv ON cv.video_id = s.video_id AND cv.course_id = %s
           WHERE s.embedding IS NOT NULL AND s.embedding_model = %s""",
        (course_id, EMBEDDING_RULE),
    )
    ready = cur.fetchone()["n"] > 0
    limited = qa.has_limit(user)
    used = qa.used_today(cur, user["user_id"]) if limited else 0
    return {
        "ready": ready,
        "max_chars": settings.question_max_chars,
        "daily_limit": settings.daily_question_limit if limited else None,
        "remaining": max(0, settings.daily_question_limit - used) if limited else None,
    }


@router.get("/courses/{course_id}/qa")
def qa_status(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        return _status(cur, user, course_id)


@router.get("/courses/{course_id}/conversations")
def list_conversations(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        cur.execute(
            """SELECT c.conversation_id, c.title, c.created_at, c.updated_at,
                      (SELECT count(*) FROM questions q WHERE q.conversation_id = c.conversation_id) AS question_count
               FROM conversations c WHERE c.user_id = %s AND c.course_id = %s
               ORDER BY c.updated_at DESC LIMIT 50""",
            (user["user_id"], course_id),
        )
        return {"conversations": cur.fetchall()}


@router.get("/conversations")
def list_my_conversations(user: CurrentUser):
    """自己在所有課程的網頁對話（個人資料頁「我的對話」）。課程封存或被撤銷修課時也列出來，
    讓使用者仍能刪除自己的紀錄；can_open = FALSE 的只給標題與題數，內容要能打開課程才看得到。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT v.conversation_id, v.title, v.course_id, c.title AS course_title, c.status AS course_status,
                      v.updated_at,
                      (SELECT count(*) FROM questions q WHERE q.conversation_id = v.conversation_id) AS question_count,
                      CASE WHEN %(role)s = 'admin' THEN TRUE
                        WHEN %(role)s = 'teacher' THEN c.teacher_id = %(u)s
                        ELSE c.status = 'published' AND EXISTS (
                               SELECT 1 FROM enrollments e WHERE e.course_id = c.course_id
                               AND e.student_id = %(u)s AND e.status = 'active') END AS can_open
               FROM conversations v JOIN courses c ON c.course_id = v.course_id
               WHERE v.user_id = %(u)s
               ORDER BY v.updated_at DESC""",
            {"u": user["user_id"], "role": user["role"]},
        )
        conversations = cur.fetchall()
        # LINE 的提問不分對話串，依課程分組（使用者決定，2026-12-04：LINE 提問也可刪除）
        cur.execute(
            """SELECT q.course_id, c.title AS course_title, c.status AS course_status,
                      count(*) AS question_count, max(q.asked_at) AS last_asked_at
               FROM questions q JOIN courses c ON c.course_id = q.course_id
               WHERE q.user_id = %(u)s AND q.channel = 'line'
               GROUP BY q.course_id, c.title, c.status
               ORDER BY max(q.asked_at) DESC""",
            {"u": user["user_id"]},
        )
        return {"conversations": conversations, "line_questions": cur.fetchall()}


@router.delete("/courses/{course_id}/line-questions")
def delete_line_questions(course_id: int, user: CurrentUser):
    """刪除自己在這門課的所有 LINE 提問（問題、回答與引用片段永久刪除）。
    同刪除對話：只看是不是本人的紀錄，不檢查課程權限；有回答產生中的問題時拒絕。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(%s)", (user["user_id"],))     # 與建立提問互斥
        cur.execute(
            """SELECT count(*) AS n, count(*) FILTER (WHERE status = 'pending') AS pending
               FROM questions WHERE user_id = %s AND course_id = %s AND channel = 'line'""",
            (user["user_id"], course_id),
        )
        row = cur.fetchone()
        if row["n"] == 0:
            raise HTTPException(404, {"code": "line_questions_not_found", "message": "這門課沒有你的 LINE 提問紀錄"})
        if row["pending"]:
            raise HTTPException(409, {"code": "line_questions_busy", "message": "還有 LINE 提問正在產生回答，請等回答完成後再刪除"})
        cur.execute("DELETE FROM questions WHERE user_id = %s AND course_id = %s AND channel = 'line'",
                    (user["user_id"], course_id))
        deleted = cur.rowcount
    return {"ok": True, "deleted_questions": deleted}


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT conversation_id, course_id, title FROM conversations "
                    "WHERE conversation_id = %s AND user_id = %s", (conversation_id, user["user_id"]))
        conv = cur.fetchone()
        if conv is None:
            raise HTTPException(404, {"code": "conversation_not_found", "message": "找不到這個對話"})
        get_course_for_view(cur, conv["course_id"], user)      # 撤銷修課或課程下架後就看不到
        conv["questions"] = _with_messages(qa.load_questions(cur, "q.conversation_id = %s", (conversation_id,)))
        return conv


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: int, user: CurrentUser):
    """刪除自己的對話（使用者決定，2026-12-04：真的刪除）：對話裡的問題、回答一起永久刪除，
    引用片段由外鍵 CASCADE 刪除；常見問題快取是另存的一份，不受影響。
    只檢查是不是本人的對話，不檢查課程權限——撤銷修課後仍可刪除自己的紀錄。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT conversation_id FROM conversations WHERE conversation_id = %s AND user_id = %s FOR UPDATE",
                    (conversation_id, user["user_id"]))
        if cur.fetchone() is None:
            raise HTTPException(404, {"code": "conversation_not_found", "message": "找不到這個對話"})
        # 回答產生中的問題稍後會寫入回答與引用，這時刪除會衝突
        cur.execute("SELECT 1 FROM questions WHERE conversation_id = %s AND status = 'pending' LIMIT 1",
                    (conversation_id,))
        if cur.fetchone():
            raise HTTPException(409, {"code": "conversation_busy", "message": "還有問題正在產生回答，請等回答完成後再刪除"})
        cur.execute("DELETE FROM questions WHERE conversation_id = %s", (conversation_id,))
        deleted = cur.rowcount
        cur.execute("DELETE FROM conversations WHERE conversation_id = %s", (conversation_id,))
    return {"ok": True, "deleted_questions": deleted}


class AskBody(BaseModel):
    question: str
    conversation_id: int | None = None


def _respond(user: dict, course_id: int, question_id: int) -> dict:
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        question = _with_messages(qa.load_questions(cur, "q.question_id = %s", (question_id,)))[0]
        # 這題拿到的學分幣（快取命中、沒找到、失敗、同天同題都沒有）
        reward = cur.execute(
            """SELECT amount, balance_after AS balance, '問 AI 問題' AS label FROM coin_transactions
               WHERE user_id = %s AND source_type = 'ask' AND source_ref = %s""",
            (user["user_id"], f"question:{question_id}")).fetchone()
        return {"question": question, "status": _status(cur, user, course_id), "reward": reward}


@router.post("/courses/{course_id}/questions", status_code=201)
def ask(course_id: int, body: AskBody, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)              # 每次提問都重新確認修課資格
    try:
        created = qa.create_question(user, course_id, body.question, body.conversation_id)
    except qa.QAError as e:
        raise _err(e)
    qa.answer_question(created["question_id"])
    return _respond(user, course_id, created["question_id"])


@router.post("/questions/{question_id}/retry")
def retry(question_id: int, user: CurrentUser):
    """失敗的提問重新產生；失敗不扣次數，所以重新產生前要再檢查今日次數。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT question_id, course_id, status FROM questions WHERE question_id = %s AND user_id = %s",
                    (question_id, user["user_id"]))
        q = cur.fetchone()
        if q is None:
            raise HTTPException(404, {"code": "question_not_found", "message": "找不到這個提問"})
        get_course_for_view(cur, q["course_id"], user)
        cur.execute("SELECT pg_advisory_xact_lock(%s)", (user["user_id"],))
        if qa.has_limit(user) and qa.used_today(cur, user["user_id"]) >= settings.daily_question_limit:
            raise HTTPException(429, {"code": "daily_limit_exceeded", "message": "今天的提問次數已用完"})
        cur.execute("UPDATE questions SET status = 'pending', error_code = NULL WHERE question_id = %s "
                    "AND status = 'failed'", (question_id,))
        if cur.rowcount == 0:
            raise HTTPException(409, {"code": "not_failed", "message": "只有失敗的提問可以重新產生"})
    qa.answer_question(question_id)
    return _respond(user, q["course_id"], question_id)


@router.delete("/courses/{course_id}/faqs")
def clear_faqs(course_id: int, user: ManageUser):
    """教師或管理員手動清除課程的常見問題快取（FR-16）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        return {"cleared": qa.clear_course_faqs(cur, [course_id])}
