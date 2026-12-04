"""刪除課程（手冊 FR-05）：有提問紀錄不能刪、只在這門課的影片一併刪除、共用影片保留、權限與展示課程。"""
import pytest

from app.config import settings


@pytest.fixture
def setup(client, auth, sql, tmp_path):
    """教師 t 有課 A（一支只在 A 的影片、一支 A 與 B 共用的影片）與課 B；學生 s 修課 A。"""
    t = auth("t@example.com", "teacher")
    t2 = auth("t2@example.com", "teacher")
    admin = auth("a@example.com", "admin")
    s = auth("s@example.com", "student")
    a = client.post("/api/courses", json={"title": "課A"}, headers=t).json()["course"]["course_id"]
    b = client.post("/api/courses", json={"title": "課B"}, headers=t).json()["course"]["course_id"]
    client.patch(f"/api/courses/{a}", json={"status": "published"}, headers=t)
    files, vids = [], []
    for i, title in enumerate(("只在A", "A與B共用")):
        f = tmp_path / f"v{i}.mp4"
        f.write_bytes(b"video")
        files.append(f)
        vids.append(sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, status)
                           SELECT user_id, %s, 'upload', %s, %s, 'completed' FROM users WHERE email = 't@example.com'
                           RETURNING video_id""", (title, str(f), str(i) * 64))[0][0])
        sql("INSERT INTO segments (video_id, seq, start_sec, end_sec, text) VALUES (%s, 0, 0, 5, '片段')", (vids[-1],))
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1), (%s, %s, 2), (%s, %s, 1)",
        (a, vids[0], a, vids[1], b, vids[1]))
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    sql("INSERT INTO enrollments (course_id, student_id) VALUES (%s, %s)", (a, sid))
    sql("INSERT INTO faqs (course_id, normalized_question, question_text, answer_text) VALUES (%s, 'q', 'q', 'a')", (a,))
    sql("INSERT INTO usage_logs (user_id, course_id, event) VALUES (%s, %s, 'video_open')", (sid, a))
    return {"t": t, "t2": t2, "admin": admin, "s": s, "a": a, "b": b, "vids": vids, "files": files, "sid": sid}


def test_preview_and_delete(client, sql, setup):
    s = setup
    plan = client.get(f"/api/courses/{s['a']}/delete-preview", headers=s["t"]).json()["plan"]
    assert plan == {"question_count": 0, "enrollment_count": 1, "videos_to_delete": 1, "shared_videos": 1,
                    "is_demo_course": False, "can_delete": True}

    r = client.delete(f"/api/courses/{s['a']}", headers=s["t"])
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True, "deleted_videos": 1, "kept_videos": 1, "youtube_deletions_queued": 0}
    assert sql("SELECT count(*) FROM courses WHERE course_id = %s", (s["a"],))[0][0] == 0
    # 只在 A 的影片連同片段、檔案一起刪；共用影片保留在 B
    assert sql("SELECT video_id FROM videos") == [(s["vids"][1],)]
    assert sql("SELECT count(*) FROM segments WHERE video_id = %s", (s["vids"][0],))[0][0] == 0
    assert not s["files"][0].exists() and s["files"][1].exists()
    assert sql("SELECT course_id FROM course_videos") == [(s["b"],)]
    # 修課、快取由外鍵 CASCADE 刪除；使用紀錄保留但不再指向課程
    assert sql("SELECT count(*) FROM enrollments")[0][0] == 0
    assert sql("SELECT count(*) FROM faqs")[0][0] == 0
    assert sql("SELECT course_id FROM usage_logs WHERE event = 'video_open'") == [(None,)]
    # 學生看不到這門課了
    assert client.get("/api/courses", headers=s["s"]).json()["courses"] == []


def test_course_with_questions_cannot_be_deleted(client, sql, setup):
    s = setup
    sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
           VALUES (%s, %s, 'line', '什麼是外鍵', 'answered')""", (s["sid"], s["a"]))
    plan = client.get(f"/api/courses/{s['a']}/delete-preview", headers=s["t"]).json()["plan"]
    assert plan["question_count"] == 1 and plan["can_delete"] is False
    r = client.delete(f"/api/courses/{s['a']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "course_has_questions"
    assert "封存" in r.json()["detail"]["message"]
    # 什麼都沒刪
    assert sql("SELECT count(*) FROM courses WHERE course_id = %s", (s["a"],))[0][0] == 1
    assert sql("SELECT count(*) FROM videos")[0][0] == 2 and s["files"][0].exists()


def test_delete_permissions(client, sql, setup):
    s = setup
    for who in ("t2", "s"):
        assert client.delete(f"/api/courses/{s['a']}", headers=s[who]).status_code in (403, 404)
        assert client.get(f"/api/courses/{s['a']}/delete-preview", headers=s[who]).status_code in (403, 404)
    assert client.delete(f"/api/courses/{s['b']}", headers=s["admin"]).status_code == 200      # 管理員可刪
    assert client.delete(f"/api/courses/{s['b']}", headers=s["admin"]).status_code == 404      # 已不存在


def test_delete_blocked_while_processing_or_demo(client, sql, setup, monkeypatch):
    s = setup
    sql("UPDATE videos SET status = 'processing' WHERE video_id = %s", (s["vids"][0],))
    r = client.delete(f"/api/courses/{s['a']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "video_busy"
    sql("UPDATE videos SET status = 'completed' WHERE video_id = %s", (s["vids"][0],))

    monkeypatch.setattr(settings, "demo_course_id", s["a"])
    assert client.get(f"/api/courses/{s['a']}/delete-preview", headers=s["t"]).json()["plan"]["can_delete"] is False
    r = client.delete(f"/api/courses/{s['a']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "demo_course"


def test_delete_queues_system_youtube_upload(client, sql, setup):
    s = setup
    sql("UPDATE videos SET youtube_video_id = 'yt-own-001' WHERE video_id = %s", (s["vids"][0],))
    sql("INSERT INTO youtube_uploads (video_id, status, uploaded_at) VALUES (%s, 'uploaded', now())", (s["vids"][0],))
    r = client.delete(f"/api/courses/{s['a']}", headers=s["t"])
    assert r.json()["youtube_deletions_queued"] == 1
    assert sql("SELECT youtube_video_id, status FROM youtube_deletions") == [("yt-own-001", "pending")]
