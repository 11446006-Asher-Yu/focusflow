"""通知（FR-18）、觀看紀錄與儀表板統計（FR-19）、管理員後台（UC-09）。"""
import psycopg
import pytest

from app import notify
from app.config import settings


@pytest.fixture
def course(client, auth, sql):
    """一門已發布的課、兩支處理完成的影片、一位修課學生、一位沒修課的學生。"""
    teacher = auth("t@example.com", "teacher")
    student = auth("s@example.com", "student")
    other = auth("o@example.com", "student")
    cid = client.post("/api/courses", json={"title": "資料庫"}, headers=teacher).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=teacher)
    vids = []
    for i in (1, 2):
        vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec,
                                         status, completed_at)
                     SELECT user_id, %s, 'upload', '/tmp/x.mp4', %s, 60, 'completed', now()
                     FROM users WHERE email = 't@example.com' RETURNING video_id""",
                  (f"第{i}講", str(i) * 64))[0][0]
        sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, %s)", (cid, vid, i))
        vids.append(vid)
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    sql("INSERT INTO enrollments (course_id, student_id) VALUES (%s, %s)", (cid, sid))
    return {"cid": cid, "vids": vids, "teacher": teacher, "student": student, "other": other, "sid": sid}


# ---------------------------------------------------------------- 通知

def test_video_completed_notifies_uploader_once(course, client, sql):
    vid = course["vids"][0]
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert notify.video_completed(cur, vid) is True
        assert notify.video_completed(cur, vid) is False          # 同一次完成不重複通知
    r = client.get("/api/notifications", headers=course["teacher"]).json()
    assert r["unread_count"] == 1
    n = r["notifications"][0]
    assert n["type"] == "video_completed" and n["video_id"] == vid and n["course_id"] == course["cid"]
    assert "第1講" in n["title"]
    # 重新處理完成（完成時間不同）會再通知
    sql("UPDATE videos SET completed_at = now() + interval '1 minute' WHERE video_id = %s", (vid,))
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert notify.video_completed(cur, vid) is True


def test_video_completed_notifies_enrolled_students(course, client, sql, auth):
    """手冊 FR-10：通知已發布課程的有效修課學生；沒修課、被移出、草稿課程的學生不通知；同一支影片只通知一次。"""
    vid = course["vids"][0]
    revoked = auth("r@example.com", "student")
    rid = sql("SELECT user_id FROM users WHERE email = 'r@example.com'")[0][0]
    sql("""INSERT INTO enrollments (course_id, student_id, status, revoked_at)
           VALUES (%s, %s, 'revoked', now())""", (course["cid"], rid))
    # 同一支影片也掛在學生有修的另一門課：只收到一則
    cid2 = client.post("/api/courses", json={"title": "進階資料庫"}, headers=course["teacher"]).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid2}", json={"status": "published"}, headers=course["teacher"])
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid2, vid))
    sql("INSERT INTO enrollments (course_id, student_id) VALUES (%s, %s)", (cid2, course["sid"]))

    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert notify.video_completed(cur, vid) is True
    r = client.get("/api/notifications", headers=course["student"]).json()
    assert r["unread_count"] == 1
    n = r["notifications"][0]
    assert n["type"] == "video_completed" and n["video_id"] == vid and n["course_id"] == course["cid"]
    assert n["title"] == "新影片：第1講" and "「資料庫」新增了影片「第1講」" in n["content"]
    for who in (course["other"], revoked):
        assert client.get("/api/notifications", headers=who).json()["unread_count"] == 0

    # 重新辨識後再次完成：教師會再收到，學生不再打擾
    sql("UPDATE videos SET completed_at = now() + interval '1 minute' WHERE video_id = %s", (vid,))
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert notify.video_completed(cur, vid) is True
    assert client.get("/api/notifications", headers=course["student"]).json()["unread_count"] == 1
    assert client.get("/api/notifications", headers=course["teacher"]).json()["unread_count"] == 2


def test_draft_course_students_not_notified(course, client, sql):
    client.patch(f"/api/courses/{course['cid']}", json={"status": "draft"}, headers=course["teacher"])
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        notify.video_completed(cur, course["vids"][0])
    assert client.get("/api/notifications", headers=course["student"]).json()["unread_count"] == 0
    assert client.get("/api/notifications", headers=course["teacher"]).json()["unread_count"] == 1


def test_video_completed_email(course, monkeypatch):
    from app import mailer
    sent = []
    monkeypatch.setattr(settings, "video_done_emails", "a@example.test, b@example.test")
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.test")
    monkeypatch.setattr(settings, "smtp_from", "noreply@example.test")
    monkeypatch.setattr(settings, "public_base_url", "https://ff.example.test/")
    monkeypatch.setattr(mailer, "send", lambda to, subject, body: sent.append((to, subject, body)))
    vid = course["vids"][0]
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        assert notify.video_completed_email(conn, vid) == 2
    assert [s[0] for s in sent] == ["a@example.test", "b@example.test"]
    to, subject, body = sent[0]
    assert "第1講" in subject
    assert "課程：資料庫" in body and "影片長度：1:00" in body
    assert f"https://ff.example.test/teacher/courses/{course['cid']}" in body


def test_video_completed_email_skips_and_survives_failure(course, monkeypatch):
    from app import mailer
    vid = course["vids"][0]
    calls = []
    monkeypatch.setattr(mailer, "send", lambda *a: calls.append(a))
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        # 沒設定收件人：不寄
        assert notify.video_completed_email(conn, vid) == 0
        # 有收件人但沒設定 SMTP：不寄
        monkeypatch.setattr(settings, "video_done_emails", "a@example.test")
        assert notify.video_completed_email(conn, vid) == 0
        assert calls == []
        # 寄信失敗：回傳 0、不拋錯
        monkeypatch.setattr(settings, "smtp_host", "smtp.example.test")
        monkeypatch.setattr(settings, "smtp_from", "noreply@example.test")

        def boom(*a):
            raise mailer.MailError("SMTPAuthenticationError")
        monkeypatch.setattr(mailer, "send", boom)
        assert notify.video_completed_email(conn, vid) == 0


def test_video_failed_email_sent_by_worker(course, monkeypatch, sql):
    """worker 把影片標成失敗後寄信；狀態沒有真的改成 failed（例如已不在 processing）就不寄。"""
    from app import mailer, worker
    sent = []
    monkeypatch.setattr(settings, "video_done_emails", "a@example.test")
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.test")
    monkeypatch.setattr(settings, "smtp_from", "noreply@example.test")
    monkeypatch.setattr(settings, "public_base_url", "https://ff.example.test")
    monkeypatch.setattr(mailer, "send", lambda to, subject, body: sent.append((to, subject, body)))
    vid = course["vids"][0]
    sql("UPDATE videos SET status = 'processing', attempt_count = 2 WHERE video_id = %s", (vid,))
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        worker.fail(conn, vid, "no_speech", "影片中沒有辨識到語音")
        assert len(sent) == 1
        to, subject, body = sent[0]
        assert subject == "[FocusFlow] 影片處理失敗：第1講"
        assert "失敗原因：影片中沒有辨識到語音（no_speech）" in body and "已嘗試次數：2" in body
        assert f"https://ff.example.test/teacher/courses/{course['cid']}" in body
        worker.fail(conn, vid, "no_speech", "x")          # 已經是 failed：不重複寄
        assert len(sent) == 1
        # 寄信出錯也不影響失敗狀態
        sql("UPDATE videos SET status = 'processing' WHERE video_id = %s", (vid,))
        monkeypatch.setattr(notify, "video_failed_email", lambda *a: 1 / 0)
        worker.fail(conn, vid, "internal_error", "處理時發生未預期的錯誤")
    assert sql("SELECT status, error_code FROM videos WHERE video_id = %s", (vid,)) == [("failed", "internal_error")]


def notify_students(sql, title, type_="announcement"):
    """替每位學生各建一則通知（028 起管理員公告不再建立通知，測試直接寫入）。"""
    sql("""INSERT INTO notifications (recipient_id, type, title, content)
           SELECT user_id, %s, %s, '內容' FROM users WHERE role = 'student'""", (type_, title))


def test_notification_read_and_pagination(course, client, sql):
    for i in range(3):
        notify_students(sql, f"公告{i}")
    s = course["student"]
    page1 = client.get("/api/notifications?limit=2", headers=s).json()
    assert [n["title"] for n in page1["notifications"]] == ["公告2", "公告1"] and page1["unread_count"] == 3
    page2 = client.get(f"/api/notifications?limit=2&cursor={page1['next_cursor']}", headers=s).json()
    assert [n["title"] for n in page2["notifications"]] == ["公告0"] and page2["next_cursor"] is None
    assert client.get("/api/notifications?cursor=abc", headers=s).status_code == 422     # 游標格式錯誤

    nid = page1["notifications"][0]["notification_id"]
    r = client.post(f"/api/notifications/{nid}/read", headers=s).json()
    assert r["unread_count"] == 2
    # 別人的通知：404，不影響對方
    assert client.post(f"/api/notifications/{nid}/read", headers=course["other"]).status_code == 404
    assert client.get("/api/notifications/unread-count", headers=course["other"]).json()["unread_count"] == 3
    assert client.post("/api/notifications/read-all", headers=s).json()["updated"] == 2
    assert client.get("/api/notifications/unread-count", headers=s).json()["unread_count"] == 0
    # 教師沒有這些通知
    assert client.get("/api/notifications/unread-count", headers=course["teacher"]).json()["unread_count"] == 0


def test_notifications_filter_by_type(course, client, sql):
    """依類型篩選：其他通知再多，也不會把指定類型擠出清單。"""
    notify_students(sql, "舊公告")
    s = course["student"]
    mine = client.get("/api/notifications?limit=1", headers=s).json()["notifications"][0]["notification_id"]
    uid = sql("SELECT recipient_id FROM notifications WHERE notification_id = %s", (mine,))[0][0]
    for i in range(3):
        sql("INSERT INTO notifications (recipient_id, type, title, content) VALUES (%s, 'coins', %s, 'x')", (uid, f"幣{i}"))
    assert [n["title"] for n in client.get("/api/notifications?limit=2", headers=s).json()["notifications"]] == ["幣2", "幣1"]
    r = client.get("/api/notifications?limit=2&type=announcement", headers=s).json()
    assert [n["title"] for n in r["notifications"]] == ["舊公告"] and r["next_cursor"] is None
    assert r["unread_count"] == 4                                                       # 未讀數仍算全部
    assert client.get("/api/notifications?type=bogus", headers=s).status_code == 422


def test_announcement_rules(client, auth, course, sql):
    admin = auth("a@example.com", "admin")
    assert client.post("/api/admin/announcements", json={"title": " ", "content": "x"}, headers=admin).status_code == 422
    assert client.post("/api/admin/announcements", json={"title": "t", "content": "x"},
                       headers=course["teacher"]).status_code == 403
    r = client.post("/api/admin/announcements", json={"title": "停課通知", "content": "下週停課"}, headers=admin)
    assert r.status_code == 201 and r.json()["announcement"]["course_id"] is None
    a = client.get("/api/admin/announcements", headers=admin).json()["announcements"]
    assert a[0]["title"] == "停課通知" and a[0]["author_name"]
    assert sql("SELECT count(*) FROM notifications")[0][0] == 0           # 公告不再建立個人通知


# ---------------------------------------------------------------- 觀看紀錄與學生儀表板

def test_views_and_student_stats(course, client, sql):
    s, v1, v2 = course["student"], *course["vids"]
    r = client.post(f"/api/videos/{v1}/views", json={}, headers=s).json()
    assert r["recorded"] and r["completed_at"] is None
    r = client.post(f"/api/videos/{v1}/views", json={"completed": True}, headers=s).json()
    assert r["completed_now"] is True and r["completed_at"] is not None
    assert client.post(f"/api/videos/{v1}/views", json={"completed": True}, headers=s).json()["completed_now"] is False
    client.post(f"/api/videos/{v2}/views", json={}, headers=s)
    events = [r[0] for r in sql("SELECT event FROM usage_logs WHERE event LIKE 'video%%' ORDER BY log_id")]
    assert events == ["video_open", "video_complete", "video_open"]
    # 沒修課的學生不能記錄；教師開啟不記錄
    assert client.post(f"/api/videos/{v1}/views", json={}, headers=course["other"]).status_code == 404
    assert client.post(f"/api/videos/{v1}/views", json={}, headers=course["teacher"]).json() == {"recorded": False}

    vids = client.get(f"/api/courses/{course['cid']}/videos", headers=s).json()["videos"]
    assert [(v["viewed_at"] is not None, v["watched_at"] is not None) for v in vids] == [(True, True), (True, False)]

    st = client.get("/api/stats/student", headers=s).json()
    c = st["courses"][0]
    assert (c["total_videos"], c["opened_videos"], c["completed_videos"]) == (2, 2, 1)
    assert client.get("/api/stats/student", headers=course["teacher"]).status_code == 403


def test_teacher_and_course_stats(course, client, sql, auth):
    s, v1 = course["student"], course["vids"][0]
    client.post(f"/api/videos/{v1}/views", json={"completed": True}, headers=s)
    sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
           VALUES (%s, %s, 'web', '外鍵是什麼', 'answered'), (%s, %s, 'line', '期末考範圍', 'no_match')""",
        (course["sid"], course["cid"], course["sid"], course["cid"]))

    t = client.get("/api/stats/teacher", headers=course["teacher"]).json()
    c = t["courses"][0]
    assert (c["students"], c["ready_videos"], c["avg_progress_pct"], c["finished_students"]) == (1, 2, 50, 0)
    assert (c["questions_7d"], c["no_match_7d"]) == (2, 1)
    assert {q["question_text"] for q in t["recent_questions"]} == {"外鍵是什麼", "期末考範圍"}
    assert "user_name" not in t["recent_questions"][0]           # 不顯示學生姓名

    cs = client.get(f"/api/courses/{course['cid']}/stats", headers=course["teacher"]).json()
    assert cs["students"] == 1
    assert [(v["viewers"], v["completers"]) for v in cs["videos"]] == [(1, 1), (0, 0)]
    assert len(cs["daily"]) == 14 and cs["daily"][-1]["questions"] == 2 and cs["daily"][-1]["no_match"] == 1
    assert [q["question_text"] for q in cs["recent_no_match"]] == ["期末考範圍"]

    other_teacher = auth("t2@example.com", "teacher")
    assert client.get(f"/api/courses/{course['cid']}/stats", headers=other_teacher).status_code == 404
    assert client.get("/api/stats/teacher", headers=other_teacher).json()["courses"] == []


