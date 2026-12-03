"""課程（手冊 FR-05、UC-02 的課程部分）。修課名單在 enrollments.py。

權限：
  教師：只能看到、修改自己的課程
  管理員：可跨課程管理
  學生：只看得到「有效修課且已發布」的課程
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from psycopg.rows import dict_row
from pydantic import BaseModel, StringConstraints

from ..db import pool
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="/api/courses", tags=["courses"])

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]

COURSE_COLUMNS = """c.course_id, c.teacher_id, u.name AS teacher_name, c.title, c.description,
                    c.status, c.created_at, c.updated_at"""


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


class CoursePatch(BaseModel):
    title: Title | None = None
    description: Description | None = None
    status: Literal["draft", "published", "archived"] | None = None


@router.patch("/{course_id}")
def update_course(course_id: int, body: CoursePatch,
                  user: Annotated[dict, Depends(require_roles("teacher", "admin"))]):
    changes = body.model_dump(exclude_none=True)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        if changes:
            # 欄位名稱來自固定的白名單（CoursePatch），值一律參數化
            sets = ", ".join(f"{k} = %({k})s" for k in changes)
            cur.execute(f"UPDATE courses SET {sets}, updated_at = now() WHERE course_id = %(id)s",
                        {**changes, "id": course_id})
        return {"course": get_course_for_manage(cur, course_id, user)}
