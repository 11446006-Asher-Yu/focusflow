"""忘記密碼（手冊 FR-03、UC-06 替代流程 A1～A3、E1／E2、表 6-1-16）。寄信以 monkeypatch 模擬。"""
import re

import pytest

from app import mailer
from app.config import settings

REQ = "/api/auth/password-reset/request"
CONFIRM = "/api/auth/password-reset/confirm"


@pytest.fixture
def outbox(monkeypatch):
    """設定好寄信服務，攔下寄出的信。"""
    sent = []
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_from", "noreply@example.com")
    monkeypatch.setattr(mailer, "send", lambda to, subject, body: sent.append({"to": to, "subject": subject, "body": body}))
    return sent


def code_of(mail):
    return re.search(r"^\s+(\d{6})$", mail["body"], re.M).group(1)


def login(client, password, email="ming@example.com"):
    return client.post("/api/auth/login", json={"email": email, "password": password, "role": "student"})


def test_unavailable_without_smtp(client, make_user):
    make_user("ming@example.com")
    r = client.post(REQ, json={"email": "ming@example.com"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "password_reset_unavailable"


def test_full_flow(client, make_user, sql, outbox, auth):
    make_user("ming@example.com", name="小明")
    old_token = login(client, "password123").json()["access_token"]

    r = client.post(REQ, json={"email": "  MING@example.com "})
    assert r.status_code == 200
    assert len(outbox) == 1 and outbox[0]["to"] == "ming@example.com" and "小明" in outbox[0]["body"]
    code = code_of(outbox[0])
    stored = sql("SELECT code_hash FROM password_resets")[0][0]
    assert code not in stored                                       # 只存雜湊

    r = client.post(CONFIRM, json={"email": "ming@example.com", "code": code, "new_password": "newpass456"})
    assert r.status_code == 200
    assert login(client, "password123").status_code == 401
    assert login(client, "newpass456").status_code == 200
    assert sql("SELECT count(*) FROM password_resets") == [(0,)]      # 驗證碼作廢
    # 舊的登入憑證失效
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401
    # 同一組驗證碼不能再用
    r = client.post(CONFIRM, json={"email": "ming@example.com", "code": code, "new_password": "another789"})
    assert r.status_code == 400


def test_unknown_or_inactive_email_same_reply(client, make_user, outbox):
    make_user("off@example.com", active=False)
    a = client.post(REQ, json={"email": "nobody@example.com"})
    b = client.post(REQ, json={"email": "off@example.com"})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()
    assert outbox == []


def test_resend_cooldown(client, make_user, sql, outbox):
    make_user("ming@example.com")
    client.post(REQ, json={"email": "ming@example.com"})
    r = client.post(REQ, json={"email": "ming@example.com"})           # 60 秒內
    assert r.status_code == 200 and len(outbox) == 1                    # 回覆相同但不再寄
    sql("UPDATE password_resets SET requested_at = now() - interval '61 seconds'")
    client.post(REQ, json={"email": "ming@example.com"})
    assert len(outbox) == 2
    # 新的驗證碼生效、舊的失效
    assert client.post(CONFIRM, json={"email": "ming@example.com", "code": code_of(outbox[1]),
                                      "new_password": "newpass456"}).status_code == 200


def test_five_wrong_codes_invalidate(client, make_user, sql, outbox):
    make_user("ming@example.com")
    client.post(REQ, json={"email": "ming@example.com"})
    code = code_of(outbox[0])
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        r = client.post(CONFIRM, json={"email": "ming@example.com", "code": wrong, "new_password": "newpass456"})
        assert r.status_code == 400 and r.json()["detail"]["code"] == "password_reset_code_invalid"
    assert sql("SELECT attempts FROM password_resets") == [(5,)]
    r = client.post(CONFIRM, json={"email": "ming@example.com", "code": code, "new_password": "newpass456"})
    assert r.status_code == 400                                          # 正確的也不行了
    assert login(client, "password123").status_code == 200


def test_expired_code(client, make_user, sql, outbox):
    make_user("ming@example.com")
    client.post(REQ, json={"email": "ming@example.com"})
    sql("UPDATE password_resets SET requested_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute'")
    r = client.post(CONFIRM, json={"email": "ming@example.com", "code": code_of(outbox[0]), "new_password": "newpass456"})
    assert r.status_code == 400


def test_mail_failure_returns_502_and_allows_retry(client, make_user, sql, monkeypatch):
    make_user("ming@example.com")
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_from", "noreply@example.com")

    def boom(*a, **k):
        raise mailer.MailError("SMTPAuthenticationError")
    monkeypatch.setattr(mailer, "send", boom)
    r = client.post(REQ, json={"email": "ming@example.com"})
    assert r.status_code == 502 and r.json()["detail"]["code"] == "password_reset_email_failed"
    assert sql("SELECT count(*) FROM password_resets") == [(0,)]         # 可以立即重試，不受 60 秒限制


def test_reset_unlocks_login_and_validates_password(client, make_user, sql, outbox):
    make_user("ming@example.com")
    for _ in range(5):
        login(client, "wrong-password")
    assert login(client, "password123").status_code == 423              # 已鎖定
    client.post(REQ, json={"email": "ming@example.com"})
    code = code_of(outbox[0])
    assert client.post(CONFIRM, json={"email": "ming@example.com", "code": code, "new_password": "short"}).status_code == 422
    assert client.post(CONFIRM, json={"email": "ming@example.com", "code": code, "new_password": "newpass456"}).status_code == 200
    assert login(client, "newpass456").status_code == 200


def test_mailer_uses_starttls_and_login(monkeypatch):
    calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            calls.append(("connect", host, port))
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def starttls(self, context): calls.append(("starttls",))
        def login(self, user, password): calls.append(("login", user))
        def send_message(self, msg): calls.append(("send", msg["To"], msg["Subject"], msg["From"]))

    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    for k, v in {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_security": "starttls",
                 "smtp_user": "me@gmail.com", "smtp_password": "app-pass", "smtp_from": "me@gmail.com"}.items():
        monkeypatch.setattr(settings, k, v)
    mailer.send("ming@example.com", "主旨", "內容")
    assert calls[0] == ("connect", "smtp.gmail.com", 587)
    assert calls[1] == ("starttls",) and calls[2] == ("login", "me@gmail.com")
    assert calls[3][:3] == ("send", "ming@example.com", "主旨") and "me@gmail.com" in calls[3][3]