# ---------------------------------------------------------------- 管理員

def test_admin_stats(course, client, auth):
    admin = auth("a@example.com", "admin")
    assert client.get("/api/admin/stats", headers=course["teacher"]).status_code == 403
    r = client.get("/api/admin/stats", headers=admin).json()
    assert r["totals"]["users_by_role"] == {"student": 2, "teacher": 1, "admin": 1}
    assert r["totals"]["videos_by_status"] == {"completed": 2}
    assert r["services"]["database"] is True and r["services"]["queue"]["queued"] == 0
    assert {"worker", "gemini", "line", "youtube"} <= r["services"].keys()
    assert r["recent_events"][0]["event"] == "login" and r["recent_events"][0]["user_name"]


def test_admin_user_management(course, client, auth, sql):
    admin = auth("a@example.com", "admin")
    aid = sql("SELECT user_id FROM users WHERE email = 'a@example.com'")[0][0]
    users = client.get("/api/admin/users?q=example.com&role=student", headers=admin).json()["users"]
    assert {u["email"] for u in users} == {"s@example.com", "o@example.com"}
    assert "password_hash" not in users[0]
    page = client.get("/api/admin/users?limit=2", headers=admin).json()
    assert len(page["users"]) == 2 and page["next_cursor"]

    sid = course["sid"]
    r = client.patch(f"/api/admin/users/{sid}", json={"name": " 王小明 ", "role": "teacher"}, headers=admin)
    assert r.status_code == 200 and r.json()["user"]["name"] == "王小明" and r.json()["user"]["role"] == "teacher"
    assert client.patch(f"/api/admin/users/{sid}", json={"is_active": False}, headers=admin).status_code == 200
    assert client.get("/api/auth/me", headers=course["student"]).status_code == 403          # 停用後立即失效
    assert client.patch(f"/api/admin/users/{sid}", json={"role": "boss"}, headers=admin).status_code == 422
    assert client.patch(f"/api/admin/users/{sid}", json={}, headers=admin).status_code == 400
    assert client.patch("/api/admin/users/999999", json={"name": "x"}, headers=admin).status_code == 404
    assert client.patch(f"/api/admin/users/{aid}", json={"is_active": False}, headers=admin).status_code == 409
    assert client.patch(f"/api/admin/users/{aid}", json={"role": "teacher"}, headers=admin).status_code == 409
    assert client.patch(f"/api/admin/users/{aid}", json={"name": "總管理員"}, headers=admin).status_code == 200


