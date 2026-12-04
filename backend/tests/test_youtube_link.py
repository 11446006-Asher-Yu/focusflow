"""加入影片時附 YouTube 連結（手冊 FR-08）：網址解析、oEmbed 確認、重複規則、播放與刪除。

不會連到 YouTube：oEmbed 用 httpx.MockTransport 或 monkeypatch 模擬。上傳測試需要 ffmpeg。
"""
import shutil
import subprocess

import httpx
import pytest

from app import youtube, youtube_link
from app.config import settings
from app.youtube_link import LinkError, lookup, parse_video_id

YID = "dQw4w9WgXcQ"


@pytest.mark.parametrize("url", [
    YID,
    f"https://www.youtube.com/watch?v={YID}",
    f"https://www.youtube.com/watch?feature=share&v={YID}&t=30s",
    f"youtube.com/watch?v={YID}",
    f"https://m.youtube.com/watch?v={YID}",
    f"https://youtu.be/{YID}?si=abc",
    f"https://www.youtube.com/shorts/{YID}",
    f"https://www.youtube.com/embed/{YID}",
    f"https://www.youtube.com/live/{YID}?feature=share",
    f"  https://www.youtube-nocookie.com/embed/{YID}  ",
])
def test_parse_video_id(url):
    assert parse_video_id(url) == YID


@pytest.mark.parametrize("url", [
    "", "hello", "https://example.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/channel/UC123", "https://www.youtube.com/watch", "https://youtu.be/",
    "javascript:alert(1)",
])
def test_parse_video_id_invalid(url):
    with pytest.raises(LinkError) as e:
        parse_video_id(url)
    assert e.value.code == "youtube_url_invalid"


def oembed_client(status=200, title="資料庫第一講"):
    def handler(request: httpx.Request):
        assert request.url.host == "www.youtube.com" and request.url.path == "/oembed"
        assert request.url.params["url"] == f"https://www.youtube.com/watch?v={YID}"
        if status == "down":
            raise httpx.ConnectError("down")
        return httpx.Response(status, json={"title": title} if status == 200 else None)
    return httpx.Client(transport=httpx.MockTransport(handler))


@pytest.mark.parametrize("status,code", [
    (401, "youtube_not_embeddable"), (403, "youtube_not_embeddable"),
    (404, "youtube_not_found"), (400, "youtube_not_found"),
    (500, "youtube_unreachable"), ("down", "youtube_unreachable"),
])
def test_lookup_errors(status, code):
    with pytest.raises(LinkError) as e:
        lookup(YID, oembed_client(status))
    assert e.value.code == code


def test_lookup_title():
    assert lookup(YID, oembed_client())["title"] == "資料庫第一講"


# ---------------------------------------------------------------- 上傳時附連結

@pytest.fixture(scope="module")
def media(tmp_path_factory):
    if shutil.which("ffmpeg") is None:
        pytest.skip("需要 ffmpeg")
    d = tmp_path_factory.mktemp("yt-media")
    files = {}
    for name, freq in (("a.mp4", 440), ("b.mp4", 550)):
        files[name] = d / name
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x120:d=2",
                        "-f", "lavfi", "-i", f"sine=frequency={freq}:duration=2", "-shortest", str(files[name])],
                       check=True)
    return files


@pytest.fixture
def setup(client, auth, monkeypatch):
    t = auth("t@example.com", "teacher")
    a = client.post("/api/courses", json={"title": "課A"}, headers=t).json()["course"]["course_id"]
    b = client.post("/api/courses", json={"title": "課B"}, headers=t).json()["course"]["course_id"]
    looked = []

    def fake_lookup(video_id, client=None):
        looked.append(video_id)
        if video_id == "notfound123":
            raise LinkError(400, "youtube_not_found", "找不到這支 YouTube 影片，請確認網址")
        return {"title": "YouTube 上的標題"}
    monkeypatch.setattr(youtube_link, "lookup", fake_lookup)
    return {"t": t, "a": a, "b": b, "looked": looked}


