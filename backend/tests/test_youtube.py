"""YouTube 自動上傳：授權連線、上傳流程與可否重試、教師手動重試規則、播放改用 YouTube。

不會連到 Google：上傳流程用 httpx.MockTransport 模擬；授權交換以假函式取代。
"""
import json
from urllib.parse import parse_qs, urlparse

import httpx
import psycopg
import pytest

from app import youtube
from app.config import settings
from app.security import create_oauth_state


@pytest.fixture
def yt(monkeypatch):
    monkeypatch.setattr(settings, "youtube_upload_enabled", True)
    monkeypatch.setattr(settings, "youtube_client_id", "cid.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "youtube_client_secret", "csecret")
    monkeypatch.setattr(settings, "public_base_url", "https://ff.example")


@pytest.fixture
def video(client, auth, sql, tmp_path):
    teacher = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "課"}, headers=teacher).json()["course"]["course_id"]
    f = tmp_path / "lecture.mp4"
    f.write_bytes(b"0123456789" * 10)
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第一講', 'upload', %s, %s, 60, 'completed' FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(f), "c" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    return {"vid": vid, "cid": cid, "teacher": teacher, "file": f}


def connect_channel(sql):
    sql("INSERT INTO youtube_credentials (refresh_token, channel_id, channel_title) VALUES ('rt-1', 'UC1', '測試頻道')")


def mock_google(put_status=200, init_status=200, token_status=200, put_error=False, privacy="unlisted", seen=None,
                init_reason=None):
    def handler(request: httpx.Request):
        if seen is not None:
            seen.append(request)
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(token_status, json={"access_token": "at-1"} if token_status == 200 else {})
        if request.method == "POST" and request.url.path == "/upload/youtube/v3/videos":
            if init_status != 200 and init_reason:
                return httpx.Response(init_status, json={"error": {"code": init_status,
                                                                   "errors": [{"reason": init_reason}]}})
            if init_status != 200:
                return httpx.Response(init_status, text="error")
            return httpx.Response(200, headers={"location": "https://upload.example/session/1"})
        if request.method == "PUT":
            if put_error:
                raise httpx.WriteError("connection reset")
            return httpx.Response(put_status, json={"id": "yt123", "status": {"privacyStatus": privacy}})
        return httpx.Response(404)
    return httpx.Client(transport=httpx.MockTransport(handler))


def run_worker_once():
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        job = youtube.claim(conn)
        return conn, job


# ---------------------------------------------------------------- 上傳流程

def test_upload_success(yt, sql, video):
    connect_channel(sql)
    seen = []
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert youtube.enqueue(cur, video["vid"]) is True
        assert youtube.enqueue(cur, video["vid"]) is False                 # 不重複排入
        job = youtube.claim(conn)
        assert youtube.claim(conn) is None                                  # 已被認領
        youtube.run_one(conn, job, mock_google(seen=seen))
    assert sql("SELECT youtube_video_id FROM videos")[0][0] == "yt123"
    assert sql("SELECT status, privacy_status, attempt_count FROM youtube_uploads")[0] == ("uploaded", "unlisted", 1)
    init = next(r for r in seen if r.method == "POST" and "upload" in r.url.path)
    meta = json.loads(init.content)
    assert meta["status"]["privacyStatus"] == "unlisted" and meta["status"]["embeddable"] is True
    assert init.headers["authorization"] == "Bearer at-1"


def test_enqueue_disabled(sql, video):
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert youtube.enqueue(cur, video["vid"]) is False                 # 預設關閉
    assert sql("SELECT count(*) FROM youtube_uploads")[0][0] == 0


