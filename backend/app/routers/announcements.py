"""公告欄（028）：課程公告＋全站公告。

- 課程公告：授課老師（或管理員）對自己的課發布；修課學生在那門課的校園公告欄看得到。
- 全站公告：管理員發布（在 admin.py），每個公告欄都會顯示。
- 公告不建立個人通知：通知頁只放跟自己有關的事，公告欄放「大家都該知道的事」。
"""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from ..db import pool
from ..deps import CurrentUser
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["announcements"])

COLUMNS = """a.announcement_id, a.course_id, c.title AS course_title, a.title, a.content, a.created_at,
             u.name AS author_name"""
FROM = """announcements a LEFT JOIN courses c ON c.course_id = a.course_id
          LEFT JOIN users u ON u.user_id = a.author_id"""


class AnnouncementIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=2000)

    @field_validator("title", "content")
    @classmethod
    def strip(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("不可空白")
        return v


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def get_announcement(cur, announcement_id: int) -> dict:
    cur.execute(f"SELECT {COLUMNS} FROM {FROM} WHERE a.announcement_id = %s", (announcement_id,))
    return cur.fetchone()


@router.get("/announcements")
def board(user: CurrentUser, course_id: Annotated[int | None, Query(gt=0)] = None,
          limit: Annotated[int, Query(ge=1, le=50)] = 30):
    """公告欄：全站公告＋課程公告（新到舊）。
    有 course_id：只看那門課（要能進那門課）；沒有：看自己所有課的公告（學生＝修課中的已發布課程，老師＝自己的課）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if course_id is not None:
            get_course_for_view(cur, course_id, user)
            scope, params = "a.course_id = %(c)s", {"c": course_id}
        elif user["role"] == "admin":
            scope, params = "TRUE", {}
        elif user["role"] == "teacher":
            scope, params = "c.teacher_id = %(u)s", {"u": user["user_id"]}
        else:
            scope = """EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = a.course_id AND e.student_id = %(u)s
                                 AND e.status = 'active') AND c.status = 'published'"""
            params = {"u": user["user_id"]}
        cur.execute(f"""SELECT {COLUMNS} FROM {FROM}
                        WHERE a.course_id IS NULL OR ({scope})
                        ORDER BY a.created_at DESC, a.announcement_id DESC LIMIT %(n)s""", {**params, "n": limit})
        return {"announcements": cur.fetchall()}


@router.get("/courses/{course_id}/announcements")
def course_announcements(course_id: int, user: CurrentUser):
    """老師管理頁：這門課發過的公告（不含全站公告）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)          # 老師、管理員會改用「可管理」檢查
        cur.execute(f"SELECT {COLUMNS} FROM {FROM} WHERE a.course_id = %s ORDER BY a.created_at DESC, a.announcement_id DESC",
                    (course_id,))
        return {"announcements": cur.fetchall()}


@router.post("/courses/{course_id}/announcements", status_code=201)
def post_course_announcement(course_id: int, body: AnnouncementIn, user: CurrentUser):
    if user["role"] not in ("teacher", "admin"):
        raise _err(403, "forbidden", "只有授課老師可以發布課程公告")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("""INSERT INTO announcements (course_id, author_id, title, content)
                       VALUES (%s, %s, %s, %s) RETURNING announcement_id""",
                    (course_id, user["user_id"], body.title, body.content))
        return {"announcement": get_announcement(cur, cur.fetchone()["announcement_id"])}


@router.delete("/announcements/{announcement_id}")
def delete_announcement(announcement_id: int, user: CurrentUser):
    """課程公告：那門課的授課老師或管理員可以刪；全站公告：只有管理員可以刪。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT course_id FROM announcements WHERE announcement_id = %s FOR UPDATE", (announcement_id,))
        row = cur.fetchone()
        if row is None or user["role"] == "student":
            raise _err(404, "announcement_not_found", "找不到這則公告")
        if row["course_id"] is None:
            if user["role"] != "admin":
                raise _err(404, "announcement_not_found", "找不到這則公告")
        else:
            get_course_for_manage(cur, row["course_id"], user)
        cur.execute("DELETE FROM announcements WHERE announcement_id = %s", (announcement_id,))
        return {"ok": True}