def test_teacher_reads_ai_answer_of_own_course(course, client, sql, auth):
    qid = sql("""INSERT INTO questions (user_id, course_id, channel, question_text, answer_text, status)
                 VALUES (%s, %s, 'web', '外鍵是什麼', '外鍵指向另一張表的主鍵。', 'answered') RETURNING question_id""",
              (course["sid"], course["cid"]))[0][0]
    sql("""INSERT INTO question_sources (question_id, rank, video_id, video_title, start_sec, end_sec, excerpt)
           VALUES (%s, 1, %s, '第1講', 12.5, 20, '外鍵…')""", (qid, course["vids"][0]))
    url = f"/api/stats/teacher/questions/{qid}"
    r = client.get(url, headers=course["teacher"])
    assert r.status_code == 200
    q = r.json()
    assert (q["question_text"], q["answer_text"], q["status"]) == ("外鍵是什麼", "外鍵指向另一張表的主鍵。", "answered")
    assert [(s["video_id"], s["video_title"], float(s["start_sec"])) for s in q["sources"]] == [(course["vids"][0], "第1講", 12.5)]
    assert "user_name" not in q and "user_id" not in q                       # 不顯示學生是誰
    assert client.get(url, headers=auth("t2@example.com", "teacher")).status_code == 404   # 別人的課
    assert client.get(url, headers=course["student"]).status_code == 403
    assert client.get("/api/stats/teacher/questions/999999", headers=course["teacher"]).status_code == 404


