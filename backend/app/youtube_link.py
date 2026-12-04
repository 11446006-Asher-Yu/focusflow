"""教師加入影片時附上的 YouTube 連結（手冊 FR-08）。

手冊由伺服器用 yt-dlp 下載 YouTube 影片再辨識；2026-12-04 在正式主機（Google Cloud）實測，
YouTube 要求「登入以確認不是機器人」而拒絕下載。繞過這個檢查需要用 Google 帳號的 cookie，
不採用。改成：教師上傳原始影片檔供語音辨識，另附 YouTube 連結供播放（不再自動上傳 YouTube）。

這裡只做兩件事：從網址取出影片編號，以及用 YouTube 公開的 oEmbed 端點確認影片存在、允許嵌入並取得標題
（oEmbed 不需要金鑰，也不下載影片內容）。
"""
import re
from urllib.parse import parse_qs, urlparse

import httpx

OEMBED = "https://www.youtube.com/oembed"
ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com",
                 "www.youtube-nocookie.com"}


class LinkError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def parse_video_id(url: str) -> str:
    """支援 watch?v=、youtu.be/、/shorts/、/embed/、/live/，或直接貼 11 碼影片編號。"""
    text = (url or "").strip()
    if ID_RE.match(text):
        return text
    if "://" not in text:
        text = "https://" + text
    try:
        u = urlparse(text)
    except ValueError:
        u = None
    vid = None
    if u and u.hostname:
        host = u.hostname.lower()
        parts = [p for p in u.path.split("/") if p]
        if host in ("youtu.be", "www.youtu.be") and parts:
            vid = parts[0]
        elif host in YOUTUBE_HOSTS:
            if parts[:1] == ["watch"]:
                vid = (parse_qs(u.query).get("v") or [None])[0]
            elif len(parts) >= 2 and parts[0] in ("shorts", "embed", "live", "v"):
                vid = parts[1]
    if not vid or not ID_RE.match(vid):
        raise LinkError(400, "youtube_url_invalid", "看不出這是哪一支 YouTube 影片，請貼影片頁的網址")
    return vid


def lookup(video_id: str, client: httpx.Client | None = None) -> dict:
    """確認影片存在且允許嵌入，回傳 {"title"}。私人影片、已刪除或禁止嵌入的影片都會被拒絕。"""
    own = client is None
    client = client or httpx.Client(timeout=10)
    try:
        r = client.get(OEMBED, params={"format": "json", "url": f"https://www.youtube.com/watch?v={video_id}"})
    except httpx.HTTPError:
        raise LinkError(502, "youtube_unreachable", "暫時無法連到 YouTube 確認這支影片，請稍後再試")
    finally:
        if own:
            client.close()
    if r.status_code in (401, 403):
        raise LinkError(400, "youtube_not_embeddable", "這支 YouTube 影片是私人影片或不允許嵌入，網站無法播放")
    if r.status_code in (400, 404):
        raise LinkError(400, "youtube_not_found", "找不到這支 YouTube 影片，請確認網址")
    if r.status_code != 200:
        raise LinkError(502, "youtube_unreachable", "暫時無法連到 YouTube 確認這支影片，請稍後再試")
    try:
        title = str(r.json().get("title") or "").strip()
    except ValueError:
        title = ""
    return {"title": title}
