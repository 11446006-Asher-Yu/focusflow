"""多影片批次上傳（手冊 FR-09）：建立批次、逐檔上傳、部分失敗不回滾、狀態推導、重試。需要 ffmpeg。"""
import shutil
import subprocess

import pytest

from app.routers.video_batches import batch_status

needs_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 ffmpeg")


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    if shutil.which("ffmpeg") is None:
        pytest.skip("需要 ffmpeg")
    d = tmp_path_factory.mktemp("batch-media")
    base = ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=green:s=160x120:d=2"]
    files = {}
    for name, freq in (("a.mp4", 440), ("b.mp4", 660)):
        files[name] = d / name
        subprocess.run(base + ["-f", "lavfi", "-i", f"sine=frequency={freq}:duration=2", "-shortest",
                               str(files[name])], check=True)
    files["silent.mp4"] = d / "silent.mp4"
    subprocess.run(base + [str(files["silent.mp4"])], check=True)
    files["fake.mp4"] = d / "fake.mp4"
    files["fake.mp4"].write_bytes(b"not a video")
    return files


@pytest.fixture
def course(client, auth):
    t = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "批次課"}, headers=t).json()["course"]["course_id"]
    return {"t": t, "cid": cid}


def create(client, course, names, **kw):
    return client.post(f"/api/courses/{course['cid']}/video-batches", headers=course["t"],
                       json={"files": [{"name": n} for n in names], **kw})


def send(client, course, batch_id, n, path, title=""):
    with open(path, "rb") as f:
        return client.post(f"/api/video-batches/{batch_id}/items/{n}", headers=course["t"],
                           files={"file": (path.name, f, "video/mp4")}, data={"title": title})


def test_batch_status_rules():
    assert batch_status(["waiting", "completed"]) == "creating"
    assert batch_status(["processing", "failed"]) == "processing"
    assert batch_status(["completed", "completed"]) == "completed"
    assert batch_status(["failed", "failed"]) == "failed"
    assert batch_status(["completed", "failed"]) == "partial"
    assert batch_status(["completed", "removed"]) == "completed"
    assert batch_status(["removed"]) == "completed"


def test_create_limits_and_permissions(client, auth, course):
    assert create(client, course, []).json()["detail"]["code"] == "video_batch_limit_exceeded"
    assert create(client, course, [f"{i}.mp4" for i in range(11)]).json()["detail"]["code"] == "video_batch_limit_exceeded"
    assert create(client, course, ["a.mp4"], speech_language="jp").status_code == 400
    other = auth("t2@example.com", "teacher")
    r = client.post(f"/api/courses/{course['cid']}/video-batches", headers=other, json={"files": [{"name": "a.mp4"}]})
    assert r.status_code == 404
    r = create(client, course, ["C:\\fake\\path\\第一講.mp4", "b.mp4"], speech_language="en")
    assert r.status_code == 201
    b = r.json()["batch"]
    assert b["status"] == "creating" and b["speech_language"] == "en"
    assert [(i["item_no"], i["original_name"], i["state"]) for i in b["items"]] == \
        [(1, "第一講.mp4", "waiting"), (2, "b.mp4", "waiting")]
    assert client.get(f"/api/video-batches/{b['batch_id']}", headers=other).status_code == 404


@needs_ffmpeg
def test_partial_failure_keeps_successes(client, sql, course, media):
    b = create(client, course, ["a.mp4", "silent.mp4", "fake.mp4", "a.mp4"], speech_language="en").json()["batch"]
    bid = b["batch_id"]
    r = send(client, course, bid, 1, media["a.mp4"], title="第一講")
    assert r.status_code == 200
    item = r.json()["batch"]["items"][0]
    assert item["upload_status"] == "uploaded" and item["state"] == "processing" and item["title"] == "第一講"
    assert r.json()["batch"]["status"] == "creating"                       # 還有檔案沒傳

    assert send(client, course, bid, 2, media["silent.mp4"]).json()["batch"]["items"][1]["error_message"] \
        == "影片沒有聲音，無法產生逐字稿"
    assert send(client, course, bid, 3, media["fake.mp4"]).json()["batch"]["items"][2]["upload_status"] == "failed"
    r = send(client, course, bid, 4, media["a.mp4"])                        # 同一個檔案又出現
    last = r.json()["batch"]["items"][3]
    assert last["upload_status"] == "duplicate" and last["error_message"] == "這支影片已經在本課程中"

    b = r.json()["batch"]
    assert b["status"] == "processing" and b["counts"] == {"processing": 2, "failed": 2}
    assert sql("SELECT count(*), min(speech_language) FROM videos") == [(1, "en")]    # 成功的保留、語言沿用批次
    assert send(client, course, bid, 1, media["b.mp4"]).status_code == 409             # 已上傳過的項目
    assert send(client, course, bid, 9, media["b.mp4"]).status_code == 404

    # 影片處理完成 → 批次 partial
    sql("UPDATE videos SET status = 'completed', completed_at = now()")
    b = client.get(f"/api/video-batches/{bid}", headers=course["t"]).json()["batch"]
    assert b["status"] == "partial" and b["retryable"] == 0
    assert client.post(f"/api/video-batches/{bid}/retry", headers=course["t"]).json()["detail"]["code"] \
        == "video_batch_nothing_to_retry"


@needs_ffmpeg
def test_retry_failed_videos_and_list(client, sql, course, media):
    b = create(client, course, ["a.mp4", "b.mp4"]).json()["batch"]
    bid = b["batch_id"]
    send(client, course, bid, 1, media["a.mp4"])
    send(client, course, bid, 2, media["b.mp4"])
    sql("UPDATE videos SET status = 'failed', error_message = '語音辨識失敗', failed_at = now()")
    b = client.get(f"/api/video-batches/{bid}", headers=course["t"]).json()["batch"]
    assert b["status"] == "failed" and b["retryable"] == 2
    assert b["items"][0]["error_message"] == "語音辨識失敗"

    r = client.post(f"/api/video-batches/{bid}/retry", headers=course["t"])
    assert r.json()["requeued"] == 2 and r.json()["batch"]["status"] == "processing"
    assert sql("SELECT DISTINCT status FROM videos") == [("queued",)]

    # 影片被刪除：該項目為 removed，不影響批次結果
    vid = b["items"][0]["video_id"]
    sql("UPDATE videos SET status = 'completed', completed_at = now()")
    sql("DELETE FROM videos WHERE video_id = %s", (vid,))
    lst = client.get(f"/api/courses/{course['cid']}/video-batches", headers=course["t"]).json()["batches"]
    assert len(lst) == 1 and lst[0]["status"] == "completed"
    assert [i["state"] for i in lst[0]["items"]] == ["removed", "completed"]


def test_stale_pending_items_become_failed(client, sql, course):
    b = create(client, course, ["a.mp4", "b.mp4"]).json()["batch"]
    sql("UPDATE video_batches SET created_at = now() - interval '3 hours'")
    b = client.get(f"/api/video-batches/{b['batch_id']}", headers=course["t"]).json()["batch"]
    assert b["status"] == "failed"
    assert "上傳未完成" in b["items"][0]["error_message"]
