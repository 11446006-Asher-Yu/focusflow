"""管理員後台（手冊 FR-18、FR-19、UC-09、圖 6-1-20／6-1-21）。

每個請求都經 require_roles("admin") 重新查詢帳號狀態，管理員被停用後下一個請求即失效。
  統計：全站使用者、課程、影片、提問數與近期事件，以及系統服務狀態
  使用者：搜尋、修改姓名／角色／啟用狀態（不能停用自己或拿掉自己的管理員身分）
  公告：為每位啟用中的學生建立一則通知，回傳收件人數
  問題回報的處理在 routers/feedback.py（/api/admin/feedback）
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from .. import notify, youtube
from ..config import settings
from ..db import pool
from ..deps import USER_PUBLIC_COLUMNS, require_roles

router = APIRouter(prefix="/api/admin", tags=["admin"])

Admin = Annotated[dict, Depends(require_roles("admin"))]
WORKER_APP_NAME = "focusflow-worker"          # 與 app/worker.py 相同


def _err(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message})


# ---------------------------------------------------------------- 統計與服務狀態

@router.get("/stats")
def admin_stats(user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("""SELECT
              (SELECT jsonb_object_agg(role, n) FROM (SELECT role, count(*) AS n FROM users
                  WHERE is_active GROUP BY role) r)                                    AS users_by_role,
              (SELECT count(*) FROM users WHERE NOT is_active)                         AS inactive_users,
              (SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM courses
                  GROUP BY status) c)                                                  AS courses_by_status,
              (SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM videos
                  GROUP BY status) v)                                                  AS videos_by_status,
              (SELECT count(*) FROM questions
                WHERE (asked_at AT TIME ZONE 'Asia/Taipei')::date
                      = (now() AT TIME ZONE 'Asia/Taipei')::date)                      AS questions_today,
              (SELECT count(*) FROM questions WHERE asked_at >= now() - interval '7 days') AS questions_7d,
              (SELECT count(*) FROM questions)                                         AS questions_total,
              -- 本月（台灣時間）的生成用量：成本估算用；token 自 v0.11 起才記錄
              (SELECT count(*) FROM questions WHERE asked_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Taipei')
                                                    AT TIME ZONE 'Asia/Taipei' AND prompt_tokens IS NOT NULL)
                                                                                       AS month_generated,
              (SELECT count(*) FROM questions WHERE asked_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Taipei')
                                                    AT TIME ZONE 'Asia/Taipei' AND from_faq)
                                                                                       AS month_faq_hits,
              (SELECT COALESCE(sum(prompt_tokens), 0) FROM questions
                WHERE asked_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')
                                                                                       AS month_prompt_tokens,
              (SELECT COALESCE(sum(output_tokens), 0) FROM questions
                WHERE asked_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')
                                                                                       AS month_output_tokens,
              (SELECT count(*) FROM line_accounts)                                     AS line_bound,
              (SELECT count(*) FROM videos WHERE youtube_video_id IS NOT NULL)         AS youtube_uploaded,
              (SELECT count(*) FROM feedbacks WHERE status IN ('open', 'in_progress')) AS feedback_pending""")
        totals = cur.fetchone()
        for k in ("users_by_role", "courses_by_status", "videos_by_status"):
            totals[k] = totals[k] or {}

        # 系統服務狀態：worker 是否連著資料庫、佇列是否卡住、外部服務是否設定
        cur.execute("SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = %s", (WORKER_APP_NAME,))
        worker_online = cur.fetchone()["n"] > 0
        cur.execute("""SELECT count(*) FILTER (WHERE status = 'queued')     AS queued,
                              count(*) FILTER (WHERE status = 'processing') AS processing,
                              count(*) FILTER (WHERE status = 'failed')     AS failed,
                              EXTRACT(EPOCH FROM now() - min(queued_at) FILTER (WHERE status = 'queued'))::int
                                                                            AS oldest_queued_sec
                       FROM videos""")
        queue = cur.fetchone()
        services = {
            "database": True,
            "worker": worker_online,
            "gemini": bool(settings.gemini_api_key),
            "line": bool(settings.line_channel_secret and settings.line_channel_access_token),
            "youtube": youtube.ready(cur),
            "queue": queue,
        }

        cur.execute("""SELECT l.log_id, l.event, l.created_at, l.course_id, c.title AS course_title,
                              u.user_id, u.name AS user_name, u.role AS user_role
                       FROM usage_logs l
                       JOIN users u ON u.user_id = l.user_id
                       LEFT JOIN courses c ON c.course_id = l.course_id
                       ORDER BY l.created_at DESC, l.log_id DESC LIMIT 20""")
        events = cur.fetchall()
    return {"totals": totals, "services": services, "recent_events": events}


# ---------------------------------------------------------------- 使用者管理

@router.get("/users")
def list_users(user: Admin,
               q: Annotated[str, Query(max_length=100)] = "",
               role: Literal["student", "teacher", "admin", ""] = "",
               cursor: Annotated[int | None, Query(gt=0)] = None,
               limit: Annotated[int, Query(ge=1, le=100)] = 30):
    """依姓名或 Email 搜尋；cursor 是上一頁最後一位的 user_id（新到舊）。"""
    like = f"%{q.strip()}%" if q.strip() else None
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {USER_PUBLIC_COLUMNS} FROM users
                WHERE (%(like)s::text IS NULL OR name ILIKE %(like)s OR email ILIKE %(like)s)
                  AND (%(role)s = '' OR role = %(role)s)
                  AND (%(c)s::bigint IS NULL OR user_id < %(c)s)
                ORDER BY user_id DESC LIMIT %(n)s""",
            {"like": like, "role": role, "c": cursor, "n": limit + 1},
        )
        rows = cur.fetchall()
    more = len(rows) > limit
    rows = rows[:limit]
    return {"users": rows, "next_cursor": rows[-1]["user_id"] if more else None}


class UserPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    role: Literal["student", "teacher", "admin"] | None = None
    is_active: bool | None = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v):
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("姓名不可空白")
        return v


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: UserPatch, user: Admin):
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise _err(400, "validation_error", "沒有要修改的欄位")
    if user_id == user["user_id"] and (changes.get("is_active") is False or changes.get("role", "admin") != "admin"):
        raise _err(409, "cannot_modify_self", "不能停用自己，或拿掉自己的管理員身分")
    sets = ", ".join(f"{k} = %({k})s" for k in changes)      # 欄位名稱來自上面的固定模型，不是使用者輸入
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(f"UPDATE users SET {sets}, updated_at = now() WHERE user_id = %(id)s "
                    f"RETURNING {USER_PUBLIC_COLUMNS}", {**changes, "id": user_id})
        row = cur.fetchone()
        if row is None:
            raise _err(404, "user_not_found", "找不到這位使用者")
        if changes.get("is_active") is False or "role" in changes:
            # 停用或改角色後，LINE 綁定的「目前課程」可能已不適用，清掉讓學生重新選
            cur.execute("UPDATE line_accounts SET active_course_id = NULL WHERE user_id = %s", (user_id,))
    return {"user": row}


# ---------------------------------------------------------------- 系統公告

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


@router.post("/announcements", status_code=201)
def send_announcement(body: AnnouncementIn, user: Admin):
    with pool.connection() as conn, conn.cursor() as cur:
        n = notify.announce(cur, user["user_id"], body.title, body.content)
    return {"recipients": n}


@router.get("/announcements")
def list_announcements(user: Admin):
    """最近發過的公告（同一次發送合併成一筆）與已讀人數。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("""SELECT n.title, n.content, min(n.created_at) AS sent_at, count(*) AS recipients,
                              count(n.read_at) AS read_count, max(u.name) AS sent_by
                       FROM notifications n LEFT JOIN users u ON u.user_id = n.created_by
                       WHERE n.type = 'announcement'
                       GROUP BY n.title, n.content, n.created_by, date_trunc('second', n.created_at)
                       ORDER BY sent_at DESC LIMIT 10""")
        return {"announcements": cur.fetchall()}
