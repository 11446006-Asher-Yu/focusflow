"""校園地圖對話（v0.22）：依學生目前的學習狀態，決定老師、阿棠、小傅先說什麼。

只讀不寫：題目作答沿用 POST /api/quiz/questions/{id}/answer，教 AI 學弟沿用 /teach。
學生以外（教師、管理員）一律回傳空狀態，地圖對話退回固定劇情。
"""
from fastapi import APIRouter
from psycopg.rows import dict_row

from ..db import pool
from ..deps import CurrentUser
from .courses import get_course_for_view

router = APIRouter(prefix="/api", tags=["world"])

EMPTY = {"assignment": None, "recent_video": None, "video_check": None, "pop_quiz": None,
         "open_peer": None, "recent_teach": None, "teach_check": None, "junior_gap": None}

# 對話裡只出能當場自動批改的題型（選擇、是非）：不花 AI 費用，也不用打字
QUIZ_PICK = """
    SELECT q.question_id, q.qtype, q.prompt, q.options, q.video_id, q.start_sec, v.title AS video_title
    FROM quiz_questions q LEFT JOIN videos v ON v.video_id = q.video_id
    WHERE q.course_id = %(c)s AND q.status = 'published' AND q.qtype IN ('choice', 'truefalse')
      AND (%(video)s::bigint IS NULL OR q.video_id = %(video)s)
    ORDER BY
      EXISTS (SELECT 1 FROM quiz_attempts a WHERE a.question_id = q.question_id
                AND a.user_id = %(u)s AND a.is_correct),          -- 還沒答對的優先
      (%(topic)s::text IS NOT NULL AND q.prompt ILIKE '%%' || %(topic)s || '%%') DESC,   -- 和主題有關的優先
      random()
    LIMIT 1"""


def _quiz(cur, course_id: int, user_id: int, *, video_id: int | None = None, topic: str | None = None):
    return cur.execute(QUIZ_PICK, {"c": course_id, "u": user_id, "video": video_id, "topic": topic}).fetchone()


@router.get("/courses/{course_id}/world/dialogue")
def dialogue_state(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_view(cur, course_id, user)
        if user["role"] != "student":
            return dict(EMPTY)
        u = user["user_id"]
        quiz_on = "quiz" in course["practice_areas"]
        state = dict(EMPTY)

        # 老師出的「教 AI 學弟」題目：還開放、自己還沒完成的，截止日近的優先（小傅轉述、老師說明）
        state["assignment"] = cur.execute(
            """SELECT a.assignment_id, a.topic, a.instructions, a.due_at,
                      (SELECT s.session_id FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                         AND s.user_id = %(u)s AND s.status = 'active' ORDER BY s.created_at DESC LIMIT 1)
                        AS active_session_id
               FROM teach_assignments a
               WHERE a.course_id = %(c)s AND a.closed_at IS NULL
                 AND NOT EXISTS (SELECT 1 FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                                   AND s.user_id = %(u)s AND s.status = 'finished')
               ORDER BY (a.due_at IS NULL), a.due_at, a.created_at DESC
               LIMIT 1""", {"u": u, "c": course_id}).fetchone()

        # 最近 7 天看過（看完優先）的這門課影片（阿棠檢查、小傅追問）
        state["recent_video"] = cur.execute(
            """SELECT vv.video_id, v.title, vv.completed_at
               FROM video_views vv
               JOIN course_videos cv ON cv.video_id = vv.video_id AND cv.course_id = %(c)s
               JOIN videos v ON v.video_id = vv.video_id
               WHERE vv.student_id = %(u)s
                 AND coalesce(vv.completed_at, vv.first_opened_at) > now() - interval '7 days'
               ORDER BY (vv.completed_at IS NULL), coalesce(vv.completed_at, vv.first_opened_at) DESC
               LIMIT 1""", {"u": u, "c": course_id}).fetchone()
        if quiz_on and state["recent_video"]:
            state["video_check"] = _quiz(cur, course_id, u, video_id=state["recent_video"]["video_id"])

        # 交流信箱：別人問、還沒解決、自己也還沒回答過的問題（阿棠邀請回答）
        state["open_peer"] = cur.execute(
            """SELECT q.peer_question_id, q.title,
                      (SELECT count(*) FROM peer_questions o WHERE o.course_id = %(c)s AND o.status = 'open'
                         AND o.asker_id <> %(u)s) AS open_count
               FROM peer_questions q
               WHERE q.course_id = %(c)s AND q.status = 'open' AND q.asker_id <> %(u)s
                 AND NOT EXISTS (SELECT 1 FROM peer_answers a WHERE a.peer_question_id = q.peer_question_id
                                   AND a.author_id = %(u)s)
               ORDER BY q.created_at DESC
               LIMIT 1""", {"u": u, "c": course_id}).fetchone()

        # 最近一次教完小傅（3 天內）：老師驗收；小傅記得還沒聽懂的地方
        last_teach = cur.execute(
            """SELECT session_id, topic, score_total, finished_at, feedback -> 'missing' AS missing,
                      finished_at > now() - interval '3 days' AS recent
               FROM teach_sessions
               WHERE user_id = %(u)s AND course_id = %(c)s AND status = 'finished'
               ORDER BY finished_at DESC
               LIMIT 1""", {"u": u, "c": course_id}).fetchone()
        if last_teach:
            missing = [m.get("point") for m in (last_teach.pop("missing") or []) if isinstance(m, dict) and m.get("point")]
            recent = last_teach.pop("recent")
            if missing:
                state["junior_gap"] = {"topic": last_teach["topic"], "point": missing[0]}
            if recent:
                state["recent_teach"] = last_teach
                if quiz_on:
                    state["teach_check"] = _quiz(cur, course_id, u, topic=last_teach["topic"])

        if quiz_on:
            state["pop_quiz"] = _quiz(cur, course_id, u)
        return state
