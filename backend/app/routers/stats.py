"""學生與教師儀表板統計（手冊 FR-19、B-RT-13）。

學生：每門課的觀看進度（處理完成的影片中看完幾支）、本週提問數、最近的提問。
教師：每門課的修課人數、平均進度、近 7 天提問與無法回答的題數、最近的提問（不顯示學生姓名）。
單一課程：每支影片的觀看／看完人數、近 14 天每日提問數、最近無法回答的問題（找出教材沒講清楚的地方）。
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.rows import dict_row

from ..db import pool
from ..deps import require_roles
from .courses import get_course_for_manage

router = APIRouter(prefix="/api", tags=["stats"])

# 「本週」以近 7 天計，日期一律用台灣時間
DAYS_7 = "now() - interval '7 days'"


@router.get("/stats/student")
def student_stats(user: dict = Depends(require_roles("student"))):
    uid = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT c.course_id, c.title, u.name AS teacher_name,
                       count(v.video_id)                         AS total_videos,
                       count(vv.completed_at)                    AS completed_videos,
                       count(vv.first_opened_at)                 AS opened_videos,
                       (SELECT count(*) FROM questions q
                         WHERE q.user_id = %(u)s AND q.course_id = c.course_id
                           AND q.asked_at >= {DAYS_7})           AS questions_7d
                FROM enrollments e
                JOIN courses c ON c.course_id = e.course_id AND c.status = 'published'
                JOIN users u   ON u.user_id = c.teacher_id
                LEFT JOIN course_videos cv ON cv.course_id = c.course_id
                LEFT JOIN videos v ON v.video_id = cv.video_id AND v.status = 'completed'
                LEFT JOIN video_views vv ON vv.video_id = v.video_id AND vv.student_id = %(u)s
                WHERE e.student_id = %(u)s AND e.status = 'active'
                GROUP BY c.course_id, c.title, u.name
                ORDER BY c.title""",
            {"u": uid},
        )
        courses = cur.fetchall()
        cur.execute(
            """SELECT q.question_id, q.course_id, c.title AS course_title, q.question_text, q.status,
                      q.channel, q.conversation_id, q.asked_at,
                      CASE WHEN 'student' = 'admin' THEN TRUE
                        WHEN 'student' = 'teacher' THEN c.teacher_id = %(u)s
                        ELSE c.status = 'published' AND EXISTS (
                               SELECT 1 FROM enrollments e WHERE e.course_id = c.course_id
                               AND e.student_id = %(u)s AND e.status = 'active') END AS can_open
               FROM questions q JOIN courses c ON c.course_id = q.course_id
               WHERE q.user_id = %(u)s ORDER BY q.asked_at DESC LIMIT 5""",
            {"u": uid},
        )
        recent = cur.fetchall()
    return {"courses": courses, "recent_questions": recent}


