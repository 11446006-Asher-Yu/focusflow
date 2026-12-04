"""寄信（手冊：SMTP 寄送忘記密碼驗證信）。

設定都從環境變數來（SMTP_HOST、SMTP_PORT、SMTP_USER、SMTP_PASSWORD、SMTP_FROM、SMTP_SECURITY），
帳號密碼不寫進程式碼。未設定 SMTP_HOST 或 SMTP_FROM 時 configured() 為 False，呼叫端應回覆「功能暫不可用」。
"""
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from .config import settings

TIMEOUT_SEC = 15


class MailError(Exception):
    """寄信失敗（連線、認證或收件伺服器拒收）。訊息不含帳號密碼。"""


def configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def send(to: str, subject: str, body: str) -> None:
    if not configured():
        raise MailError("smtp_not_configured")
    msg = EmailMessage()
    msg["From"] = formataddr((settings.smtp_from_name, settings.smtp_from)) if settings.smtp_from_name else settings.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=settings.smtp_from.split("@")[-1])
    msg.set_content(body)

    context = ssl.create_default_context()
    try:
        if settings.smtp_security == "ssl":
            server = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SEC, context=context)
        else:
            server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SEC)
        with server:
            if settings.smtp_security == "starttls":
                server.starttls(context=context)
            if settings.smtp_user:
                server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(msg)
    except (smtplib.SMTPException, OSError) as e:
        raise MailError(type(e).__name__) from None      # 不把伺服器回應（可能含帳號）往外傳
