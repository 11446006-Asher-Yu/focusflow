"""忘記密碼（手冊 FR-03、UC-06 替代流程 A1～A3、例外 E1／E2、圖 6-1-14、表 6-1-16）。

  1. 輸入 Email 申請：未設定寄信服務 → 503（E1）。
     帳號存在且啟用、距上次申請滿 60 秒時，保存驗證碼雜湊（10 分鐘有效）並寄出 6 位數驗證碼；
     寄信失敗 → 502（E1），並刪除剛建立的驗證碼讓使用者可以立即重試。
     其他情況（Email 不存在、帳號停用、60 秒內重複申請）都回覆相同訊息，避免被用來探測帳號。
  2. 輸入驗證碼與新密碼：錯誤、過期或錯誤已達 5 次 → 400（E2）。
     通過後更新密碼、作廢驗證碼、解除登入鎖定；password_changed_at 更新，所有舊的登入憑證失效。
"""
import hashlib
import hmac
import secrets

from fastapi import APIRouter, HTTPException, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from .. import mailer
from ..config import settings
from ..db import pool
from ..security import PASSWORD_MAX_BYTES, hash_password
from .auth import normalize_email

router = APIRouter(prefix="/api/auth/password-reset", tags=["auth"])

CODE_MINUTES = 10
RESEND_SECONDS = 60
MAX_ATTEMPTS = 5
SENT_MESSAGE = "如果這個 Email 有註冊，驗證碼已寄出，10 分鐘內有效。沒收到請檢查垃圾郵件，或 1 分鐘後再申請一次。"


def _err(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message})


def code_hash(user_id: int, code: str) -> str:
    """驗證碼只存雜湊。加上伺服器金鑰與 user_id，資料庫外洩也無法離線反推 6 位數驗證碼。"""
    return hmac.new(settings.jwt_secret.encode(), f"pwreset:{user_id}:{code}".encode(), hashlib.sha256).hexdigest()


def email_body(name: str, code: str) -> str:
    return (
        f"{name} 你好：\n\n"
        f"有人（希望是你）在 FocusFlow 申請重設密碼。你的驗證碼是：\n\n"
        f"    {code}\n\n"
        f"驗證碼 {CODE_MINUTES} 分鐘內有效，輸入錯誤 {MAX_ATTEMPTS} 次就會失效。\n"
        f"如果不是你本人申請，請忽略這封信，你的密碼不會改變。\n\n"
        f"FocusFlow\n{settings.public_base_url}\n"
        f"（這封信由系統自動寄出，請不要直接回覆）\n"
    )


# ---------------------------------------------------------------- 1. 申請驗證碼

class RequestIn(BaseModel):
    email: str = Field(min_length=1, max_length=255)


@router.post("/request")
def request_code(body: RequestIn):
    if not mailer.configured():
        raise _err(503, "password_reset_unavailable", "忘記密碼功能暫時無法使用，請聯絡管理員")
    email = normalize_email(body.email)
    code = f"{secrets.randbelow(1_000_000):06d}"

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT user_id, name FROM users WHERE email = %s AND is_active", (email,))
        user = cur.fetchone()
        created = None
        if user:
            # 60 秒內已申請過就不更新、不寄信（WHERE 不成立時 RETURNING 沒有資料）
            cur.execute(
                """INSERT INTO password_resets AS r (user_id, code_hash, expires_at)
                   VALUES (%(uid)s, %(h)s, now() + make_interval(mins => %(m)s))
                   ON CONFLICT (user_id) DO UPDATE
                     SET code_hash = EXCLUDED.code_hash, attempts = 0,
                         requested_at = now(), expires_at = EXCLUDED.expires_at
                     WHERE r.requested_at <= now() - make_interval(secs => %(s)s)
                   RETURNING requested_at""",
                {"uid": user["user_id"], "h": code_hash(user["user_id"], code), "m": CODE_MINUTES,
                 "s": RESEND_SECONDS},
            )
            created = cur.fetchone()

    if created:
        try:
            mailer.send(email, "FocusFlow 密碼重設驗證碼", email_body(user["name"], code))
        except mailer.MailError:
            with pool.connection() as conn:
                conn.execute("DELETE FROM password_resets WHERE user_id = %s AND requested_at = %s",
                             (user["user_id"], created["requested_at"]))
            raise _err(502, "password_reset_email_failed", "驗證信寄送失敗，請稍後再試") from None
    return {"message": SENT_MESSAGE}


# ---------------------------------------------------------------- 2. 以驗證碼設定新密碼

class ConfirmIn(BaseModel):
    email: str = Field(min_length=1, max_length=255)
    code: str = Field(min_length=1, max_length=20)
    new_password: str = Field(min_length=8)

    @field_validator("new_password")
    @classmethod
    def password_bytes(cls, v: str) -> str:
        if len(v.encode("utf-8")) > PASSWORD_MAX_BYTES:
            raise ValueError("密碼太長（最多 256 個位元組）")
        return v


INVALID = ("password_reset_code_invalid", "驗證碼錯誤或已失效（10 分鐘內有效、錯誤 5 次即失效），請確認或重新申請")


@router.post("/confirm", status_code=status.HTTP_200_OK)
def confirm(body: ConfirmIn):
    email = normalize_email(body.email)
    code = body.code.strip()
    new_hash = hash_password(body.new_password)          # scrypt 較慢，先在交易外算好
    ok = False

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        # 鎖住這筆驗證碼，同時送出的多次猜測會排隊，錯誤次數不會少算
        cur.execute(
            """SELECT r.user_id, r.code_hash, r.attempts, r.expires_at > now() AS alive
               FROM password_resets r JOIN users u ON u.user_id = r.user_id
               WHERE u.email = %s AND u.is_active
               FOR UPDATE OF r""",
            (email,),
        )
        r = cur.fetchone()
        if r and r["alive"] and r["attempts"] < MAX_ATTEMPTS:
            if code.isdigit() and len(code) == 6 and hmac.compare_digest(r["code_hash"], code_hash(r["user_id"], code)):
                cur.execute(
                    """UPDATE users SET password_hash = %s, password_changed_at = now(),
                                        must_change_password = FALSE, updated_at = now()
                       WHERE user_id = %s""",
                    (new_hash, r["user_id"]),
                )
                cur.execute("DELETE FROM password_resets WHERE user_id = %s", (r["user_id"],))
                cur.execute("DELETE FROM login_attempts WHERE email = %s", (email,))   # 解除登入鎖定
                ok = True
            else:
                # 錯誤次數要確實寫入，所以不在交易裡丟例外（丟例外會整筆回滾）
                cur.execute("UPDATE password_resets SET attempts = attempts + 1 WHERE user_id = %s", (r["user_id"],))

    if not ok:
        # 不論是 Email 不存在、沒有申請、過期、次數用完或驗證碼錯誤，都回同一句話（同手冊）
        raise _err(400, *INVALID)
    return {"message": "密碼已重設，請用新密碼登入。"}
