"""影片掛載、解除掛載與刪除（手冊 FR-11），以及刪除時一併刪除 YouTube 影片。

不會連到 Google：YouTube API 用 httpx.MockTransport 模擬。
"""
import httpx
import psycopg
import pytest

from app import youtube
from app.config import settings


@pytest.fixture
def setup(client, auth, sql, tmp_path):
    """教師 t 有兩門課（A、B）與一支影片（在 A）；另一位教師 t2 有一門課 C。"""
    t = auth("t@example.com", "teacher")
    t2 = auth("t2@example.com", "teacher")
    admin = auth("a@example.com", "admin")
    a = client.post("/api/courses", json={"title": "課A"}, headers=t).json()["course"]["course_id"]
    b = client.post("/api/courses", json={"title": "課B"}, headers=t).json()["course"]["course_id"]
    c = client.post("/api/courses", json={"title": "課C"}, headers=t2).json()["course"]["course_id"]
    f = tmp_path / "lecture.mp4"
    f.write_bytes(b"video")
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status,
                                     completed_at)
                 SELECT user_id, '第一講', 'upload', %s, %s, 60, 'completed', now()
                 FROM users WHERE email = 't@example.com' RETURNING video_id""", (str(f), "d" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (a, vid))
    sql("""INSERT INTO segments (video_id, seq, start_sec, end_sec, text) VALUES (%s, 0, 0, 10, '正規化')""", (vid,))
    return {"t": t, "t2": t2, "admin": admin, "a": a, "b": b, "c": c, "vid": vid, "file": f}


def add_faq(sql, course_id):
    sql("""INSERT INTO faqs (course_id, normalized_question, question_text, answer_text)
           VALUES (%s, '什麼是正規化', '什麼是正規化', '...')""", (course_id,))


def faq_count(sql, course_id):
    return sql("SELECT count(*) FROM faqs WHERE course_id = %s", (course_id,))[0][0]


# ---------------------------------------------------------------- 掛載

def test_mount_and_list(client, sql, setup):
    s = setup
    r = client.get(f"/api/courses/{s['b']}/mountable-videos", headers=s["t"]).json()["videos"]
    assert [v["video_id"] for v in r] == [s["vid"]] and r[0]["courses"] == "課A"
    # 已經在課 A 的影片不會出現在課 A 的候選清單
    assert client.get(f"/api/courses/{s['a']}/mountable-videos", headers=s["t"]).json()["videos"] == []

    add_faq(sql, s["b"])
    r = client.post(f"/api/courses/{s['b']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t"])
    assert r.status_code == 201 and r.json()["video"]["video_id"] == s["vid"]
    assert faq_count(sql, s["b"]) == 0                        # 課程多了影片，快取清除
    assert sql("SELECT count(*) FROM videos")[0][0] == 1       # 不會複製影片
    r = client.post(f"/api/courses/{s['b']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "already_mounted"


def test_mount_permissions(client, setup):
    s = setup
    # t2 不能把 t 的影片掛到自己的課，也看不到候選
    r = client.post(f"/api/courses/{s['c']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t2"])
    assert r.status_code == 404
    assert client.get(f"/api/courses/{s['c']}/mountable-videos", headers=s["t2"]).json()["videos"] == []
    # t 不能掛到 t2 的課
    r = client.post(f"/api/courses/{s['c']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t"])
    assert r.status_code == 404
    # 管理員可以
    r = client.post(f"/api/courses/{s['c']}/videos/mount", json={"video_id": s["vid"]}, headers=s["admin"])
    assert r.status_code == 201


# ---------------------------------------------------------------- 解除掛載

def test_unmount(client, sql, setup):
    s = setup
    # 只在一門課：不能解除
    r = client.delete(f"/api/courses/{s['a']}/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "last_course"

    client.post(f"/api/courses/{s['b']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t"])
    add_faq(sql, s["a"])
    add_faq(sql, s["b"])
    assert client.delete(f"/api/courses/{s['a']}/videos/{s['vid']}", headers=s["t"]).status_code == 200
    assert faq_count(sql, s["a"]) == 0 and faq_count(sql, s["b"]) == 1      # 只清解除的那門課
    assert sql("SELECT course_id FROM course_videos WHERE video_id = %s", (s["vid"],)) == [(s["b"],)]
    assert sql("SELECT count(*) FROM segments WHERE video_id = %s", (s["vid"],))[0][0] == 1   # 影片本身不受影響
    r = client.delete(f"/api/courses/{s['a']}/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "not_mounted"


def test_other_teacher_can_unmount_but_not_delete(client, sql, setup):
    s = setup
    client.post(f"/api/courses/{s['c']}/videos/mount", json={"video_id": s["vid"]}, headers=s["admin"])
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t2"])
    assert r.status_code == 403 and r.json()["detail"]["code"] == "not_owner"
    assert client.delete(f"/api/courses/{s['c']}/videos/{s['vid']}", headers=s["t2"]).status_code == 200


# ---------------------------------------------------------------- 刪除

def test_delete_video(client, sql, setup, auth):
    s = setup
    client.post(f"/api/courses/{s['b']}/videos/mount", json={"video_id": s["vid"]}, headers=s["t"])
    add_faq(sql, s["a"])
    add_faq(sql, s["b"])
    # 提問紀錄與來源快照：刪除影片後要保留
    sid = sql("SELECT user_id FROM users WHERE email = 't@example.com'")[0][0]
    qid = sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
                 VALUES (%s, %s, 'web', '正規化是什麼', 'answered') RETURNING question_id""", (sid, s["a"]))[0][0]
    seg = sql("SELECT segment_id FROM segments WHERE video_id = %s", (s["vid"],))[0][0]
    sql("""INSERT INTO question_sources (question_id, rank, segment_id, video_id, video_title, start_sec, end_sec, excerpt)
           VALUES (%s, 1, %s, %s, '第一講', 0, 10, '正規化')""", (qid, seg, s["vid"]))

    assert client.delete(f"/api/videos/{s['vid']}", headers=s["t2"]).status_code == 404      # 完全無關的教師
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 200 and r.json()["youtube_deletion_queued"] is False
    assert sql("SELECT count(*) FROM videos")[0][0] == 0
    assert sql("SELECT count(*) FROM segments")[0][0] == 0
    assert sql("SELECT count(*) FROM course_videos")[0][0] == 0
    assert faq_count(sql, s["a"]) == 0 and faq_count(sql, s["b"]) == 0
    assert not s["file"].exists()                                                # 本機檔案也刪除
    src = sql("SELECT segment_id, video_title FROM question_sources WHERE question_id = %s", (qid,))
    assert src == [(None, "第一講")]                                             # 快照保留
    assert client.delete(f"/api/videos/{s['vid']}", headers=s["t"]).status_code == 404


