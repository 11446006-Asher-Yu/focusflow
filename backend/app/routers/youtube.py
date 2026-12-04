"""YouTube 自動上傳的網站端（手冊 FR-08、圖 7-4-9）。

  管理員：連線／中斷系統的 YouTube 頻道（同意一次 Google 授權，refresh token 只存在伺服器）
  教師：查看每支影片的上傳狀態，手動上傳或重試；不符條件時依序回
        409 youtube_upload_already_completed／youtube_upload_retry_not_allowed／
            youtube_upload_retry_unsafe／youtube_upload_retry_limit_reached（手冊圖 7-4-9）
"""
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from psycopg.rows import dict_row

from .. import secretbox, youtube
from ..config import settings
from ..db import pool
from ..deps import require_roles
from ..security import create_oauth_state, decode_oauth_state
from .videos import get_video_for_manage

router = APIRouter(tags=["youtube"])

Admin = Annotated[dict, Depends(require_roles("admin"))]
Manager = Annotated[dict, Depends(require_roles("teacher", "admin"))]


def _err(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message})


# ---------------------------------------------------------------- 管理員：頻道連線

@router.get("/api/admin/youtube")
def youtube_status(user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        creds = youtube.load_credentials(cur)
        cur.execute("SELECT status, count(*) AS n FROM youtube_uploads GROUP BY status")
        counts = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("SELECT status, count(*) AS n FROM youtube_deletions GROUP BY status")
        deletion_counts = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("""SELECT youtube_video_id, video_title, error_code, last_error, attempt_count, requested_at
                       FROM youtube_deletions WHERE status = 'failed' ORDER BY requested_at DESC LIMIT 20""")
        failed_deletions = cur.fetchall()
    return {
        "enabled": settings.youtube_upload_enabled,
        "configured": youtube.configured(),
        "redirect_uri": youtube.redirect_uri(),
        "privacy_status": settings.youtube_privacy_status,
        "connected": ({"channel_id": creds["channel_id"], "channel_title": creds["channel_title"],
                       "connected_at": creds["connected_at"], "token_encrypted": creds["token_encrypted"]}
                      if creds else None),
        "counts": counts,
        "can_delete": youtube.can_delete(creds),
        "deletion_counts": deletion_counts,
        "failed_deletions": failed_deletions,
    }


@router.post("/api/admin/youtube/connect")
def youtube_connect(user: Admin):
    if not youtube.configured():
        raise _err(409, "youtube_not_configured", "主機尚未設定 YOUTUBE_CLIENT_ID 與 YOUTUBE_CLIENT_SECRET")
    return {"url": youtube.authorization_url(create_oauth_state(user["user_id"]))}


def _back(result: str) -> RedirectResponse:
    return RedirectResponse(f"/admin/youtube?result={result}", status_code=303)


@router.get(youtube.CALLBACK_PATH)
def youtube_callback(state: str = "", code: str = "", error: str = ""):
    """Google 授權完成後瀏覽器導回這裡。沒有登入憑證，改用 state（10 分鐘、簽章）確認是哪位管理員發起。"""
    uid = decode_oauth_state(state)
    if uid is None:
        return _back("invalid_state")
    if error or not code:
        return _back("denied")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT role, is_active FROM users WHERE user_id = %s", (uid,))
        admin = cur.fetchone()
    if admin is None or admin["role"] != "admin" or not admin["is_active"]:
        return _back("invalid_state")

    with httpx.Client(timeout=30) as client:
        try:
            tokens = youtube.exchange_code(code, client)
        except youtube.YouTubeError:
            return _back("failed")
        channel = youtube.my_channel(tokens["access_token"], client)
    if channel is None:
        return _back("no_channel")         # 這個 Google 帳號沒有 YouTube 頻道
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute(
            """INSERT INTO youtube_credentials (credential_id, channel_id, channel_title, refresh_token, connected_by,
                                                scopes)
               VALUES (1, %s, %s, %s, %s, %s)
               ON CONFLICT (credential_id) DO UPDATE SET channel_id = EXCLUDED.channel_id,
                 channel_title = EXCLUDED.channel_title, refresh_token = EXCLUDED.refresh_token,
                 connected_by = EXCLUDED.connected_by, connected_at = now(), scopes = EXCLUDED.scopes""",
            (channel["id"], channel["title"], secretbox.seal(tokens["refresh_token"]), uid, tokens.get("scope")),
        )
        youtube.requeue_failed_deletions(cur)      # 重新連線後，之前失敗的刪除自動再試
    return _back("connected")


@router.post("/api/admin/youtube/deletions/retry")
def retry_deletions(user: Admin):
    """把刪除失敗的 YouTube 影片放回佇列（例如 YouTube 暫時故障）。"""
    with pool.connection() as conn, conn.cursor() as cur:
        return {"requeued": youtube.requeue_failed_deletions(cur)}


@router.delete("/api/admin/youtube")
def youtube_disconnect(user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        creds = youtube.load_credentials(cur)
        if creds is None:
            raise _err(404, "youtube_not_connected", "目前沒有連線 YouTube")
        cur.execute("DELETE FROM youtube_credentials")
    with httpx.Client(timeout=15) as client:
        youtube.revoke(creds["refresh_token"], client)      # 盡力撤銷；失敗也已從資料庫刪除
    return {"ok": True}


# ---------------------------------------------------------------- 教師：上傳／重試

@router.get("/api/youtube/ready")
def youtube_ready(user: Manager):
    """課程頁用來決定要不要顯示 YouTube 上傳狀態與按鈕。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"ready": youtube.ready(cur)}


@router.post("/api/videos/{video_id}/youtube")
def request_upload(video_id: int, user: Manager):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_manage(cur, video_id, user)
        if not youtube.ready(cur):
            raise _err(409, "youtube_not_ready", "YouTube 自動上傳尚未啟用或尚未連線，請聯絡管理員")
        if video["source_type"] != "upload" or video["status"] != "completed":
            raise _err(409, "youtube_upload_retry_not_allowed", "影片處理完成後才能上傳 YouTube")
        cur.execute("SELECT status, retryable, attempt_count FROM youtube_uploads WHERE video_id = %s FOR UPDATE",
                    (video_id,))
        job = cur.fetchone()
        if video["youtube_video_id"] or (job and job["status"] == "uploaded"):
            raise _err(409, "youtube_upload_already_completed", "這支影片已經上傳到 YouTube")
        if job and job["status"] in ("pending", "uploading"):
            raise _err(409, "youtube_upload_retry_not_allowed", "這支影片正在等待或上傳中")
        if job and not job["retryable"]:
            raise _err(409, "youtube_upload_retry_unsafe",
                       "上一次上傳可能已送出影片，請管理員先到 YouTube Studio 確認，避免重複上傳")
        if job and job["attempt_count"] >= settings.youtube_max_attempts:
            raise _err(409, "youtube_upload_retry_limit_reached",
                       f"已經嘗試 {settings.youtube_max_attempts} 次，請聯絡管理員")
        cur.execute(
            """INSERT INTO youtube_uploads (video_id, status) VALUES (%s, 'pending')
               ON CONFLICT (video_id) DO UPDATE SET status = 'pending', error_code = NULL, last_error = NULL""",
            (video_id,),
        )
        cur.execute(f"NOTIFY {youtube.NOTIFY_CHANNEL}")
    return {"ok": True}
