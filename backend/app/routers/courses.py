"""課程（手冊 FR-05、UC-02 的課程部分）。修課名單在 enrollments.py。

權限：
  教師：只能看到、修改自己的課程
  管理員：可跨課程管理
  學生：只看得到「有效修課且已發布」的課程
"""
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException, status
from psycopg.rows import dict_row
from pydantic import BaseModel, StringConstraints

from .. import youtube
from ..config import resolve_path, settings
from ..db import pool
from ..deps import CurrentUser, require_roles
from ..pipeline.embedding import EMBEDDING_RULE

router = APIRouter(prefix="/api/courses", tags=["courses"])

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]

COURSE_COLUMNS = """c.course_id, c.teacher_id, u.name AS teacher_name, c.title, c.description,
                    c.status, c.created_at, c.updated_at, c.practice_areas"""


def _not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, {"code": "course_not_found", "message": "找不到這門課程"})


def get_course_for_manage(cur, course_id: int, user: dict) -> dict:
    """取得可管理的課程：教師須為擁有者，管理員不限。沒有權限時一律回 404，不透露課程是否存在。"""
    cur.execute(
        f"SELECT {COURSE_COLUMNS} FROM courses c JOIN users u ON u.user_id = c.teacher_id WHERE c.course_id = %s",
        (course_id,),
    )
    course = cur.fetchone()
    if course is None or (user["role"] != "admin" and course["teacher_id"] != user["user_id"]):
        raise _not_found()
    return course


def get_course_for_view(cur, course_id: int, user: dict) -> dict:
    if user["role"] in ("teacher", "admin"):
        return get_course_for_manage(cur, course_id, user)
    cur.execute(
        f"""SELECT {COURSE_COLUMNS}
            FROM courses c
            JOIN users u ON u.user_id = c.teacher_id
            JOIN enrollments e ON e.course_id = c.course_id
            WHERE c.course_id = %s AND e.student_id = %s AND e.status = 'active' AND c.status = 'published'""",
        (course_id, user["user_id"]),
    )
    course = cur.fetchone()
    if course is None:
        raise _not_found()
    return course


# ---------------------------------------------------------------- 列表