@pytest.mark.parametrize("kw,code,retryable", [
    ({"token_status": 400}, "youtube_auth_invalid", True),
    ({"init_status": 500}, "youtube_rejected", True),
    ({"init_status": 400, "init_reason": "uploadLimitExceeded"}, "youtube_upload_limit", True),
    ({"init_status": 403, "init_reason": "quotaExceeded"}, "youtube_quota_exceeded", True),
    ({"put_error": True}, "youtube_upload_interrupted", False),            # 影片可能已送出
    ({"put_status": 500}, "youtube_upload_failed", False),
])
def test_upload_failures(yt, sql, video, kw, code, retryable):
    connect_channel(sql)
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        youtube.enqueue(cur, video["vid"])
        youtube.run_one(conn, youtube.claim(conn), mock_google(**kw))
    assert sql("SELECT status, error_code, retryable FROM youtube_uploads")[0] == ("failed", code, retryable)
    assert sql("SELECT youtube_video_id, status FROM videos")[0] == (None, "completed")   # 不影響處理狀態


def test_missing_file_and_not_connected(yt, sql, video):
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        youtube.enqueue(cur, video["vid"])
        youtube.run_one(conn, youtube.claim(conn), mock_google())
    assert sql("SELECT error_code, retryable FROM youtube_uploads")[0] == ("youtube_not_connected", True)

    connect_channel(sql)
    video["file"].unlink()
    sql("UPDATE youtube_uploads SET status = 'pending'")
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        youtube.run_one(conn, youtube.claim(conn), mock_google())
    assert sql("SELECT error_code, retryable FROM youtube_uploads")[0] == ("youtube_file_missing", False)


def test_recover_interrupted(yt, sql, video):
    sql("INSERT INTO youtube_uploads (video_id, status, attempt_count) VALUES (%s, 'uploading', 1)", (video["vid"],))
    with psycopg.connect(settings.database_url, autocommit=True) as conn:
        assert youtube.recover(conn) == 1
    assert sql("SELECT status, retryable FROM youtube_uploads")[0] == ("failed", False)


# ---------------------------------------------------------------- 教師手動上傳／重試

def test_request_upload_rules(client, yt, sql, video, auth):
    url = f"/api/videos/{video['vid']}/youtube"
    t = video["teacher"]
    r = client.post(url, headers=t)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "youtube_not_ready"   # 還沒連線頻道
    connect_channel(sql)

    assert client.post(url, headers=auth("other@example.com", "teacher")).status_code == 404
    assert client.post(url, headers=t).status_code == 200
    assert sql("SELECT status FROM youtube_uploads")[0][0] == "pending"
    assert client.post(url, headers=t).json()["detail"]["code"] == "youtube_upload_retry_not_allowed"

    sql("UPDATE youtube_uploads SET status = 'failed', retryable = FALSE")
    assert client.post(url, headers=t).json()["detail"]["code"] == "youtube_upload_retry_unsafe"
    sql("UPDATE youtube_uploads SET retryable = TRUE, attempt_count = 3")
    assert client.post(url, headers=t).json()["detail"]["code"] == "youtube_upload_retry_limit_reached"
    sql("UPDATE youtube_uploads SET attempt_count = 1")
    assert client.post(url, headers=t).status_code == 200                # 可安全重試

    sql("UPDATE youtube_uploads SET status = 'uploaded'")
    sql("UPDATE videos SET youtube_video_id = 'yt123'")
    assert client.post(url, headers=t).json()["detail"]["code"] == "youtube_upload_already_completed"

    v = client.get(f"/api/courses/{video['cid']}/videos", headers=t).json()["videos"][0]
    assert v["youtube_upload"]["status"] == "uploaded" and v["youtube_video_id"] == "yt123"


def test_play_prefers_youtube(client, yt, sql, video):
    t = video["teacher"]
    url = f"/api/videos/{video['vid']}/play"
    assert client.get(url, headers=t).json()["type"] == "file"
    sql("UPDATE videos SET youtube_video_id = 'yt123'")
    sql("INSERT INTO youtube_uploads (video_id, status, privacy_status) VALUES (%s, 'uploaded', 'unlisted')",
        (video["vid"],))
    assert client.get(url, headers=t).json() == {"type": "youtube", "youtube_id": "yt123"}
    sql("UPDATE youtube_uploads SET privacy_status = 'private'")         # 私人影片無法嵌入：退回本機檔
    assert client.get(url, headers=t).json()["type"] == "file"


