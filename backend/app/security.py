"""密碼雜湊與登入憑證（JWT）。密碼只存雜湊，不回傳、不寫進紀錄。

雜湊用 Python 標準函式庫的 scrypt（記憶體密集型的密碼雜湊），不需要額外安裝原生套件。
存放格式：scrypt$<n>$<r>$<p>$<salt base64>$<hash base64>
"""
import base64
import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone

import jwt

from .config import settings

ALGORITHM = "HS256"
PASSWORD_MAX_BYTES = 256          # 避免超長密碼拖慢雜湊

_N, _R, _P = 2**15, 8, 1          # 約使用 32 MiB 記憶體
_MAXMEM = 64 * 1024 * 1024
_DKLEN = 32


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=_N, r=_R, p=_P, maxmem=_MAXMEM, dklen=_DKLEN)
    return f"scrypt${_N}${_R}${_P}${_b64(salt)}${_b64(dk)}"


# Email 不存在時也跑一次雜湊，讓回應時間與「密碼錯誤」相近
_DUMMY_HASH = hash_password("focusflow-dummy-password")


def verify_password(password: str, password_hash: str | None) -> bool:
    stored = password_hash or _DUMMY_HASH
    try:
        scheme, n, r, p, salt, expected = stored.split("$")
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(
            password.encode("utf-8")[:PASSWORD_MAX_BYTES], salt=base64.b64decode(salt),
            n=int(n), r=int(r), p=int(p), maxmem=_MAXMEM, dklen=len(base64.b64decode(expected)),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(dk, base64.b64decode(expected)) and password_hash is not None


def create_token(user_id: int, role: str, pv: int = 0) -> str:
    """pv：簽發當下的密碼版本（password_changed_at 的毫秒數，沒改過為 0）。改密碼後版本不同，舊憑證即失效。"""
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "pv": pv,
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_token(token: str) -> tuple[int, int] | None:
    """回傳 (user_id, 密碼版本)；憑證無效或過期回傳 None。角色一律以資料庫為準，不信任 token 內的 role。"""
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM], options={"require": ["sub", "exp"]})
        return int(payload["sub"]), int(payload.get("pv", 0))
    except (jwt.PyJWTError, ValueError, KeyError):
        return None


# 影片播放網址的簽章：<video> 標籤無法帶 Authorization 標頭，所以發一個只能看「這支影片」的短期憑證。
# 刻意不含 sub，decode_token 會拒絕，不能拿來當登入憑證。
MEDIA_TOKEN_MINUTES = 120


def create_media_token(user_id: int, video_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {"typ": "media", "uid": user_id, "vid": video_id, "iat": now,
               "exp": now + timedelta(minutes=MEDIA_TOKEN_MINUTES)}
    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_media_token(token: str, video_id: int) -> bool:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM],
                             options={"require": ["typ", "vid", "exp"]})
        return payload["typ"] == "media" and payload["vid"] == video_id
    except (jwt.PyJWTError, KeyError):
        return False


# Google 授權流程的 state：防 CSRF，並記下是哪位管理員發起的（回呼是瀏覽器導回，沒有 Authorization 標頭）。
# 刻意不含 sub，不能拿來當登入憑證。
OAUTH_STATE_MINUTES = 10


def create_oauth_state(user_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {"typ": "oauth_youtube", "uid": user_id, "iat": now,
               "exp": now + timedelta(minutes=OAUTH_STATE_MINUTES)}
    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_oauth_state(state: str) -> int | None:
    try:
        payload = jwt.decode(state, settings.jwt_secret, algorithms=[ALGORITHM],
                             options={"require": ["typ", "uid", "exp"]})
        return int(payload["uid"]) if payload["typ"] == "oauth_youtube" else None
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
