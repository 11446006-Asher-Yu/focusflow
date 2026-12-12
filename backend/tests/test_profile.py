"""個人資料與修改密碼（手冊 UC-06 E3、E4）。"""


def login(client, email, password, role="student"):
    return client.post("/api/auth/login", json={"email": email, "password": password, "role": role})


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def test_change_name_without_password(client, auth):
    h = auth("s@example.com")
    r = client.patch("/api/auth/me", json={"name": "  新名字 "}, headers=h)
    assert r.status_code == 200 and r.json()["user"]["name"] == "新名字"
    assert client.get("/api/auth/me", headers=h).json()["user"]["name"] == "新名字"


def test_teacher_and_student_can_save_their_own_character(client, auth):
    student = auth("student@example.com")
    teacher = auth("teacher@example.com", "teacher")
    path = "/api/auth/me/character"
    outfit = {"hair": "waves", "skin": "deep", "outfit": "pine", "accessory": "scarf"}
    teaching_outfit = {**outfit, "outfit": "plum", "accessory": "glasses"}

    assert client.get("/api/auth/me", headers=student).json()["user"]["character"] is None
    assert client.put(path, json=outfit).status_code == 401
    assert client.put(path, json=outfit, headers=student).json()["user"]["character"] == outfit
    assert client.put(path, json=teaching_outfit, headers=teacher).json()["user"]["character"] == teaching_outfit

    assert login(client, "student@example.com", "password123").json()["user"]["character"] == outfit
    assert login(client, "teacher@example.com", "password123", "teacher").json()["user"]["character"] == teaching_outfit
    assert client.patch("/api/auth/me", json={"name": "更新姓名"}, headers=student).json()["user"]["character"] == outfit

    assert client.put(path, json={**outfit, "hair": "unsupported"}, headers=student).status_code == 422
    assert client.put(path, json={**outfit, "user_id": 2}, headers=student).status_code == 422
    assert client.get("/api/auth/me", headers=student).json()["user"]["character"] == outfit

    animation = {"style": "academy", "hat": True, "glasses": False, "coat": "moss", "hair": "cocoa"}
    for headers, appearance in [(student, outfit), (teacher, teaching_outfit)]:
        new_look = {**appearance, "animation": animation}
        wardrobe = [{"name": "學院造型", "appearance": new_look}, None, None]
        updated = client.put(path, json={**new_look, "looks": wardrobe}, headers=headers)
        assert updated.status_code == 200
        persisted = client.get("/api/auth/me", headers=headers).json()["user"]["character"]
        assert persisted == {**new_look, "looks": wardrobe}

    assert client.put(path, json={**outfit, "animation": {"style": "unsupported"}}, headers=student).status_code == 422
    admin = auth("admin@example.com", "admin")
    assert client.put(path, json=outfit, headers=admin).status_code == 403


def test_change_email(client, auth, make_user):
    h = auth("s@example.com")
    make_user("taken@example.com")
    r = client.patch("/api/auth/me", json={"email": "new@example.com"}, headers=h)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "current_password_required"
    r = client.patch("/api/auth/me", json={"email": "new@example.com", "current_password": "wrong"}, headers=h)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "current_password_incorrect"
    r = client.patch("/api/auth/me", json={"email": "Taken@Example.com", "current_password": "password123"}, headers=h)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "email_taken"
    r = client.patch("/api/auth/me", json={"email": "New@Example.com", "current_password": "password123"}, headers=h)
    assert r.status_code == 200 and r.json()["user"]["email"] == "new@example.com"
    assert login(client, "new@example.com", "password123").status_code == 200
    # Email 沒變時不需要密碼
    assert client.patch("/api/auth/me", json={"email": "new@example.com", "name": "甲"}, headers=h).status_code == 200


def test_change_password_invalidates_old_tokens(client, auth):
    old = auth("s@example.com")
    other_device = bearer(login(client, "s@example.com", "password123").json()["access_token"])

    r = client.post("/api/auth/password", json={"current_password": "password123", "new_password": "newpassword9"},
                    headers=old)
    assert r.status_code == 200
    new = bearer(r.json()["access_token"])
    assert "password_hash" not in r.json()["user"]

    # 舊憑證（包含其他裝置）失效，新憑證可用
    for h in (old, other_device):
        r = client.get("/api/auth/me", headers=h)
        assert r.status_code == 401 and r.json()["detail"]["code"] == "password_changed"
    assert client.get("/api/auth/me", headers=new).status_code == 200
    assert login(client, "s@example.com", "password123").status_code == 401
    assert login(client, "s@example.com", "newpassword9").status_code == 200


def test_change_password_rules(client, auth):
    h = auth("s@example.com")
    cases = [
        ({"current_password": "password123", "new_password": "short"}, 422, None),
        ({"current_password": "password123", "new_password": "password123"}, 400, "password_same"),
        ({"current_password": "wrong-one", "new_password": "newpassword9"}, 400, "current_password_incorrect"),
    ]
    for body, code, err in cases:
        r = client.post("/api/auth/password", json=body, headers=h)
        assert r.status_code == code, body
        if err:
            assert r.json()["detail"]["code"] == err
    assert client.get("/api/auth/me", headers=h).status_code == 200     # 失敗時原憑證仍有效


def test_wrong_current_password_locks(client, auth):
    h = auth("s@example.com")
    for _ in range(4):
        r = client.post("/api/auth/password", json={"current_password": "x", "new_password": "newpassword9"}, headers=h)
        assert r.status_code == 400
    r = client.post("/api/auth/password", json={"current_password": "x", "new_password": "newpassword9"}, headers=h)
    assert r.status_code == 423
    # 鎖定期間連正確的目前密碼與登入都不接受
    r = client.post("/api/auth/password", json={"current_password": "password123", "new_password": "newpassword9"},
                    headers=h)
    assert r.status_code == 423
    assert login(client, "s@example.com", "password123").status_code == 423


def test_imported_account_must_change_password(client, auth):
    teacher = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "課"}, headers=teacher).json()["course"]["course_id"]
    client.post(f"/api/courses/{cid}/enrollments/import", headers=teacher,
                files={"file": ("r.csv", "姓名,Email,學號\n王小明,new@example.com,11400001\n".encode(), "text/csv")})

    r = login(client, "new@example.com", "11400001")
    assert r.json()["user"]["must_change_password"] is True
    h = bearer(r.json()["access_token"])
    # 改密碼前只能讀自己的資料與改密碼，其他 API 一律擋下
    assert client.get("/api/auth/me", headers=h).status_code == 200
    for method, path in (("get", "/api/courses"), ("get", "/api/notifications/unread-count"),
                         ("patch", "/api/auth/me"), ("post", "/api/line/bind-token")):
        r = client.request(method.upper(), path, headers=h, json={})
        assert r.status_code == 403 and r.json()["detail"]["code"] == "password_change_required", (path, r.text)
    r = client.post("/api/auth/password", json={"current_password": "11400001", "new_password": "mysecret99"}, headers=h)
    assert r.json()["user"]["must_change_password"] is False
    assert client.get("/api/auth/me", headers=bearer(r.json()["access_token"])).json()["user"]["must_change_password"] is False
    assert client.get("/api/courses", headers=bearer(r.json()["access_token"])).status_code == 200   # 改完即可使用
    # 自行註冊的帳號不會被提醒
    r = client.post("/api/auth/register", json={"name": "乙", "email": "self@example.com", "password": "password123"})
    assert r.json()["user"]["must_change_password"] is False