def test_delete_rules(client, sql, setup):
    s = setup
    sql("UPDATE videos SET status = 'processing' WHERE video_id = %s", (s["vid"],))
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "video_busy"
    sql("UPDATE videos SET status = 'completed' WHERE video_id = %s", (s["vid"],))
    sql("INSERT INTO youtube_uploads (video_id, status) VALUES (%s, 'uploading')", (s["vid"],))
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "youtube_uploading"
    # 管理員可刪除別人的影片（上傳待處理中也可以，排隊的上傳一併移除）
    sql("UPDATE youtube_uploads SET status = 'pending' WHERE video_id = %s", (s["vid"],))
    assert client.delete(f"/api/videos/{s['vid']}", headers=s["admin"]).status_code == 200
    assert sql("SELECT count(*) FROM youtube_uploads")[0][0] == 0


# ---------------------------------------------------------------- 刪除 YouTube 影片

def mock_youtube(delete_status=204, body="", seen=None):
    def handler(request: httpx.Request):
        if seen is not None:
            seen.append(request)
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(200, json={"access_token": "at-1"})
        if request.method == "DELETE" and request.url.path == "/youtube/v3/videos":
            return httpx.Response(delete_status, text=body)
        return httpx.Response(404)
    return httpx.Client(transport=httpx.MockTransport(handler))