def test_dismiss_notifications_keeps_rows_and_dedupe(course, client, auth, sql):
    for i in range(3):
        notify_students(sql, f"公告{i}")
    s, other = course["student"], course["other"]
    ids = [n["notification_id"] for n in client.get("/api/notifications", headers=s).json()["notifications"]]
    # 刪一則未讀的：從清單消失、未讀數減少，資料列還在（標記刪除）
    r = client.delete(f"/api/notifications/{ids[0]}", headers=s)
    assert r.status_code == 200 and r.json()["unread_count"] == 2
    listed = client.get("/api/notifications", headers=s).json()
    assert ids[0] not in [n["notification_id"] for n in listed["notifications"]] and listed["unread_count"] == 2
    assert sql("SELECT dismissed_at IS NOT NULL, read_at IS NOT NULL FROM notifications WHERE notification_id = %s",
               (ids[0],)) == [(True, True)]
    assert client.delete(f"/api/notifications/{ids[0]}", headers=s).status_code == 404       # 已刪除
    assert client.post(f"/api/notifications/{ids[0]}/read", headers=s).status_code == 404
    assert client.delete(f"/api/notifications/{ids[1]}", headers=other).status_code == 404   # 別人的
    # 清除已讀：只清已讀的，未讀的保留
    client.post(f"/api/notifications/{ids[1]}/read", headers=s)
    r = client.post("/api/notifications/clear-read", headers=s).json()
    assert r == {"cleared": 1, "unread_count": 1}
    assert [n["notification_id"] for n in client.get("/api/notifications", headers=s).json()["notifications"]] == [ids[2]]
    # 防重複仍有效：同一個 dedupe_key 不會再通知一次
    sql("UPDATE notifications SET dedupe_key = 'demo:1' WHERE notification_id = %s", (ids[0],))
    sid = course["sid"]
    with pytest.raises(Exception):
        sql("INSERT INTO notifications (recipient_id, type, title, content, dedupe_key) VALUES (%s, 'announcement', 'x', 'y', 'demo:1')",
            (sid,))


