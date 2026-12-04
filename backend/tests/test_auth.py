"""UC-01 註冊與登入：對照手冊 FR-01、FR-02、FR-04 與例外流程 E1–E5。"""


def register(client, **kw):
    body = {"name": "小明", "email": "ming@example.com", "password": "password123"} | kw
    return client.post("/api/auth/register", json=body)


def login(client, email="ming@example.com", password="password123", role="student"):
    return client.post("/api/auth/login", json={"email": email, "password": password, "role": role})


# ---------- FR-01 學生自助註冊

def test_register_student_gets_token_and_no_hash(client, sql):
    r = register(client, email="  Ming@Example.COM ")
    assert r.status_code == 201
    data = r.json()
    assert data["access_token"]
    assert data["user"]["email"] == "ming@example.com"
    assert data["user"]["role"] == "student"
    assert "password_hash" not in data["user"]
    assert sql("SELECT event FROM usage_logs") == [("login",)]


def test_register_rejects_non_student_role(client):
    r = register(client, role="teacher")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "role_not_allowed"


def test_register_rejects_duplicate_email_case_insensitive(client):
    assert register(client).status_code == 201
    r = register(client, email="MING@example.com")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "email_taken"


def test_register_validation(client):
    assert register(client, password="1234567").status_code == 422      # 少於 8 字元
    assert register(client, password="密" * 90).status_code == 422       # 超過 256 bytes
    assert register(client, email="not-an-email").status_code == 422
    assert register(client, name="   ").status_code == 422


# ---------- FR-02 登入與鎖定

def test_login_success_and_me(client, make_user):
    make_user("ming@example.com")
    r = login(client, email="MING@example.com")
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200 and me.json()["user"]["email"] == "ming@example.com"
    assert "password_hash" not in me.json()["user"]


def test_wrong_password_shows_remaining_then_locks(client, make_user):
    make_user("ming@example.com")
    for remaining in (4, 3, 2, 1):
        r = login(client, password="wrong-password")
        assert r.status_code == 401
        assert r.json()["detail"]["remaining"] == remaining
    r = login(client, password="wrong-password")
    assert r.status_code == 423 and r.json()["detail"]["code"] == "locked"
    # E2：鎖定期間即使密碼正確也拒絕，且不比對密碼
    r = login(client)
    assert r.status_code == 423


def test_unknown_email_is_counted_and_looks_the_same(client):
    r = login(client, email="nobody@example.com")
    assert r.status_code == 401
    assert r.json()["detail"] == {"code": "invalid_credentials",
                                  "message": "Email 或密碼錯誤，還可以再試 4 次", "remaining": 4}


def test_success_clears_failures(client, make_user, sql):
    make_user("ming@example.com")
    login(client, password="wrong-password")
    login(client, password="wrong-password")
    assert login(client).status_code == 200
    assert sql("SELECT count(*) FROM login_attempts") == [(0,)]
    assert login(client, password="wrong-password").json()["detail"]["remaining"] == 4


def test_failure_window_expires(client, make_user, sql):
    make_user("ming@example.com")
    for _ in range(4):
        login(client, password="wrong-password")
    sql("UPDATE login_attempts SET window_start = now() - interval '16 minutes'")
    r = login(client, password="wrong-password")
    assert r.status_code == 401 and r.json()["detail"]["remaining"] == 4


def test_lock_expires(client, make_user, sql):
    make_user("ming@example.com")
    for _ in range(5):
        login(client, password="wrong-password")
    sql("UPDATE login_attempts SET locked_until = now() - interval '1 second'")
    assert login(client).status_code == 200


def test_lock_expiry_restarts_count(client, make_user, sql):
    make_user("ming@example.com")
    for _ in range(5):
        login(client, password="wrong-password")
    sql("UPDATE login_attempts SET locked_until = now() - interval '1 second'")
    r = login(client, password="wrong-password")
    assert r.status_code == 401 and r.json()["detail"]["remaining"] == 4


# ---------- E4、E5：密碼正確後才判斷，不計入鎖定

def test_inactive_account(client, make_user, sql):
    make_user("ming@example.com", active=False)
    r = login(client)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "inactive"
    assert sql("SELECT count(*) FROM login_attempts") == [(0,)]


def test_role_mismatch_and_admin_entry(client, make_user, sql):
    make_user("t@example.com", role="teacher")
    r = login(client, email="t@example.com", role="student")
    assert r.status_code == 403 and r.json()["detail"]["code"] == "role_mismatch"
    r = login(client, email="t@example.com", role="admin")
    assert r.status_code == 403 and r.json()["detail"]["message"] == "此入口僅供管理員使用"
    assert login(client, email="t@example.com", role="teacher").status_code == 200
    assert sql("SELECT count(*) FROM usage_logs") == [(1,)]


def test_admin_login(client, make_user):
    make_user("admin@example.com", role="admin")
    r = login(client, email="admin@example.com", role="admin")
    assert r.status_code == 200 and r.json()["user"]["role"] == "admin"


# ---------- 登入憑證

def test_me_requires_valid_token(client, make_user, sql):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"}).status_code == 401
    make_user("ming@example.com")
    token = login(client).json()["access_token"]
    sql("UPDATE users SET is_active = false")
    r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403


# ---------- 展示模式（未拍板 candidate）：新註冊學生自動加入展示課程

def test_register_auto_enrolls_demo_course(client, sql, make_user, monkeypatch):
    from app.config import settings
    teacher = make_user("t@example.com", role="teacher")
    sql("INSERT INTO courses (teacher_id, title, status) VALUES (%s, '展示課', 'published')", (teacher,))
    cid = sql("SELECT course_id FROM courses")[0][0]
    monkeypatch.setattr(settings, "demo_course_id", cid)
    assert register(client).status_code == 201
    assert sql("SELECT course_id, status, assigned_by FROM enrollments") == [(cid, "active", teacher)]


def test_register_skips_unpublished_demo_course(client, sql, make_user, monkeypatch):
    from app.config import settings
    teacher = make_user("t@example.com", role="teacher")
    sql("INSERT INTO courses (teacher_id, title) VALUES (%s, '草稿課')", (teacher,))
    monkeypatch.setattr(settings, "demo_course_id", sql("SELECT course_id FROM courses")[0][0])
    assert register(client).status_code == 201
    assert sql("SELECT count(*) FROM enrollments") == [(0,)]
    monkeypatch.setattr(settings, "demo_course_id", 999999)       # 不存在的課程也只是略過
    assert register(client, email="b@example.com").status_code == 201
