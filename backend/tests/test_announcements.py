"""公告欄（028）：課程公告＋全站公告、可見範圍、權限、刪除。"""
import pytest


@pytest.fixture
def two_courses(client, auth, sql):
    """老師 t 有兩門已發布的課 A、B；學生 s 只修 A；學生 o 沒修課；另一位老師 t2。"""
    teacher = auth("t@example.com", "teacher")
    student = auth("s@example.com", "student")
    other = auth("o@example.com", "student")
    teacher2 = auth("t2@example.com", "teacher")
    admin = auth("a@example.com", "admin")
    cids = []
    for title in ("課A", "課B"):
        cid = client.post("/api/courses", json={"title": title}, headers=teacher).json()["course"]["course_id"]
        client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=teacher)
        cids.append(cid)
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    sql("INSERT INTO enrollments (course_id, student_id) VALUES (%s, %s)", (cids[0], sid))
    return {"a": cids[0], "b": cids[1], "teacher": teacher, "student": student, "other": other,
            "teacher2": teacher2, "admin": admin}


def post(client, cid, headers, title="期中考改到下週", content="地點不變"):
    return client.post(f"/api/courses/{cid}/announcements", json={"title": title, "content": content}, headers=headers)


def titles(r):
    return [a["title"] for a in r.json()["announcements"]]


def test_board_shows_course_and_site_announcements(client, sql, two_courses):
    c = two_courses
    assert post(client, c["a"], c["teacher"], "A 的公告").status_code == 201
    assert post(client, c["b"], c["teacher"], "B 的公告").status_code == 201
    client.post("/api/admin/announcements", json={"title": "全站維護", "content": "週六停機"}, headers=c["admin"])

    # 在課 A 的公告欄：A 的公告＋全站公告，新到舊
    r = client.get(f"/api/announcements?course_id={c['a']}", headers=c["student"])
    assert titles(r) == ["全站維護", "A 的公告"]
    a = r.json()["announcements"][1]
    assert a["course_title"] == "課A" and a["author_name"] and a["course_id"] == c["a"]
    # 公共校園（沒指定課）：學生只看到自己修的課＋全站
    assert titles(client.get("/api/announcements", headers=c["student"])) == ["全站維護", "A 的公告"]
    assert titles(client.get("/api/announcements", headers=c["other"])) == ["全站維護"]
    # 老師看到自己所有課的公告
    assert titles(client.get("/api/announcements", headers=c["teacher"])) == ["全站維護", "B 的公告", "A 的公告"]
    # 沒修的課、別人的課：不能看
    assert client.get(f"/api/announcements?course_id={c['b']}", headers=c["student"]).status_code == 404
    assert client.get(f"/api/announcements?course_id={c['a']}", headers=c["teacher2"]).status_code == 404
    # 課程公告不會變成個人通知
    assert sql("SELECT count(*) FROM notifications")[0][0] == 0


def test_draft_course_announcements_hidden_from_students(client, two_courses):
    c = two_courses
    post(client, c["a"], c["teacher"], "草稿期間的公告")
    client.patch(f"/api/courses/{c['a']}", json={"status": "draft"}, headers=c["teacher"])
    assert titles(client.get("/api/announcements", headers=c["student"])) == []
    assert client.get(f"/api/announcements?course_id={c['a']}", headers=c["student"]).status_code == 404


def test_post_permissions_and_validation(client, two_courses):
    c = two_courses
    assert post(client, c["a"], c["student"]).status_code == 403
    assert post(client, c["a"], c["teacher2"]).status_code == 404            # 不是自己的課
    assert post(client, c["a"], c["admin"]).status_code == 201               # 管理員可以代發
    assert post(client, c["a"], c["teacher"], title="  ").status_code == 422
    assert post(client, c["a"], c["teacher"], content="x" * 2001).status_code == 422
    r = client.get(f"/api/courses/{c['a']}/announcements", headers=c["teacher"])
    assert r.status_code == 200 and len(r.json()["announcements"]) == 1
    assert client.get(f"/api/courses/{c['a']}/announcements", headers=c["teacher2"]).status_code == 404


def test_delete_rules(client, two_courses):
    c = two_courses
    aid = post(client, c["a"], c["teacher"]).json()["announcement"]["announcement_id"]
    site = client.post("/api/admin/announcements", json={"title": "全站", "content": "x"},
                       headers=c["admin"]).json()["announcement"]["announcement_id"]
    assert client.delete(f"/api/announcements/{aid}", headers=c["student"]).status_code == 404
    assert client.delete(f"/api/announcements/{aid}", headers=c["teacher2"]).status_code == 404
    assert client.delete(f"/api/announcements/{site}", headers=c["teacher"]).status_code == 404   # 全站公告只有管理員能刪
    assert client.delete(f"/api/announcements/{aid}", headers=c["teacher"]).status_code == 200
    assert client.delete(f"/api/announcements/{aid}", headers=c["teacher"]).status_code == 404
    assert client.delete(f"/api/announcements/{site}", headers=c["admin"]).status_code == 200
    assert titles(client.get(f"/api/announcements?course_id={c['a']}", headers=c["student"])) == []


def test_board_pages_older_announcements(client, sql, two_courses):
    """公告欄分頁：limit 筆＋has_more，before 接著取更舊的；同一秒發的也不會漏或重複。"""
    c = two_courses
    for i in range(7):
        post(client, c["a"], c["teacher"], f"公告{i}")
    sql("UPDATE announcements SET created_at = now()")            # 全部同一時間：靠 announcement_id 排序
    first = client.get(f"/api/announcements?course_id={c['a']}&limit=3", headers=c["student"]).json()
    assert [a["title"] for a in first["announcements"]] == ["公告6", "公告5", "公告4"] and first["has_more"]
    rest, last = [], first["announcements"][-1]["announcement_id"]
    while True:
        r = client.get(f"/api/announcements?course_id={c['a']}&limit=3&before={last}", headers=c["student"]).json()
        rest += [a["title"] for a in r["announcements"]]
        if not r["has_more"]:
            break
        last = r["announcements"][-1]["announcement_id"]
    assert rest == ["公告3", "公告2", "公告1", "公告0"]
    # 老師管理頁、管理員全站公告也分頁
    m = client.get(f"/api/courses/{c['a']}/announcements?limit=5", headers=c["teacher"]).json()
    assert len(m["announcements"]) == 5 and m["has_more"]
    assert client.get("/api/admin/announcements", headers=c["admin"]).json() == {"announcements": [], "has_more": False}