def upload(client, s, course, path, url="", title=""):
    with open(path, "rb") as f:
        return client.post(f"/api/courses/{course}/videos", headers=s["t"],
                           files={"file": (path.name, f, "video/mp4")},
                           data={"title": title, "youtube_url": url, "speech_language": "zh"})


def test_upload_with_youtube_link(client, sql, setup, media, monkeypatch):
    s = setup
    monkeypatch.setattr(settings, "youtube_upload_enabled", True)
    r = upload(client, s, s["a"], media["a.mp4"], url=f"https://youtu.be/{YID}")
    assert r.status_code == 201, r.text
    v = r.json()["video"]
    assert v["youtube_video_id"] == YID and v["youtube_linked"] is True and v["source_type"] == "upload"
    assert v["title"] == "YouTube 上的標題"                     # 沒填標題時用 YouTube 的標題
    assert s["looked"] == [YID]

    # 處理完成時不會再排入自動上傳 YouTube（已經有 YouTube 影片）
    sql("UPDATE videos SET status = 'completed', completed_at = now() WHERE video_id = %s", (v["video_id"],))
    with __import__("psycopg").connect(settings.database_url, autocommit=True) as conn, conn.cursor() as cur:
        assert youtube.enqueue(cur, v["video_id"]) is False
    # 播放改用 YouTube
    play = client.get(f"/api/videos/{v['video_id']}/play", headers=s["t"]).json()
    assert play == {"type": "youtube", "youtube_id": YID}

    # 同課程重複加入同一支 YouTube 影片（換一個檔案）→ E4；別的課也不能另建一支
    r = upload(client, s, s["a"], media["b.mp4"], url=f"https://www.youtube.com/watch?v={YID}")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "youtube_duplicate"
    r = upload(client, s, s["b"], media["b.mp4"], url=YID)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "youtube_in_use"
    assert sql("SELECT count(*) FROM videos")[0][0] == 1

    # 刪除影片時不會去刪教師自己的 YouTube 影片
    r = client.delete(f"/api/videos/{v['video_id']}", headers=s["t"])
    assert r.status_code == 200 and r.json()["youtube_deletion_queued"] is False
    assert sql("SELECT count(*) FROM youtube_deletions")[0][0] == 0


def test_upload_with_bad_link_saves_nothing(client, sql, setup, media):
    s = setup
    r = upload(client, s, s["a"], media["a.mp4"], url="https://example.com/video")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "youtube_url_invalid"
    r = upload(client, s, s["a"], media["a.mp4"], url="https://youtu.be/notfound123")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "youtube_not_found"
    assert sql("SELECT count(*) FROM videos")[0][0] == 0


def test_typed_title_wins_and_duplicate_file_gets_link(client, sql, setup, media):
    s = setup
    # 先上傳沒有連結的檔案，再用同一個檔案＋連結加入另一門課：沿用既有影片並補上連結
    v = upload(client, s, s["a"], media["a.mp4"], title="自訂標題").json()["video"]
    assert v["youtube_video_id"] is None and v["youtube_linked"] is False
    r = upload(client, s, s["b"], media["a.mp4"], url=YID, title="不會用到")
    assert r.status_code == 201 and r.json()["duplicate"] is True
    v2 = r.json()["video"]
    assert v2["video_id"] == v["video_id"] and v2["title"] == "自訂標題"
    assert v2["youtube_video_id"] == YID and v2["youtube_linked"] is True


def test_duplicate_file_keeps_system_upload(client, sql, setup, media):
    """既有影片已排入或完成自動上傳：不改成教師的連結（避免兩支 YouTube 影片對不上）。"""
    s = setup
    v = upload(client, s, s["a"], media["a.mp4"]).json()["video"]
    sql("INSERT INTO youtube_uploads (video_id, status) VALUES (%s, 'pending')", (v["video_id"],))
    v2 = upload(client, s, s["b"], media["a.mp4"], url=YID).json()["video"]
    assert v2["youtube_video_id"] is None
