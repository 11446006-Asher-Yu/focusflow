"""YouTube 自動上傳（手冊 FR-08、圖 6-1-6 步驟 7、圖 7-4-9）。

流程：影片處理完成 → 排入 youtube_uploads（pending）→ worker 的上傳執行緒以「不公開」上傳到系統頻道。
授權：管理員在網站上同意一次 Google 授權，refresh token 只存在伺服器資料庫；教師與學生都不需要 YouTube 帳密。

可否重試的判斷（避免在 YouTube 上產生重複影片）：
  - 換取存取權杖、建立上傳工作階段時失敗：影片內容還沒送出 → 可安全重試
  - 傳送影片內容時或之後失敗：YouTube 可能已經收到 → 不自動重試，需先到 YouTube Studio 確認
"""
import logging
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode

import httpx
from psycopg.rows import dict_row

from .config import resolve_path, settings

log = logging.getLogger("focusflow.youtube")

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
SCOPES = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"
CALLBACK_PATH = "/api/youtube/oauth/callback"
EDUCATION_CATEGORY = "27"
NOTIFY_CHANNEL = "youtube_upload"


class YouTubeError(Exception):
    def __init__(self, code: str, message: str, retryable: bool):
        super().__init__(message)
        self.code, self.message, self.retryable = code, message, retryable


@dataclass
class UploadResult:
    youtube_video_id: str
    privacy_status: str | None


def configured() -> bool:
    return bool(settings.youtube_client_id and settings.youtube_client_secret)


def redirect_uri() -> str:
    return settings.public_base_url.rstrip("/") + CALLBACK_PATH


# ---------------------------------------------------------------- 授權

def authorization_url(state: str) -> str:
    return AUTH_URL + "?" + urlencode({
        "client_id": settings.youtube_client_id,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": SCOPES,
        "access_type": "offline",          # 要 refresh token
        "prompt": "consent",               # 重新連線時也一定拿到新的 refresh token
        "include_granted_scopes": "true",
        "state": state,
    })


def exchange_code(code: str, client: httpx.Client) -> dict:
    try:
        r = client.post(TOKEN_URL, data={
            "code": code, "client_id": settings.youtube_client_id, "client_secret": settings.youtube_client_secret,
            "redirect_uri": redirect_uri(), "grant_type": "authorization_code",
        })
    except httpx.HTTPError:
        raise YouTubeError("youtube_unreachable", "無法連線到 Google", retryable=True) from None
    if r.status_code != 200 or "refresh_token" not in r.json():
        raise YouTubeError("youtube_auth_failed", "Google 授權失敗，請重新連線", retryable=True)
    return r.json()


def access_token(refresh_token: str, client: httpx.Client) -> str:
    try:
        r = client.post(TOKEN_URL, data={
            "refresh_token": refresh_token, "client_id": settings.youtube_client_id,
            "client_secret": settings.youtube_client_secret, "grant_type": "refresh_token",
        })
    except httpx.HTTPError:
        raise YouTubeError("youtube_unreachable", "無法連線到 Google", retryable=True) from None
    if r.status_code != 200:
        # 常見原因：授權被撤銷，或 OAuth 同意畫面仍是「測試中」（refresh token 7 天後失效）
        raise YouTubeError("youtube_auth_invalid", "YouTube 授權已失效，請管理員重新連線", retryable=True)
    return r.json()["access_token"]


def my_channel(token: str, client: httpx.Client) -> dict | None:
    try:
        r = client.get(CHANNELS_URL, params={"part": "snippet", "mine": "true"},
                       headers={"Authorization": f"Bearer {token}"})
    except httpx.HTTPError:
        return None
    if r.status_code != 200:
        return None
    items = r.json().get("items") or []
    return {"id": items[0]["id"], "title": items[0]["snippet"]["title"]} if items else None


def revoke(refresh_token: str, client: httpx.Client) -> None:
    try:
        client.post(REVOKE_URL, data={"token": refresh_token})
    except httpx.HTTPError:
        log.warning("revoke failed")


def load_credentials(cur) -> dict | None:
    cur.execute("SELECT refresh_token, channel_id, channel_title, connected_at "
                "FROM youtube_credentials WHERE credential_id = 1")
    row = cur.fetchone()
    if row is None or isinstance(row, dict):
        return row
    return dict(zip(("refresh_token", "channel_id", "channel_title", "connected_at"), row))


def ready(cur) -> bool:
    return settings.youtube_upload_enabled and configured() and load_credentials(cur) is not None


# ---------------------------------------------------------------- 上傳

