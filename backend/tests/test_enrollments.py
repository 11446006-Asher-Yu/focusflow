"""修課名單：權限、Email 加入、CSV 匯入（建帳號、略過原因、整份拒絕）、撤銷與重新加入。"""
import pytest

HEADER = "姓名,Email,學號\n"


@pytest.fixture
def course(client, auth):
    teacher = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "資料庫管理"}, headers=teacher).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=teacher)
    return {"cid": cid, "teacher": teacher}


def csv_upload(client, cid, headers, text, encoding="utf-8"):
    return client.post(f"/api/courses/{cid}/enrollments/import", headers=headers,
                       files={"file": ("roster.csv", text.encode(encoding), "text/csv")})


def roster(client, cid, headers):
    return client.get(f"/api/courses/{cid}/enrollments", headers=headers).json()


def test_permissions(client, auth, course):
    other = auth("t2@example.com", "teacher")
    student = auth("s@example.com", "student")
    admin = auth("a@example.com", "admin")
    cid = course["cid"]
    assert client.get(f"/api/courses/{cid}/enrollments", headers=other).status_code == 404
    assert client.get(f"/api/courses/{cid}/enrollments", headers=student).status_code == 403
    assert client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"},
                       headers=student).status_code == 403
    assert client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"},
                       headers=admin).status_code == 200


def test_add_by_email(client, auth, make_user, course):
    student = auth("s@example.com", "student")
    make_user("off@example.com", active=False)
    make_user("t3@example.com", role="teacher")
    cid, t = course["cid"], course["teacher"]

    # 學生加入前看不到課程
    assert client.get("/api/courses", headers=student).json()["courses"] == []

    r = client.post(f"/api/courses/{cid}/enrollments", json={"email": "  S@Example.com "}, headers=t)
    assert r.status_code == 200 and r.json()["result"] == "added"
    r = client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"}, headers=t)
    assert r.json()["result"] == "already"
    assert [c["course_id"] for c in client.get("/api/courses", headers=student).json()["courses"]] == [cid]

    for email in ("nobody@example.com", "off@example.com", "t3@example.com", "not-an-email"):
        r = client.post(f"/api/courses/{cid}/enrollments", json={"email": email}, headers=t)
        assert r.status_code == 404 and r.json()["detail"]["code"] == "student_not_found", email

    data = roster(client, cid, t)
    assert data["active_count"] == 1
    assert data["enrollments"][0]["email"] == "s@example.com"
    assert "password_hash" not in data["enrollments"][0]


def test_revoke_and_restore(client, auth, sql, course):
    student = auth("s@example.com", "student")
    cid, t = course["cid"], course["teacher"]
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"}, headers=t)
    sql("INSERT INTO line_accounts (user_id, line_user_id, active_course_id) VALUES (%s, 'U1', %s)", (sid, cid))

    assert client.delete(f"/api/courses/{cid}/enrollments/{sid}", headers=t).status_code == 200
    assert client.get("/api/courses", headers=student).json()["courses"] == []
    assert client.get(f"/api/courses/{cid}", headers=student).status_code == 404
    assert sql("SELECT active_course_id FROM line_accounts WHERE user_id = %s", (sid,))[0][0] is None
    row = sql("SELECT status, revoked_at IS NOT NULL, revoked_by FROM enrollments WHERE student_id = %s", (sid,))[0]
    assert row[0] == "revoked" and row[1] and row[2] is not None

    # 再撤銷一次：已不在名單
    r = client.delete(f"/api/courses/{cid}/enrollments/{sid}", headers=t)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "enrollment_not_found"
    assert roster(client, cid, t)["active_count"] == 0

    # 重新加入：沿用同一筆紀錄
    r = client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"}, headers=t)
    assert r.json()["result"] == "restored"
    assert sql("SELECT count(*), bool_and(status = 'active' AND revoked_at IS NULL) FROM enrollments")[0] == (1, True)


def test_import_csv(client, auth, make_user, sql, course):
    make_user("old@example.com", password="oldpassword1", name="舊帳號")
    make_user("teacher2@example.com", role="teacher")
    make_user("off@example.com", active=False)
    cid, t = course["cid"], course["teacher"]
    text = HEADER + "\n".join([
        "王小明,New1@Example.com,11400001",      # 2 新建
        "舊帳號,old@example.com,",                # 3 已有帳號，不需要學號
        ",blank@example.com,11400002",            # 4 姓名空白
        "陳大文,not-an-email,11400003",           # 5 Email 錯誤
        "王小明,new1@example.com,11400001",       # 6 檔案內重複
        "林短號,short@example.com,123",           # 7 沒帳號且學號太短
        "老師,teacher2@example.com,11400004",     # 8 教師帳號
        "停用,off@example.com,11400005",          # 9 停用
        "",                                       # 空行忽略
        "李新生,new2@example.com,11400006",       # 11 新建
    ]) + "\n"
    r = csv_upload(client, cid, t, text, encoding="utf-8-sig")   # Excel 的 BOM 也要能讀
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["total"] == 9          # 空行不算
    assert [c["email"] for c in d["created"]] == ["new1@example.com", "new2@example.com"]
    assert [a["email"] for a in d["added"]] == ["new1@example.com", "old@example.com", "new2@example.com"]
    assert [(s["line"], s["reason"]) for s in d["skipped"]] == [
        (4, "姓名空白"), (5, "Email 格式錯誤"), (6, "與前面的列重複"),
        (7, "沒有帳號，且學號不足 8 碼，無法當作初始密碼"),
        (8, "這個 Email 是教師或管理員帳號"), (9, "帳號已停用"),
    ]

    # 新帳號：學生角色、初始密碼為學號
    r = client.post("/api/auth/login", json={"email": "new1@example.com", "password": "11400001", "role": "student"})
    assert r.status_code == 200
    assert r.json()["user"]["name"] == "王小明"
    # 既有帳號：密碼與姓名不變
    assert client.post("/api/auth/login", json={"email": "old@example.com", "password": "oldpassword1",
                                                "role": "student"}).status_code == 200
    assert sql("SELECT role FROM users WHERE email = 'teacher2@example.com'")[0][0] == "teacher"
    assert roster(client, cid, t)["active_count"] == 3

    # 再匯入一次：全部是「已在名單」，不會重複建立
    d = csv_upload(client, cid, t, HEADER + "王小明,new1@example.com,11400001\n").json()
    assert d["created"] == [] and len(d["already"]) == 1
    assert sql("SELECT count(*) FROM users WHERE email = 'new1@example.com'")[0][0] == 1


@pytest.mark.parametrize("text,encoding,code", [
    ("name,email,id\na,b@example.com,11400001\n", "utf-8", "csv_header"),
    ("姓名,學號,Email\n", "utf-8", "csv_header"),
    (HEADER, "utf-8", "csv_empty"),
    (HEADER + "王小明,a@example.com,11400001\n", "big5", "csv_encoding"),
    (HEADER + "".join(f"學生{i},s{i}@example.com,1140{i:04d}\n" for i in range(201)), "utf-8", "csv_too_many"),
])
def test_import_rejects_whole_file(client, sql, course, text, encoding, code):
    r = csv_upload(client, course["cid"], course["teacher"], text, encoding)
    assert r.status_code == 400 and r.json()["detail"]["code"] == code
    assert sql("SELECT count(*) FROM users WHERE role = 'student'")[0][0] == 0
    assert sql("SELECT count(*) FROM enrollments")[0][0] == 0
