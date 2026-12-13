"""交流信箱（docs/currency-plan.md）：同一門課的同學互相提問與回答；提問者採納、教師推薦都會發學分幣。"""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.rows import dict_row
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .. import coins
from ..db import pool
from ..deps import CurrentUser, require_roles
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["peer"])
Staff = Annotated[dict, Depends(require_roles("teacher", "admin"))]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Body = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


def fail(status: int, code: str, message: str):
    return HTTPException(status, {"code": code, "message": message})


def _question(cur, question_id: int, user: dict, lock: bool = False) -> dict:
    """取得看得到的問題：修課學生、課程教師、管理員；已隱藏的問題只有教師和提問者看得到。"""
    row = cur.execute(
        "SELECT * FROM peer_questions WHERE peer_question_id = %s" + (" FOR UPDATE" if lock else ""), (question_id,),
    ).fetchone()
    if row is None:
        raise fail(404, "question_not_found", "找不到這個問題")
    try:
        course = get_course_for_view(cur, row["course_id"], user)
    except HTTPException:
        raise fail(404, "question_not_found", "找不到這個問題")
    row["can_manage"] = user["role"] == "admin" or course["teacher_id"] == user["user_id"]
    if row["status"] == "hidden" and not row["can_manage"] and row["asker_id"] != user["user_id"]:
        raise fail(404, "question_not_found", "找不到這個問題")
    return row