@router.get("/stats/teacher")
def teacher_stats(user: dict = Depends(require_roles("teacher", "admin"))):
    """管理員看全部課程，教師只看自己的課程。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        params = {"u": user["user_id"], "admin": user["role"] == "admin"}
        cur.execute(
            f"""WITH my AS (
                    SELECT c.course_id, c.title, c.status FROM courses c
                    WHERE (%(admin)s OR c.teacher_id = %(u)s) AND c.status <> 'archived'),
                vids AS (
                    SELECT cv.course_id, count(*) AS ready_videos FROM course_videos cv
                    JOIN videos v ON v.video_id = cv.video_id AND v.status = 'completed'
                    GROUP BY cv.course_id),
                prog AS (   -- 每位有效修課學生看完的影片數
                    SELECT e.course_id, e.student_id, count(vv.completed_at) AS done
                    FROM enrollments e
                    LEFT JOIN course_videos cv ON cv.course_id = e.course_id
                    LEFT JOIN videos v ON v.video_id = cv.video_id AND v.status = 'completed'
                    LEFT JOIN video_views vv ON vv.video_id = v.video_id AND vv.student_id = e.student_id
                    WHERE e.status = 'active'
                    GROUP BY e.course_id, e.student_id)
                SELECT my.course_id, my.title, my.status,
                       COALESCE(vids.ready_videos, 0) AS ready_videos,
                       count(prog.student_id)          AS students,
                       CASE WHEN COALESCE(vids.ready_videos, 0) = 0 OR count(prog.student_id) = 0 THEN 0
                            ELSE round(100.0 * sum(prog.done) / (vids.ready_videos * count(prog.student_id)))
                       END                             AS avg_progress_pct,
                       count(prog.student_id) FILTER (WHERE vids.ready_videos > 0
                                                        AND prog.done >= vids.ready_videos) AS finished_students,
                       (SELECT count(*) FROM questions q WHERE q.course_id = my.course_id
                          AND q.asked_at >= {DAYS_7})                              AS questions_7d,
                       (SELECT count(*) FROM questions q WHERE q.course_id = my.course_id
                          AND q.asked_at >= {DAYS_7} AND q.status = 'no_match')    AS no_match_7d
                FROM my
                LEFT JOIN vids ON vids.course_id = my.course_id
                LEFT JOIN prog ON prog.course_id = my.course_id
                GROUP BY my.course_id, my.title, my.status, vids.ready_videos
                ORDER BY my.title""",
            params,
        )
        courses = cur.fetchall()
        cur.execute(
            """SELECT q.question_id, q.course_id, c.title AS course_title, q.question_text, q.status,
                      q.channel, q.asked_at
               FROM questions q JOIN courses c ON c.course_id = q.course_id
               JOIN users s ON s.user_id = q.user_id AND s.role = 'student'
               WHERE (%(admin)s OR c.teacher_id = %(u)s)
               ORDER BY q.asked_at DESC LIMIT 10""",
            params,
        )
        recent = cur.fetchall()
    return {"courses": courses, "recent_questions": recent}


@router.get("/courses/{course_id}/stats")
def course_stats(course_id: int, user: dict = Depends(require_roles("teacher", "admin"))):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("SELECT count(*) AS n FROM enrollments WHERE course_id = %s AND status = 'active'", (course_id,))
        students = cur.fetchone()["n"]
        cur.execute(
            """SELECT v.video_id, v.title,
                      count(vv.student_id)    AS viewers,
                      count(vv.completed_at)  AS completers
               FROM course_videos cv
               JOIN videos v ON v.video_id = cv.video_id AND v.status = 'completed'
               LEFT JOIN video_views vv ON vv.video_id = v.video_id AND EXISTS (
                    SELECT 1 FROM enrollments e WHERE e.course_id = cv.course_id
                      AND e.student_id = vv.student_id AND e.status = 'active')
               WHERE cv.course_id = %s
               GROUP BY v.video_id, v.title, cv.position
               ORDER BY cv.position, v.video_id""",
            (course_id,),
        )
        videos = cur.fetchall()
        cur.execute(
            """SELECT d::date AS day,
                      count(q.question_id) AS questions,
                      count(q.question_id) FILTER (WHERE q.status = 'no_match') AS no_match
               FROM generate_series((now() AT TIME ZONE 'Asia/Taipei')::date - 13,
                                    (now() AT TIME ZONE 'Asia/Taipei')::date, interval '1 day') AS d
               LEFT JOIN questions q ON q.course_id = %s
                     AND (q.asked_at AT TIME ZONE 'Asia/Taipei')::date = d::date
               GROUP BY d ORDER BY d""",
            (course_id,),
        )
        daily = cur.fetchall()
        cur.execute(
            """SELECT q.question_id, q.question_text, q.channel, q.asked_at FROM questions q
               WHERE q.course_id = %s AND q.status = 'no_match'
               ORDER BY q.asked_at DESC LIMIT 10""",
            (course_id,),
        )
        no_match = cur.fetchall()
    return {"students": students, "videos": videos, "daily": daily, "recent_no_match": no_match}


@router.get("/stats/teacher/questions")
def teacher_questions(user: dict = Depends(require_roles("teacher", "admin")),
                      course_id: Annotated[int | None, Query(gt=0)] = None,
                      status: Literal["answered", "no_match", "failed", "pending"] | None = None,
                      before: Annotated[int | None, Query(gt=0, description="上一頁最後一題的 question_id")] = None,
                      limit: Annotated[int, Query(ge=1, le=50)] = 20):
    """學生提問清單（新到舊、分頁）：可依課程、狀態篩選；含已封存的課。不顯示學生姓名。
    同時回傳每種狀態的總數（套用課程篩選），讓老師一眼看到有幾題無法回答。"""
    params = {"u": user["user_id"], "admin": user["role"] == "admin", "c": course_id,
              "s": status, "before": before, "n": limit + 1}
    scope = """FROM questions q JOIN courses c ON c.course_id = q.course_id
               JOIN users s ON s.user_id = q.user_id AND s.role = 'student'
               WHERE (%(admin)s OR c.teacher_id = %(u)s)
                 AND (%(c)s::bigint IS NULL OR q.course_id = %(c)s)"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT q.question_id, q.course_id, c.title AS course_title, q.question_text, q.status,
                       q.channel, q.asked_at
                {scope}
                  AND (%(s)s::text IS NULL OR q.status = %(s)s)
                  AND (%(before)s::bigint IS NULL OR (q.asked_at, q.question_id) <
                       (SELECT asked_at, question_id FROM questions WHERE question_id = %(before)s))
                ORDER BY q.asked_at DESC, q.question_id DESC LIMIT %(n)s""",
            params,
        )
        rows = cur.fetchall()
        cur.execute(f"SELECT q.status, count(*) AS n {scope} GROUP BY q.status", params)
        counts = {r["status"]: r["n"] for r in cur.fetchall()}
    return {"questions": rows[:limit], "has_more": len(rows) > limit, "counts": counts}


@router.get("/stats/teacher/questions/{question_id}")
def teacher_question(question_id: int, user: dict = Depends(require_roles("teacher", "admin"))):
    """老師看自己課程裡某一題學生提問的 AI 回答與引用的影片片段（不含學生姓名）；不是自己的課一律 404。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT q.question_id, q.course_id, c.title AS course_title, q.question_text, q.answer_text,
                      q.status, q.channel, q.from_faq, q.asked_at, q.answered_at
               FROM questions q JOIN courses c ON c.course_id = q.course_id
               JOIN users s ON s.user_id = q.user_id AND s.role = 'student'
               WHERE q.question_id = %(q)s AND (%(admin)s OR c.teacher_id = %(u)s)""",
            {"q": question_id, "u": user["user_id"], "admin": user["role"] == "admin"},
        )
        question = cur.fetchone()
        if question is None:
            raise HTTPException(404, {"code": "question_not_found", "message": "找不到這個提問"})
        cur.execute(
            """SELECT rank, video_id, video_title, start_sec, end_sec, source
               FROM question_sources WHERE question_id = %s ORDER BY rank""", (question_id,))
        question["sources"] = cur.fetchall()
    return question
