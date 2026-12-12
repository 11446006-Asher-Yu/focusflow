"""LINE Bot 的網站端：webhook 入口，以及學生在網站取得綁定碼、查看與解除綁定（手冊 UC-05、表 9-1-23）。"""
import json
from datetime import timedelta
from typing import Annotated

import segno
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from psycopg.rows import dict_row
from pydantic import BaseModel

from ..config import settings
from ..db import pool
from ..deps import require_roles
from ..line import bot
from ..line.client import LineNotConfigured, verify_signature

router = APIRouter(prefix="/api/line", tags=["line"])

Student = Annotated[dict, Depends(require_roles("student"))]


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code, {"code": code, "message": message})


# ---------------------------------------------------------------- webhook

@router.post("/webhook")
async def webhook(request: Request, background: BackgroundTasks):
    """驗簽一定要用原始 body。先回 200 給 LINE，事件放到背景處理（AI 回答可能要好幾秒）。"""
    body = await request.body()
    signature = request.headers.get("x-line-signature")
    if not signature:
        raise _error(401, "line_signature_missing", "缺少 LINE 簽章")
    try:
        ok = verify_signature(body, signature)
    except LineNotConfigured:
        raise _error(500, "line_not_configured", "LINE Channel secret 尚未設定") from None
    if not ok:
        raise _error(401, "line_signature_invalid", "LINE 簽章不符")
    try:
        events = json.loads(body).get("events", [])
    except (ValueError, AttributeError):
        raise _error(400, "invalid_body", "格式錯誤") from None
    if events:
        background.add_task(bot.handle_events, events)
    return {"ok": True}


# ---------------------------------------------------------------- 綁定狀態

@router.get("/binding")
def get_binding(user: Student):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            # 只顯示學生現在還能提問的課（已發布、仍在修）；課程封存或退選時當作尚未選課，
            # 與 LINE 上「目前課程」的判斷一致，避免網站顯示一門學生已看不到的課
            """SELECT la.bound_at, c.course_id AS active_course_id, c.title AS active_course_title
               FROM line_accounts la
               LEFT JOIN courses c ON c.course_id = la.active_course_id AND c.status = 'published'
                    AND EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = c.course_id
                                AND e.student_id = la.user_id AND e.status = 'active')
               WHERE la.user_id = %s""",
            (user["user_id"],),
        )
        row = cur.fetchone()
    return {
        "bound": row is not None,
        "bound_at": row["bound_at"] if row else None,
        "active_course": ({"course_id": row["active_course_id"], "title": row["active_course_title"]}
                          if row and row["active_course_id"] else None),
        "bot_id": settings.line_bot_id or None,
        "add_friend_url": bot.add_friend_url(),
    }


@router.delete("/binding")
def unbind(user: Student):
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM line_accounts WHERE user_id = %s", (user["user_id"],))
        if cur.rowcount == 0:
            raise _error(404, "line_not_bound", "目前沒有綁定 LINE")
    return {"ok": True}


# ---------------------------------------------------------------- 綁定碼

class BindTokenIn(BaseModel):
    course_id: int | None = None


@router.post("/bind-token")
def create_bind_token(body: BindTokenIn, user: Student):
    """產生 10 分鐘內有效的一次性綁定碼；同一人重新產生時，舊的綁定碼作廢。"""
    code = bot.new_bind_code()
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = None
        if body.course_id is not None:
            course = bot.accessible_course(cur, user["user_id"], body.course_id)
            if course is None:
                raise _error(404, "course_not_found", "找不到這門課程")
        cur.execute("DELETE FROM line_bind_tokens WHERE user_id = %s OR expires_at < now()", (user["user_id"],))
        cur.execute(
            """INSERT INTO line_bind_tokens (token, user_id, course_id, expires_at)
               VALUES (%s, %s, %s, now() + %s) RETURNING expires_at""",
            (bot.hash_code(code), user["user_id"], body.course_id, timedelta(minutes=settings.line_bind_minutes)),
        )
        expires_at = cur.fetchone()["expires_at"]

    message = bot.bind_message(code)
    send_url = bot.send_message_url(message)
    qr = segno.make(send_url or message, error="m").svg_inline(scale=5, dark="#111827") if send_url else None
    return {
        "code": bot.format_code(code),
        "message": message,
        "expires_at": expires_at,
        "minutes": settings.line_bind_minutes,
        "course": {"course_id": course["course_id"], "title": course["title"]} if course else None,
        "send_url": send_url,
        "add_friend_url": bot.add_friend_url(),
        "qr_svg": qr,
    }