def test_teacher_question_list_filters_and_pages(course, client, sql, auth):
    """老師的學生提問清單：依狀態、課程篩選，分頁不漏不重複；狀態總數；別的老師看不到。"""
    rows = [(course["sid"], course["cid"], f"問題{i}", "no_match" if i % 3 == 0 else "answered") for i in range(8)]
    for r in rows:
        sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
               VALUES (%s, %s, 'web', %s, %s)""", r)
    sql("UPDATE questions SET asked_at = now()")                     # 同一時間：靠 question_id 排序
    t = course["teacher"]
    first = client.get("/api/stats/teacher/questions?limit=5", headers=t).json()
    assert [q["question_text"] for q in first["questions"]] == ["問題7", "問題6", "問題5", "問題4", "問題3"]
    assert first["has_more"] and first["counts"] == {"answered": 5, "no_match": 3}
    nxt = client.get(f"/api/stats/teacher/questions?limit=5&before={first['questions'][-1]['question_id']}", headers=t).json()
    assert [q["question_text"] for q in nxt["questions"]] == ["問題2", "問題1", "問題0"] and not nxt["has_more"]
    nm = client.get("/api/stats/teacher/questions?status=no_match", headers=t).json()
    assert [q["question_text"] for q in nm["questions"]] == ["問題6", "問題3", "問題0"]
    assert "user_name" not in nm["questions"][0]
    assert client.get(f"/api/stats/teacher/questions?course_id={course['cid']}", headers=t).json()["counts"]["no_match"] == 3
    other = auth("other-t@example.com", "teacher")
    assert client.get("/api/stats/teacher/questions", headers=other).json()["questions"] == []
    assert client.get("/api/stats/teacher/questions?status=bogus", headers=t).status_code == 422
