"""LINE Messaging API 的最小封裝：驗簽、回覆、推播、輸入中動畫。

金鑰只從設定讀取，不寫進紀錄；呼叫失敗只記錄狀態碼，不讓整批 webhook 失敗。
"""
import base64
import hashlib
import hmac
import logging

import httpx

from ..config import settings

log = logging.getLogger("focusflow.line")

API = "https://api.line.me/v2/bot"
MAX_TEXT = 5000                     # LINE 單則文字訊息上限


class LineNotConfigured(Exception):
    pass


def verify_signature(body: bytes, signature: str) -> bool:
    """X-Line-Signature = base64(HMAC-SHA256(channel secret, 原始 body))。"""
    if not settings.line_channel_secret:
        raise LineNotConfigured()
    digest = hmac.new(settings.line_channel_secret.encode(), body, hashlib.sha256).digest()
    return hmac.compare_digest(base64.b64encode(digest).decode(), signature)


def text(message: str) -> dict:
    if len(message) > MAX_TEXT:
        message = message[: MAX_TEXT - 1] + "…"
    return {"type": "text", "text": message}


def _post(path: str, payload: dict) -> bool:
    if not settings.line_channel_access_token:
        log.warning("LINE access token 未設定，略過 %s", path)
        return False
    try:
        r = httpx.post(f"{API}{path}", json=payload, timeout=10,
                       headers={"Authorization": f"Bearer {settings.line_channel_access_token}"})
    except httpx.HTTPError as e:
        log.warning("LINE %s 連線失敗：%s", path, type(e).__name__)
        return False
    if r.status_code >= 300:
        log.warning("LINE %s 回應 %s", path, r.status_code)
        return False
    return True


def reply(reply_token: str | None, line_user_id: str, messages: list[dict]) -> None:
    """先用回覆憑證（免費）；憑證逾時或已用過就改用推播（手冊表 6-1-14：reply token 逾時改用 push）。"""
    messages = messages[:5]
    if reply_token and _post("/message/reply", {"replyToken": reply_token, "messages": messages}):
        return
    _post("/message/push", {"to": line_user_id, "messages": messages})


def show_loading(line_user_id: str, seconds: int = 20) -> None:
    """AI 回答需要幾秒鐘，先顯示「輸入中」動畫。"""
    _post("/chat/loading/start", {"chatId": line_user_id, "loadingSeconds": seconds})