def upload(path: Path, title: str, refresh_token: str, client: httpx.Client) -> UploadResult:
    """可續傳上傳（resumable）：先建立工作階段，再一次送出整個檔案。"""
    if not path.is_file():
        raise YouTubeError("youtube_file_missing", "找不到本機影片檔，無法上傳", retryable=False)
    token = access_token(refresh_token, client)
    size = path.stat().st_size
    metadata = {
        "snippet": {"title": title[:100], "description": "FocusFlow 課程影片", "categoryId": EDUCATION_CATEGORY},
        "status": {"privacyStatus": settings.youtube_privacy_status, "embeddable": True,
                   "selfDeclaredMadeForKids": False},
    }
    try:
        r = client.post(UPLOAD_URL, params={"uploadType": "resumable", "part": "snippet,status"}, json=metadata,
                        headers={"Authorization": f"Bearer {token}", "X-Upload-Content-Length": str(size),
                                 "X-Upload-Content-Type": "video/*"})
    except httpx.HTTPError:
        raise YouTubeError("youtube_unreachable", "無法連線到 YouTube", retryable=True) from None
    if r.status_code != 200 or not r.headers.get("location"):
        quota = r.status_code == 403 and "quota" in r.text.lower()
        raise YouTubeError("youtube_quota_exceeded" if quota else "youtube_rejected",
                           "今天的 YouTube 上傳額度已用完" if quota else f"YouTube 拒絕建立上傳（HTTP {r.status_code}）",
                           retryable=True)

    # 從這裡開始影片內容會送出：任何失敗都可能已在 YouTube 上建立影片，不自動重試
    try:
        with path.open("rb") as f:
            r = client.put(r.headers["location"], content=f,
                           headers={"Authorization": f"Bearer {token}", "Content-Length": str(size),
                                    "Content-Type": "video/*"},
                           timeout=httpx.Timeout(60, write=None))
    except httpx.HTTPError:
        raise YouTubeError("youtube_upload_interrupted", "上傳中斷，請先到 YouTube Studio 確認是否已有這支影片",
                           retryable=False) from None
    if r.status_code not in (200, 201):
        raise YouTubeError("youtube_upload_failed",
                           f"YouTube 上傳失敗（HTTP {r.status_code}），請先到 YouTube Studio 確認", retryable=False)
    body = r.json()
    return UploadResult(body["id"], (body.get("status") or {}).get("privacyStatus"))


# ---------------------------------------------------------------- 排程與執行（worker 呼叫）

def enqueue(cur, video_id: int) -> bool:
    """影片處理完成時呼叫：上傳已啟用、是本機影片、還沒有 YouTube 影片編號，才排入上傳。"""
    if not settings.youtube_upload_enabled:
        return False
    cur.execute(
        """INSERT INTO youtube_uploads (video_id, status)
           SELECT v.video_id, 'pending' FROM videos v
           WHERE v.video_id = %s AND v.source_type = 'upload' AND v.youtube_video_id IS NULL
           ON CONFLICT (video_id) DO NOTHING""",
        (video_id,),
    )
    if cur.rowcount > 0:
        cur.execute(f"NOTIFY {NOTIFY_CHANNEL}")
        return True
    return False


def claim(conn) -> dict | None:
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE youtube_uploads SET status = 'uploading', attempt_count = attempt_count + 1,
                                          last_attempt_at = now(), error_code = NULL, last_error = NULL
               WHERE video_id = (SELECT video_id FROM youtube_uploads WHERE status = 'pending'
                                 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
               RETURNING video_id, attempt_count"""
        )
        return cur.fetchone()


def run_one(conn, job: dict, client: httpx.Client) -> None:
    vid = job["video_id"]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT title, file_path FROM videos WHERE video_id = %s", (vid,))
        video = cur.fetchone()
        creds = load_credentials(cur)
    try:
        if creds is None or not configured():
            raise YouTubeError("youtube_not_connected", "尚未連線 YouTube 帳號", retryable=True)
        result = upload(resolve_path(video["file_path"]), video["title"], creds["refresh_token"], client)
    except YouTubeError as e:
        log.warning("video %s: youtube %s - %s", vid, e.code, e.message)
        conn.execute(
            """UPDATE youtube_uploads SET status = 'failed', retryable = %s, error_code = %s, last_error = %s
               WHERE video_id = %s""",
            (e.retryable, e.code, e.message, vid),
        )
        return
    except Exception:
        log.exception("video %s: youtube unexpected error", vid)
        conn.execute(
            """UPDATE youtube_uploads SET status = 'failed', retryable = FALSE, error_code = 'internal_error',
                      last_error = '上傳時發生未預期的錯誤，請先到 YouTube Studio 確認' WHERE video_id = %s""",
            (vid,),
        )
        return
    with conn.transaction():
        conn.execute("UPDATE videos SET youtube_video_id = %s, updated_at = now() WHERE video_id = %s",
                     (result.youtube_video_id, vid))
        conn.execute(
            """UPDATE youtube_uploads SET status = 'uploaded', uploaded_at = now(), privacy_status = %s,
                      retryable = FALSE WHERE video_id = %s""",
            (result.privacy_status, vid),
        )
    log.info("video %s: uploaded to youtube %s (%s)", vid, result.youtube_video_id, result.privacy_status)


def recover(conn) -> int:
    """開機時：停在 uploading 的上傳可能已在遠端完成，隔離為需人工確認（手冊圖 7-4-9）。"""
    return conn.execute(
        """UPDATE youtube_uploads SET status = 'failed', retryable = FALSE,
                  error_code = 'youtube_upload_interrupted',
                  last_error = '上傳過程被中斷，請先到 YouTube Studio 確認是否已有這支影片'
           WHERE status = 'uploading'"""
    ).rowcount