def _notify(cur, recipient: int, title: str, content: str, course_id: int, actor: int, key: str):
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, course_id, created_by, dedupe_key)
           VALUES (%s, 'peer', %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""",
        (recipient, title[:120], content[:2000], course_id, actor, key),
    )


# ---------------------------------------------------------------- 列表與提問

@router.get("/courses/{course_id}/peer-questions")
def list_questions(course_id: int, user: CurrentUser, status: str | None = Query(None, pattern="^(open|resolved|mine)$")):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_view(cur, course_id, user)
        manage = user["role"] == "admin" or course["teacher_id"] == user["user_id"]
        rows = cur.execute(
            """SELECT q.peer_question_id, q.title, q.status, q.created_at, q.resolved_at, q.video_id, q.start_sec,
                      v.title AS video_title, u.name AS asker_name, (q.asker_id = %(u)s) AS mine,
                      (SELECT count(*) FROM peer_answers a WHERE a.peer_question_id = q.peer_question_id
                         AND (a.hidden_at IS NULL OR %(m)s)) AS answer_count,
                      EXISTS (SELECT 1 FROM peer_answers a WHERE a.peer_question_id = q.peer_question_id
                                AND a.recommended_at IS NOT NULL AND a.hidden_at IS NULL) AS has_recommended
               FROM peer_questions q JOIN users u ON u.user_id = q.asker_id
               LEFT JOIN videos v ON v.video_id = q.video_id
               WHERE q.course_id = %(c)s
                 AND (q.status <> 'hidden' OR %(m)s OR q.asker_id = %(u)s)
                 AND (%(s)s::text IS NULL OR (%(s)s = 'mine' AND q.asker_id = %(u)s) OR q.status = %(s)s)
               ORDER BY (q.status = 'open') DESC, q.created_at DESC
               LIMIT 200""",
            {"u": user["user_id"], "m": manage, "c": course_id, "s": status},
        ).fetchall()
    return {"questions": rows, "can_manage": manage}


class QuestionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Title
    body: Body
    video_id: int | None = None
    start_sec: Annotated[float, Field(ge=0, le=86400)] | None = None


@router.post("/courses/{course_id}/peer-questions", status_code=201)
def ask_question(course_id: int, body: QuestionIn, user: CurrentUser):
    if user["role"] != "student":
        raise fail(403, "forbidden", "交流信箱的提問限修課學生；老師可以回答或推薦")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        if body.video_id is not None and not cur.execute(
                "SELECT 1 FROM course_videos WHERE course_id = %s AND video_id = %s", (course_id, body.video_id)).fetchone():
            raise fail(400, "video_not_in_course", "這支影片不在這門課")
        row = cur.execute(
            """INSERT INTO peer_questions (course_id, asker_id, video_id, start_sec, title, body)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING peer_question_id""",
            (course_id, user["user_id"], body.video_id, body.start_sec if body.video_id else None, body.title, body.body),
        ).fetchone()
    return {"peer_question_id": row["peer_question_id"]}


@router.get("/peer-questions/{question_id}")
def get_question(question_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q = _question(cur, question_id, user)
        info = cur.execute(
            """SELECT u.name AS asker_name, v.title AS video_title FROM users u
               LEFT JOIN videos v ON v.video_id = %s WHERE u.user_id = %s""", (q["video_id"], q["asker_id"]),
        ).fetchone()
        answers = cur.execute(
            """SELECT a.answer_id, a.body, a.created_at, a.recommended_at, a.hidden_at, u.name AS author_name,
                      u.role AS author_role, (a.author_id = %(u)s) AS mine,
                      (a.answer_id = %(acc)s) AS accepted
               FROM peer_answers a JOIN users u ON u.user_id = a.author_id
               WHERE a.peer_question_id = %(q)s AND (a.hidden_at IS NULL OR %(m)s OR a.author_id = %(u)s)
               ORDER BY (a.answer_id = %(acc)s) DESC, (a.recommended_at IS NOT NULL) DESC, a.created_at""",
            {"u": user["user_id"], "q": question_id, "m": q["can_manage"], "acc": q["accepted_answer_id"] or 0},
        ).fetchall()
    return {
        "peer_question_id": q["peer_question_id"], "course_id": q["course_id"], "title": q["title"], "body": q["body"],
        "status": q["status"], "video_id": q["video_id"], "start_sec": q["start_sec"], "created_at": q["created_at"],
        "resolved_at": q["resolved_at"], "mine": q["asker_id"] == user["user_id"], "can_manage": q["can_manage"],
        **info, "answers": answers,
    }


# ---------------------------------------------------------------- 回答、採納

class AnswerIn(BaseModel):
    body: Body


@router.post("/peer-questions/{question_id}/answers", status_code=201)
def answer_question(question_id: int, body: AnswerIn, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q = _question(cur, question_id, user)
        if q["status"] == "hidden":
            raise fail(409, "question_hidden", "這個問題已被老師隱藏，不能再回答")
        if q["asker_id"] == user["user_id"]:
            raise fail(400, "own_question", "不能回答自己的問題")
        row = cur.execute(
            "INSERT INTO peer_answers (peer_question_id, author_id, body) VALUES (%s, %s, %s) RETURNING answer_id",
            (question_id, user["user_id"], body.body),
        ).fetchone()
        _notify(cur, q["asker_id"], f"你的問題「{q['title']}」有新回答", body.body[:200], q["course_id"],
                user["user_id"], f"peer-answer:{row['answer_id']}")
    return {"answer_id": row["answer_id"]}


class AcceptIn(BaseModel):
    answer_id: int


@router.post("/peer-questions/{question_id}/accept")
def accept_answer(question_id: int, body: AcceptIn, user: CurrentUser):
    """提問者採納一則回答；同一對同學（提問者→回答者）每天只發一次獎，防止兩人串通互刷。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q = _question(cur, question_id, user, lock=True)
        if q["asker_id"] != user["user_id"]:
            raise fail(403, "forbidden", "只有提問者能採納回答")
        if q["status"] != "open":
            raise fail(409, "already_resolved", "這個問題已經採納過回答")
        answer = cur.execute(
            "SELECT answer_id, author_id, body FROM peer_answers WHERE answer_id = %s AND peer_question_id = %s AND hidden_at IS NULL",
            (body.answer_id, question_id),
        ).fetchone()
        if answer is None:
            raise fail(404, "answer_not_found", "找不到這則回答")
        if answer["author_id"] == user["user_id"]:
            raise fail(400, "own_answer", "不能採納自己的回答")
        cur.execute("""UPDATE peer_questions SET status = 'resolved', accepted_answer_id = %s, resolved_at = now()
                       WHERE peer_question_id = %s""", (body.answer_id, question_id))
        paired_today = cur.execute(
            """SELECT 1 FROM coin_transactions t JOIN peer_answers a ON t.source_ref = 'answer:' || a.answer_id
               JOIN peer_questions pq ON pq.peer_question_id = a.peer_question_id
               WHERE t.user_id = %s AND t.source_type = 'peer_accepted' AND pq.asker_id = %s AND t.created_at >= %s""",
            (answer["author_id"], user["user_id"], coins.today_start()),
        ).fetchone()
        reward = None
        if not paired_today:
            reward = coins.award(cur, answer["author_id"], "peer_accepted", f"answer:{body.answer_id}", q["course_id"])
        gained = f"，獲得 {reward['amount']} 學分幣" if reward else ""
        _notify(cur, answer["author_id"], f"你的回答被採納了{gained}", f"問題：{q['title']}", q["course_id"],
                user["user_id"], f"peer-accept:{body.answer_id}")
    return {"peer_question_id": question_id, "status": "resolved", "rewarded": reward is not None}


# ---------------------------------------------------------------- 教師：推薦、隱藏

def _staff_answer(cur, answer_id: int, user: dict) -> dict:
    row = cur.execute(
        """SELECT a.*, q.course_id, q.title AS question_title, q.accepted_answer_id, q.asker_id
           FROM peer_answers a JOIN peer_questions q USING (peer_question_id)
           WHERE a.answer_id = %s FOR UPDATE OF a""", (answer_id,),
    ).fetchone()
    if row is None:
        raise fail(404, "answer_not_found", "找不到這則回答")
    try:
        get_course_for_manage(cur, row["course_id"], user)
    except HTTPException:
        raise fail(404, "answer_not_found", "找不到這則回答")
    return row


@router.post("/peer-answers/{answer_id}/recommend")
def recommend_answer(answer_id: int, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        a = _staff_answer(cur, answer_id, user)
        if a["hidden_at"]:
            raise fail(409, "answer_hidden", "已隱藏的回答不能推薦")
        if a["recommended_at"]:
            return {"answer_id": answer_id, "recommended": True, "rewarded": False}
        cur.execute("UPDATE peer_answers SET recommended_at = now() WHERE answer_id = %s", (answer_id,))
        reward = coins.award(cur, a["author_id"], "peer_recommended", f"answer:{answer_id}", a["course_id"])
        gained = f"，獲得 {reward['amount']} 學分幣" if reward else ""
        _notify(cur, a["author_id"], f"老師推薦了你的回答{gained}", f"問題：{a['question_title']}", a["course_id"],
                user["user_id"], f"peer-recommend:{answer_id}")
    return {"answer_id": answer_id, "recommended": True, "rewarded": reward is not None}


@router.post("/peer-answers/{answer_id}/hide")
def hide_answer(answer_id: int, user: Staff):
    """隱藏不當回答：扣回這則回答拿到的採納與推薦獎勵；若是被採納的回答，問題改回待解決。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        a = _staff_answer(cur, answer_id, user)
        if a["hidden_at"]:
            return {"answer_id": answer_id, "hidden": True, "reversed": 0}
        cur.execute("UPDATE peer_answers SET hidden_at = now() WHERE answer_id = %s", (answer_id,))
        if a["accepted_answer_id"] == answer_id:
            cur.execute("""UPDATE peer_questions SET status = 'open', accepted_answer_id = NULL, resolved_at = NULL
                           WHERE peer_question_id = %s""", (a["peer_question_id"],))
        reversed_total = 0
        for source in ("peer_accepted", "peer_recommended"):
            txn = coins.reverse_reward(cur, user["user_id"], a["author_id"], source, f"answer:{answer_id}",
                                       "回答被老師隱藏")
            if txn:
                reversed_total += -txn["amount"]
    return {"answer_id": answer_id, "hidden": True, "reversed": reversed_total}


@router.post("/peer-answers/{answer_id}/unhide")
def unhide_answer(answer_id: int, user: Staff):
    """取消隱藏（已扣回的獎勵不會自動補回，需要時由老師手動發放）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _staff_answer(cur, answer_id, user)
        cur.execute("UPDATE peer_answers SET hidden_at = NULL WHERE answer_id = %s", (answer_id,))
    return {"answer_id": answer_id, "hidden": False}


@router.post("/peer-questions/{question_id}/hide")
def hide_question(question_id: int, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q = _question(cur, question_id, user, lock=True)
        if not q["can_manage"]:
            raise fail(404, "question_not_found", "找不到這個問題")
        # resolved 有 CHECK 綁 accepted_answer_id；隱藏時保留採納紀錄的話會違反 CHECK，所以一併清掉
        cur.execute("""UPDATE peer_questions SET status = 'hidden', accepted_answer_id = NULL, resolved_at = NULL
                       WHERE peer_question_id = %s""", (question_id,))
    return {"peer_question_id": question_id, "status": "hidden"}
