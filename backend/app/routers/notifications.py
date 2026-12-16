"""站內通知中心（手冊 FR-18、圖 6-1-15）：只查本人的通知、游標分頁、未讀數、標記單筆或全部已讀、刪除（標記刪除，v0.21）。"""
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from psycopg.rows import dict_row

from ..db import pool
from ..deps import CurrentUser

router = APIRouter(prefix="/api/notifications", tags=["notifications"])

COLUMNS = """notification_id, type, title, content, course_id, video_id, read_at, created_at"""


def _unread(cur, user_id: int) -> int:
    cur.execute("SELECT count(*) AS n FROM notifications WHERE recipient_id = %s AND read_at IS NULL AND dismissed_at IS NULL", (user_id,))
    return cur.fetchone()["n"]


@router.get("")
def list_notifications(user: CurrentUser,
                       cursor: Annotated[int | None, Query(gt=0)] = None,
                       limit: Annotated[int, Query(ge=1, le=50)] = 20,
                       type: Literal["video_completed", "announcement", "teach_assignment", "coins", "peer",
                                     "exhibit", "shop"] | None = None):
    """cursor 是上一頁最後一則的 notification_id（新到舊）。
    type：只列出這一類（校園公告欄只要系統公告）；未讀數仍是全部通知的未讀數。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {COLUMNS} FROM notifications
                WHERE recipient_id = %(u)s AND dismissed_at IS NULL AND (%(c)s::bigint IS NULL OR notification_id < %(c)s)
                  AND (%(t)s::text IS NULL OR type = %(t)s)
                ORDER BY notification_id DESC LIMIT %(n)s""",
            {"u": user["user_id"], "c": cursor, "t": type, "n": limit + 1},
        )
        rows = cur.fetchall()
        more = len(rows) > limit
        rows = rows[:limit]
        return {
            "notifications": rows,
            "unread_count": _unread(cur, user["user_id"]),
            "next_cursor": rows[-1]["notification_id"] if more else None,
        }


@router.get("/unread-count")
def unread_count(user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"unread_count": _unread(cur, user["user_id"])}


@router.post("/{notification_id}/read")
def mark_read(notification_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE notifications SET read_at = COALESCE(read_at, now())
               WHERE notification_id = %s AND recipient_id = %s AND dismissed_at IS NULL RETURNING read_at""",
            (notification_id, user["user_id"]),
        )
        row = cur.fetchone()
        if row is None:          # 不存在或不是本人的通知，一律 404（不透露是否存在）
            raise HTTPException(404, {"code": "notification_not_found", "message": "找不到這則通知"})
        return {"read_at": row["read_at"], "unread_count": _unread(cur, user["user_id"])}


@router.post("/read-all")
def mark_all_read(user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("UPDATE notifications SET read_at = now() WHERE recipient_id = %s AND read_at IS NULL AND dismissed_at IS NULL",
                    (user["user_id"],))
        return {"updated": cur.rowcount, "unread_count": 0}


# 刪除採標記刪除（dismissed_at）：保留資料列，(recipient_id, dedupe_key) 的防重複才不會失效
@router.post("/clear-read")
def clear_read(user: CurrentUser):
    """清除所有已讀通知；未讀的保留，避免還沒看到就被清掉。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("""UPDATE notifications SET dismissed_at = now()
                       WHERE recipient_id = %s AND read_at IS NOT NULL AND dismissed_at IS NULL""",
                    (user["user_id"],))
        return {"cleared": cur.rowcount, "unread_count": _unread(cur, user["user_id"])}


@router.delete("/{notification_id}")
def dismiss(notification_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE notifications SET dismissed_at = now(), read_at = COALESCE(read_at, now())
               WHERE notification_id = %s AND recipient_id = %s AND dismissed_at IS NULL
               RETURNING notification_id""",
            (notification_id, user["user_id"]),
        )
        if cur.fetchone() is None:   # 不存在、不是本人的或已刪除，一律 404
            raise HTTPException(404, {"code": "notification_not_found", "message": "找不到這則通知"})
        return {"deleted": True, "unread_count": _unread(cur, user["user_id"])}