@pytest.fixture
def yt(monkeypatch, sql):
    monkeypatch.setattr(settings, "youtube_upload_enabled", True)
    monkeypatch.setattr(settings, "youtube_client_id", "cid.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "youtube_client_secret", "csecret")
    sql("""INSERT INTO youtube_credentials (refresh_token, channel_id, channel_title, scopes)
           VALUES ('rt-1', 'UC1', '測試頻道', %s)""", (youtube.SCOPES,))


def run_deletion(client_):
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        job = youtube.claim_deletion(conn)
        if job:
            youtube.run_deletion(conn, job, client_)
        return job


def test_delete_queues_youtube_and_worker_deletes(client, sql, setup, yt):
    s = setup
    sql("UPDATE videos SET youtube_video_id = 'yt123' WHERE video_id = %s", (s["vid"],))
    sql("INSERT INTO youtube_uploads (video_id, status, uploaded_at) VALUES (%s, 'uploaded', now())", (s["vid"],))
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t"])
    assert r.json()["youtube_deletion_queued"] is True
    assert sql("SELECT youtube_video_id, video_title, status FROM youtube_deletions") == [("yt123", "第一講", "pending")]

    seen = []
    assert run_deletion(mock_youtube(seen=seen))["youtube_video_id"] == "yt123"
    delete_req = [q for q in seen if q.method == "DELETE"][0]
    assert delete_req.url.params["id"] == "yt123" and delete_req.headers["authorization"] == "Bearer at-1"
    row = sql("SELECT status, deleted_at IS NOT NULL, attempt_count FROM youtube_deletions")[0]
    assert row == ("deleted", True, 1)
    assert run_deletion(mock_youtube()) is None                               # 佇列已空


def test_youtube_link_video_is_not_deleted_remotely(client, sql, setup, yt):
    """不是系統上傳的 YouTube 影片（source_type = 'youtube'）不能去刪別人的影片。"""
    s = setup
    sql("""UPDATE videos SET source_type = 'youtube', youtube_video_id = 'other1', file_path = NULL, file_hash = NULL
           WHERE video_id = %s""", (s["vid"],))
    r = client.delete(f"/api/videos/{s['vid']}", headers=s["t"])
    assert r.status_code == 200 and r.json()["youtube_deletion_queued"] is False
    assert sql("SELECT count(*) FROM youtube_deletions")[0][0] == 0


@pytest.mark.parametrize("status_code,body,result,code", [
    (404, "", "deleted", None),                                                 # 已經不在 YouTube 上
    (403, '{"error": {"errors": [{"reason": "insufficientPermissions"}]}}', "failed", "youtube_scope_missing"),
    (403, '{"error": {"errors": [{"reason": "forbidden"}]}}', "failed", "youtube_forbidden"),
    (500, "", "failed", "youtube_rejected"),
])
def test_youtube_delete_outcomes(sql, yt, status_code, body, result, code):
    sql("INSERT INTO youtube_deletions (youtube_video_id, video_title) VALUES ('yt9', '舊影片')")
    run_deletion(mock_youtube(delete_status=status_code, body=body))
    assert sql("SELECT status, error_code FROM youtube_deletions")[0] == (result, code)


def test_failed_deletion_requeued_after_reconnect(client, sql, setup, yt, monkeypatch):
    s = setup
    sql("INSERT INTO youtube_deletions (youtube_video_id, video_title, status, error_code) "
        "VALUES ('yt9', '舊影片', 'failed', 'youtube_scope_missing')")
    st = client.get("/api/admin/youtube", headers=s["admin"]).json()
    assert st["can_delete"] is True
    assert st["deletion_counts"] == {"failed": 1} and st["failed_deletions"][0]["youtube_video_id"] == "yt9"

    # 管理員按重試
    assert client.post("/api/admin/youtube/deletions/retry", headers=s["admin"]).json() == {"requeued": 1}
    assert client.post("/api/admin/youtube/deletions/retry", headers=s["t"]).status_code == 403
    sql("UPDATE youtube_deletions SET status = 'failed'")

    # 重新連線：記錄新權限並自動重試
    from app.security import create_oauth_state
    aid = sql("SELECT user_id FROM users WHERE email = 'a@example.com'")[0][0]
    monkeypatch.setattr(youtube, "exchange_code",
                        lambda code, c: {"access_token": "at", "refresh_token": "rt-2", "scope": youtube.SCOPES})
    monkeypatch.setattr(youtube, "my_channel", lambda token, c: {"id": "UC1", "title": "測試頻道"})
    r = client.get(f"/api/youtube/oauth/callback?state={create_oauth_state(aid)}&code=x", follow_redirects=False)
    assert r.headers["location"].endswith("connected")
    assert sql("SELECT status FROM youtube_deletions")[0][0] == "pending"
    assert youtube.DELETE_SCOPE in sql("SELECT scopes FROM youtube_credentials")[0][0]


def test_can_delete_needs_scope(sql, yt, client, setup):
    sql("UPDATE youtube_credentials SET scopes = NULL")                         # v0.9 之前連線的
    assert client.get("/api/admin/youtube", headers=setup["admin"]).json()["can_delete"] is False
    sql("UPDATE youtube_credentials SET scopes = 'https://www.googleapis.com/auth/youtube.upload'")
    assert client.get("/api/admin/youtube", headers=setup["admin"]).json()["can_delete"] is False


def test_recover_deletions(sql):
    sql("INSERT INTO youtube_deletions (youtube_video_id, video_title, status) VALUES ('yt9', '舊影片', 'deleting')")
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        assert youtube.recover_deletions(conn) == 1
    assert sql("SELECT status FROM youtube_deletions")[0][0] == "pending"