@router.get("")
def list_courses(user: CurrentUser):
    video_count = """(SELECT count(*) FROM course_videos cv WHERE cv.course_id = c.course_id) AS video_count"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if user["role"] == "admin":
            cur.execute(f"""SELECT {COURSE_COLUMNS}, {video_count}
                            FROM courses c JOIN users u ON u.user_id = c.teacher_id
                            ORDER BY c.created_at DESC""")
        elif user["role"] == "teacher":
            cur.execute(f"""SELECT {COURSE_COLUMNS}, {video_count}
                            FROM courses c JOIN users u ON u.user_id = c.teacher_id
                            WHERE c.teacher_id = %s ORDER BY c.created_at DESC""", (user["user_id"],))
        else:
            cur.execute(f"""SELECT {COURSE_COLUMNS}, {video_count}
                            FROM courses c
                            JOIN users u ON u.user_id = c.teacher_id
                            JOIN enrollments e ON e.course_id = c.course_id
                            WHERE e.student_id = %s AND e.status = 'active' AND c.status = 'published'
                            ORDER BY c.title""", (user["user_id"],))
        return {"courses": cur.fetchall()}


# ---------------------------------------------------------------- 建立

class CourseIn(BaseModel):
    title: Title
    description: Description = ""
    teacher_id: int | None = None      # 只有管理員可指定授課教師


@router.post("", status_code=status.HTTP_201_CREATED)
def create_course(body: CourseIn, user: Annotated[dict, Depends(require_roles("teacher", "admin"))]):
    teacher_id = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if user["role"] == "admin":
            if body.teacher_id is None:
                raise HTTPException(400, {"code": "teacher_required", "message": "請指定授課教師"})
            cur.execute("SELECT 1 FROM users WHERE user_id = %s AND role = 'teacher' AND is_active", (body.teacher_id,))
            if cur.fetchone() is None:
                raise HTTPException(400, {"code": "teacher_not_found", "message": "找不到這位教師"})
            teacher_id = body.teacher_id
        cur.execute(
            "INSERT INTO courses (teacher_id, title, description) VALUES (%s, %s, %s) RETURNING course_id",
            (teacher_id, body.title, body.description),
        )
        course_id = cur.fetchone()["course_id"]
        return {"course": get_course_for_manage(cur, course_id, user)}


# ---------------------------------------------------------------- 單一課程

@router.get("/{course_id}")
def get_course(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"course": get_course_for_view(cur, course_id, user)}


@router.get("/{course_id}/world")
def get_course_world(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_view(cur, course_id, user)
        cur.execute(
            """SELECT u.character - 'looks' AS teacher_character,
                      (SELECT jsonb_build_object('video_id', v.video_id, 'title', v.title)
                         FROM course_videos cv JOIN videos v USING (video_id)
                        WHERE cv.course_id = %(course_id)s AND v.status = 'completed'
                        ORDER BY cv.position, v.video_id LIMIT 1) AS video,
                      (%(quiz)s AND EXISTS (
                        SELECT 1 FROM quiz_questions
                         WHERE course_id = %(course_id)s AND status = 'published'
                      )) AS quiz,
                      (%(practice)s AND EXISTS (
                        SELECT 1 FROM practice_sets ps JOIN practice_problems pp USING (set_id)
                         WHERE ps.course_id = %(course_id)s
                           AND ps.status = 'published' AND pp.status = 'published'
                      )) AS practice,
                      -- ai_ready：有影片逐字稿以目前的嵌入模型建好索引，AI 提問與向小傅解說都靠它
                      --（條件與 questions.py、teach.py 的 ready 相同，地圖顯示的按鈕點了一定能用）
                      EXISTS (
                        SELECT 1 FROM course_videos cv
                          JOIN videos v USING (video_id) JOIN segments s USING (video_id)
                         WHERE cv.course_id = %(course_id)s AND v.status = 'completed'
                           AND s.embedding IS NOT NULL AND s.embedding_model = %(embedding_rule)s
                      ) AS ai_ready
                 FROM users u WHERE u.user_id = %(teacher_id)s""",
            {
                "course_id": course_id,
                "teacher_id": course["teacher_id"],
                "quiz": "quiz" in course["practice_areas"],
                "practice": "sql" in course["practice_areas"],
                "embedding_rule": EMBEDDING_RULE,
            },
        )
        resources = cur.fetchone()
        return {
            "title": course["title"],
            "teacher": {"name": course["teacher_name"], "character": resources.pop("teacher_character")},
            "resources": resources,
        }


class CoursePatch(BaseModel):
    title: Title | None = None
    description: Description | None = None
    status: Literal["draft", "published", "archived"] | None = None
    practice_areas: list[Literal["sql", "quiz"]] | None = None      # v0.17 開啟的練習區


@router.patch("/{course_id}")
def update_course(course_id: int, body: CoursePatch,
                  user: Annotated[dict, Depends(require_roles("teacher", "admin"))]):
    changes = body.model_dump(exclude_none=True)
    if "practice_areas" in changes:
        changes["practice_areas"] = sorted(set(changes["practice_areas"]))
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        if changes:
            # 欄位名稱來自固定的白名單（CoursePatch），值一律參數化
            sets = ", ".join(f"{k} = %({k})s" for k in changes)
            cur.execute(f"UPDATE courses SET {sets}, updated_at = now() WHERE course_id = %(id)s",
                        {**changes, "id": course_id})
        return {"course": get_course_for_manage(cur, course_id, user)}


# ---------------------------------------------------------------- 刪除（FR-05）

def _delete_plan(cur, course_id: int) -> dict:
    """刪除這門課會影響哪些資料（確認視窗與刪除共用）。"""
    cur.execute(
        """SELECT
             (SELECT count(*) FROM questions   WHERE course_id = %(c)s) AS question_count,
             (SELECT count(*) FROM enrollments WHERE course_id = %(c)s) AS enrollment_count,
             (SELECT count(*) FROM course_videos cv WHERE cv.course_id = %(c)s AND NOT EXISTS (
                SELECT 1 FROM course_videos o WHERE o.video_id = cv.video_id AND o.course_id <> %(c)s))
                                                                        AS videos_to_delete,
             (SELECT count(*) FROM course_videos cv WHERE cv.course_id = %(c)s AND EXISTS (
                SELECT 1 FROM course_videos o WHERE o.video_id = cv.video_id AND o.course_id <> %(c)s))
                                                                        AS shared_videos""",
        {"c": course_id},
    )
    plan = cur.fetchone()
    plan["is_demo_course"] = bool(settings.demo_course_id) and settings.demo_course_id == course_id
    plan["can_delete"] = plan["question_count"] == 0 and not plan["is_demo_course"]
    return plan


@router.get("/{course_id}/delete-preview")
def delete_preview(course_id: int, user: Annotated[dict, Depends(require_roles("teacher", "admin"))]):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        return {"plan": _delete_plan(cur, course_id)}


@router.delete("/{course_id}")
def delete_course(course_id: int, user: Annotated[dict, Depends(require_roles("teacher", "admin"))]):
    """刪除課程（手冊 FR-05、使用手冊圖 12-4-5）。

    有提問紀錄的課程不能刪除，請改用封存（未拍板 candidate；手冊是連提問一起刪）：
    提問是學生的學習紀錄，questions.course_id 也設為 ON DELETE RESTRICT，資料庫同樣會擋下。
    只在這門課的影片一併刪除（同刪除影片：片段、觀看紀錄、通知，系統上傳的 YouTube 影片排入刪除）；
    也掛在其他課程的影片保留，只移除這門課的掛載。修課名單、對話、快取、批次、綁定碼、通知由外鍵 CASCADE 刪除，
    LINE 目前課程改為未選，使用紀錄保留（course_id 改為 NULL）。
    """
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("SELECT course_id FROM courses WHERE course_id = %s FOR UPDATE", (course_id,))
        plan = _delete_plan(cur, course_id)
        if plan["is_demo_course"]:
            raise HTTPException(409, {"code": "demo_course",
                                      "message": "這是展示課程（DEMO_COURSE_ID），新註冊的學生會自動加入，不能刪除"})
        if plan["question_count"]:
            raise HTTPException(409, {"code": "course_has_questions",
                                      "message": f"這門課已有 {plan['question_count']} 筆學生提問紀錄，不能刪除；"
                                                 "要停止開放請改為「已封存」"})
        cur.execute(
            """SELECT v.* FROM videos v JOIN course_videos cv ON cv.video_id = v.video_id AND cv.course_id = %(c)s
               WHERE NOT EXISTS (SELECT 1 FROM course_videos o WHERE o.video_id = v.video_id AND o.course_id <> %(c)s)
               FOR UPDATE OF v""",
            {"c": course_id},
        )
        videos = cur.fetchall()
        if any(v["status"] == "processing" for v in videos):
            raise HTTPException(409, {"code": "video_busy", "message": "課程裡有影片正在處理，完成或失敗後才能刪除"})
        ids = [v["video_id"] for v in videos]
        if ids:
            cur.execute("SELECT 1 FROM youtube_uploads WHERE video_id = ANY(%s) AND status = 'uploading'", (ids,))
            if cur.fetchone():
                raise HTTPException(409, {"code": "youtube_uploading",
                                          "message": "課程裡有影片正在上傳 YouTube，上傳結束後才能刪除"})
        youtube_queued = sum(1 for v in videos if youtube.queue_deletion(cur, v, user["user_id"]))
        if ids:
            cur.execute("DELETE FROM videos WHERE video_id = ANY(%s)", (ids,))
        try:
            cur.execute("DELETE FROM courses WHERE course_id = %s", (course_id,))
        except psycopg.errors.ForeignKeyViolation:
            # 檢查之後剛好有學生提問（questions 為 RESTRICT）：整個交易回滾，什麼都不刪
            raise HTTPException(409, {"code": "course_has_questions",
                                      "message": "這門課剛剛有學生提問，不能刪除；要停止開放請改為「已封存」"})
    # 交易提交後才刪本機影片檔（同刪除影片）
    for v in videos:
        if v["source_type"] == "upload" and v["file_path"]:
            try:
                resolve_path(v["file_path"]).unlink(missing_ok=True)
            except OSError:
                pass
    return {"ok": True, "deleted_videos": len(ids), "kept_videos": plan["shared_videos"],
            "youtube_deletions_queued": youtube_queued}