# ---------------------------------------------------------------- 管理員：頻道連線

def test_admin_connect_flow(client, yt, sql, auth, monkeypatch):
    admin = auth("a@example.com", "admin")
    teacher = auth("t9@example.com", "teacher")
    assert client.get("/api/admin/youtube", headers=teacher).status_code == 403
    s = client.get("/api/admin/youtube", headers=admin).json()
    assert s["enabled"] and s["configured"] and s["connected"] is None
    assert s["redirect_uri"] == "https://ff.example/api/youtube/oauth/callback"

    auth_url = client.post("/api/admin/youtube/connect", headers=admin).json()["url"]
    q = parse_qs(urlparse(auth_url).query)
    assert q["access_type"] == ["offline"] and q["redirect_uri"] == [s["redirect_uri"]]
    state = q["state"][0]

    def get(path):
        return client.get(path, follow_redirects=False)

    assert get("/api/youtube/oauth/callback?state=bad&code=x").headers["location"] == "/admin/youtube?result=invalid_state"
    assert get(f"/api/youtube/oauth/callback?state={state}&error=access_denied").headers["location"].endswith("denied")
    tid = sql("SELECT user_id FROM users WHERE email = 't9@example.com'")[0][0]
    r = get(f"/api/youtube/oauth/callback?state={create_oauth_state(tid)}&code=x")   # 不是管理員
    assert r.headers["location"].endswith("invalid_state")

    monkeypatch.setattr(youtube, "exchange_code", lambda code, c: {"access_token": "at", "refresh_token": "rt-new"})
    monkeypatch.setattr(youtube, "my_channel", lambda token, c: None)
    assert get(f"/api/youtube/oauth/callback?state={state}&code=x").headers["location"].endswith("no_channel")
    monkeypatch.setattr(youtube, "my_channel", lambda token, c: {"id": "UC9", "title": "FocusFlow 頻道"})
    assert get(f"/api/youtube/oauth/callback?state={state}&code=x").headers["location"].endswith("connected")

    s = client.get("/api/admin/youtube", headers=admin).json()
    assert s["connected"]["channel_title"] == "FocusFlow 頻道"
    assert "refresh_token" not in json.dumps(s)
    assert sql("SELECT refresh_token FROM youtube_credentials")[0][0] == "rt-new"

    monkeypatch.setattr(youtube, "revoke", lambda token, c: None)
    assert client.delete("/api/admin/youtube", headers=admin).status_code == 200
    assert sql("SELECT count(*) FROM youtube_credentials")[0][0] == 0
    assert client.delete("/api/admin/youtube", headers=admin).status_code == 404


def test_connect_requires_client_config(client, auth, monkeypatch):
    monkeypatch.setattr(settings, "youtube_client_id", "")
    admin = auth("a@example.com", "admin")
    r = client.post("/api/admin/youtube/connect", headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "youtube_not_configured"


def test_ready_endpoint(client, yt, sql, auth):
    teacher = auth("t8@example.com", "teacher")
    student = auth("s8@example.com", "student")
    assert client.get("/api/youtube/ready", headers=student).status_code == 403
    assert client.get("/api/youtube/ready", headers=teacher).json() == {"ready": False}     # 尚未連線
    connect_channel(sql)
    assert client.get("/api/youtube/ready", headers=teacher).json() == {"ready": True}


def test_rejected_message_keeps_reason(yt, sql, video):
    connect_channel(sql)
    with psycopg.connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        youtube.enqueue(cur, video["vid"])
        youtube.run_one(conn, youtube.claim(conn), mock_google(init_status=400, init_reason="invalidTitle"))
    assert sql("SELECT error_code, last_error FROM youtube_uploads")[0] == (
        "youtube_rejected", "YouTube 拒絕建立上傳（HTTP 400：invalidTitle）")
