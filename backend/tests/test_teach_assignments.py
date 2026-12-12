"""教 AI 學弟：老師出題（v0.16）。出題與通知、學生作答自動交給老師、完成狀況、遲交、提醒、關閉、刪除、權限。"""
from tests.test_teach import ai, course, say  # noqa: F401  共用 fixture


def create(client, c, headers=None, **body):
    payload = {"topic": "外鍵", "instructions": "用一個例子說明", **body}
    return client.post(f"/api/courses/{c['cid']}/teach/assignments", json=payload, headers=headers or c["t"])


def test_create_notifies_students_and_permissions(client, sql, course, ai):
    c = course
    assert create(client, c, headers=c["s"]).status_code == 403                   # 學生不能出題
    assert create(client, c, headers=c["t2"]).status_code == 404                  # 別的老師的課
    assert create(client, c, topic="").status_code == 422
    r = create(client, c, due_date="2026-12-20")
    assert r.status_code == 201 and r.json()["notified"] == 1
    a = r.json()["assignment"]
    assert a["topic"] == "外鍵" and a["due_at"].startswith("2026-12-20T15:59:59")   # 台灣時間 12/20 23:59:59
    n = sql("""SELECT n.type, n.title, n.content FROM notifications n JOIN users u ON u.user_id = n.recipient_id
               WHERE u.email = 's@example.com'""")
    assert n[0][0] == "teach_assignment" and n[0][1] == "老師出題：外鍵"
    assert "12/20 截止" in n[0][2] and "老師說明：用一個例子說明" in n[0][2]

    # 學生看得到題目；局外人看不到
    rows = client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["s"]).json()["assignments"]
    assert [(x["topic"], x["attempts"], x["best_score"]) for x in rows] == [("外鍵", 0, None)]
    assert client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["o"]).status_code == 404


def test_student_answer_is_auto_shared_and_counted(client, sql, course, ai):
    c = course
    aid = create(client, c).json()["assignment"]["assignment_id"]
    r = client.post(f"/api/courses/{c['cid']}/teach", json={"assignment_id": aid, "topic": "亂填"}, headers=c["s"])
    assert r.status_code == 201
    s = r.json()
    assert s["topic"] == "外鍵" and s["assignment_id"] == aid and s["shared_at"] is None   # 主題用題目的
    assert ai["junior"][-1]["topic"] == "外鍵"
    sid = s["session_id"]
    # 進行中：學生端顯示可以繼續，老師端還沒完成
    mine = client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["s"]).json()["assignments"][0]
    assert mine["active_session_id"] == sid and mine["attempts"] == 0
    assert client.get(f"/api/teach/{sid}", headers=c["t"]).status_code == 404            # 還沒交

    say(client, c, sid)
    done = client.post(f"/api/teach/{sid}/finish", headers=c["s"]).json()
    assert done["status"] == "finished" and done["shared_at"] is not None               # 結束自動交給老師
    assert client.post(f"/api/teach/{sid}/share", json={"shared": False}, headers=c["s"]).json()["detail"]["code"] \
        == "assignment_submitted"
    assert client.get(f"/api/teach/{sid}", headers=c["t"]).json()["student_name"] == "王小明"

    listing = client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["t"]).json()["assignments"][0]
    assert (listing["students"], listing["done"], listing["avg_best"]) == (1, 1, 75)
    detail = client.get(f"/api/teach/assignments/{aid}", headers=c["t"]).json()
    st = detail["students"][0]
    assert (st["name"], st["attempts"], st["best_score"], st["best_session_id"], st["late"]) == ("王小明", 1, 75, sid, False)
    assert {g["kind"] for g in detail["gaps"]} == {"missing", "wrong"}
    assert client.get(f"/api/teach/assignments/{aid}", headers=c["t2"]).status_code == 404
    assert client.get(f"/api/teach/assignments/{aid}", headers=c["s"]).status_code == 403

    # 學生自己選主題的練習不會自動交
    own = client.post(f"/api/courses/{c['cid']}/teach", json={"topic": "正規化"}, headers=c["s"]).json()
    say(client, c, own["session_id"])
    assert client.post(f"/api/teach/{own['session_id']}/finish", headers=c["s"]).json()["shared_at"] is None


def test_late_remind_close_and_delete(client, sql, course, ai):
    c = course
    aid = create(client, c, due_date="2026-01-01").json()["assignment"]["assignment_id"]
    # 提醒：還沒做的學生收到（每次都發）
    assert client.post(f"/api/teach/assignments/{aid}/remind", headers=c["t"]).json()["notified"] == 1
    assert client.post(f"/api/teach/assignments/{aid}/remind", headers=c["t"]).json()["notified"] == 1
    sid = client.post(f"/api/courses/{c['cid']}/teach", json={"assignment_id": aid}, headers=c["s"]).json()["session_id"]
    say(client, c, sid)
    client.post(f"/api/teach/{sid}/finish", headers=c["s"])
    st = client.get(f"/api/teach/assignments/{aid}", headers=c["t"]).json()["students"][0]
    assert st["late"] is True                                                    # 截止後才完成
    assert client.post(f"/api/teach/assignments/{aid}/remind", headers=c["t"]).json()["notified"] == 0   # 做完了不提醒

    # 修改與關閉：學生看不到、不能再開始
    r = client.patch(f"/api/teach/assignments/{aid}", json={"clear_due": True, "instructions": "新說明"}, headers=c["t"])
    assert r.json()["assignment"]["due_at"] is None and r.json()["assignment"]["instructions"] == "新說明"
    client.patch(f"/api/teach/assignments/{aid}", json={"closed": True}, headers=c["t"])
    assert client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["s"]).json()["assignments"] == []
    assert client.post(f"/api/courses/{c['cid']}/teach", json={"assignment_id": aid}, headers=c["s"]).json()["detail"]["code"] \
        == "assignment_closed"
    assert client.post(f"/api/teach/assignments/{aid}/remind", headers=c["t"]).status_code == 409
    client.patch(f"/api/teach/assignments/{aid}", json={"closed": False}, headers=c["t"])
    assert len(client.get(f"/api/courses/{c['cid']}/teach/assignments", headers=c["s"]).json()["assignments"]) == 1

    # 刪除題目：學生交來的練習保留，出題與提醒通知一併移除
    assert sql("SELECT count(*) FROM notifications WHERE type = 'teach_assignment'")[0][0] == 3
    assert client.delete(f"/api/teach/assignments/{aid}", headers=c["t"]).status_code == 200
    assert sql("SELECT count(*) FROM notifications WHERE type = 'teach_assignment'")[0][0] == 0
    assert sql("SELECT assignment_id, shared_at IS NOT NULL FROM teach_sessions WHERE session_id = %s", (sid,))[0] == (None, True)
    assert client.post(f"/api/courses/{c['cid']}/teach", json={"assignment_id": aid}, headers=c["s"]).status_code == 404
    assert client.post(f"/api/courses/{c['cid']}/teach", json={}, headers=c["s"]).json()["detail"]["code"] == "topic_required"


def test_draft_course_does_not_notify(client, sql, course, ai):
    c = course
    client.patch(f"/api/courses/{c['cid']}", json={"status": "draft"}, headers=c["t"])
    assert create(client, c).json()["notified"] == 0
