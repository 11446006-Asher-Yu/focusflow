"""課程權限、影片上傳與 worker 流程。上傳測試需要 ffmpeg／ffprobe（主機上有，Windows 本機可能沒有）。"""
import shutil
import subprocess

import pytest

from app import worker
from app.config import settings
from app.db import pool
from app.pipeline import PipelineError
from app.pipeline.chunking import Sentence

needs_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 ffmpeg")


def create_course(client, headers, title="資料庫管理"):
    r = client.post("/api/courses", json={"title": title, "description": "測試"}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["course"]["course_id"]


# ---------------- 課程權限

def test_course_permissions(client, auth, sql):
    t1 = auth("t1@example.com", "teacher")
    t2 = auth("t2@example.com", "teacher")
    st = auth("s@example.com", "student")
    admin = auth("a@example.com", "admin")

    cid = create_course(client, t1)
    assert client.post("/api/courses", json={"title": "x"}, headers=st).status_code == 403
    assert client.get(f"/api/courses/{cid}", headers=t2).status_code == 404       # 別人的課看不到
    assert client.get(f"/api/courses/{cid}", headers=admin).status_code == 200
    assert [c["course_id"] for c in client.get("/api/courses", headers=t1).json()["courses"]] == [cid]
    assert client.get("/api/courses", headers=t2).json()["courses"] == []

    # 學生：有效修課且已發布才看得到
    assert client.get(f"/api/courses/{cid}", headers=st).status_code == 404
    sql("INSERT INTO enrollments (course_id, student_id) SELECT %s, user_id FROM users WHERE email = 's@example.com'",
        (cid,))
    assert client.get(f"/api/courses/{cid}", headers=st).status_code == 404       # 仍是草稿
    r = client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=t1)
    assert r.json()["course"]["status"] == "published"
    assert client.get(f"/api/courses/{cid}", headers=st).status_code == 200
    assert client.patch(f"/api/courses/{cid}", json={"title": "改名"}, headers=t2).status_code == 404


def test_admin_must_choose_teacher(client, auth):
    admin = auth("a@example.com", "admin")
    assert client.post("/api/courses", json={"title": "x"}, headers=admin).status_code == 400


# ---------------- 上傳

@pytest.fixture(scope="module")
def sample_video(tmp_path_factory):
    if shutil.which("ffmpeg") is None:
        pytest.skip("需要 ffmpeg")
    d = tmp_path_factory.mktemp("media")
    with_audio, silent = d / "a.mp4", d / "silent.mp4"
    base = ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x120:d=2"]
    subprocess.run(base + ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-shortest", str(with_audio)],
                   check=True)
    subprocess.run(base + [str(silent)], check=True)
    return with_audio, silent


def upload(client, headers, cid, path, title="第一講"):
    with open(path, "rb") as f:
        return client.post(f"/api/courses/{cid}/videos", headers=headers,
                           files={"file": (path.name, f, "video/mp4")}, data={"title": title})


@needs_ffmpeg
def test_upload_queue_duplicate_and_rejects(client, auth, sql, sample_video, tmp_path):
    with_audio, silent = sample_video
    t1 = auth("t1@example.com", "teacher")
    t2 = auth("t2@example.com", "teacher")
    c1, c2 = create_course(client, t1), create_course(client, t1, "另一門課")

    r = upload(client, t1, c1, with_audio)
    assert r.status_code == 201, r.text
    v = r.json()["video"]
    assert v["status"] == "queued" and not r.json()["duplicate"] and float(v["duration_sec"]) > 1

    # 同一個檔案傳到另一門課：不重複處理，只掛載
    r = upload(client, t1, c2, with_audio, title="別的名字")
    assert r.json()["duplicate"] and r.json()["video"]["video_id"] == v["video_id"]
    assert sql("SELECT count(*) FROM videos") == [(1,)]
    assert sql("SELECT count(*) FROM course_videos") == [(2,)]

    assert upload(client, t2, c1, with_audio).status_code == 404                  # 別人的課
    assert upload(client, t1, c1, silent).json()["detail"]["code"] == "no_audio"
    fake = tmp_path / "fake.mp4"
    fake.write_bytes(b"not a video at all")
    assert upload(client, t1, c1, fake).json()["detail"]["code"] == "not_video"
    txt = tmp_path / "notes.txt"
    txt.write_text("hi")
    assert upload(client, t1, c1, txt).json()["detail"]["code"] == "not_video"
    assert sql("SELECT count(*) FROM videos") == [(1,)]


# ---------------- worker

@needs_ffmpeg
def test_worker_transcribes_then_waits_for_key_then_completes(client, auth, sql, sample_video, monkeypatch):
    from app.pipeline import stt
    t1 = auth("t1@example.com", "teacher")
    cid = create_course(client, t1)
    vid = upload(client, t1, cid, sample_video[0]).json()["video"]["video_id"]

    calls = {"stt": 0}

    def fake_transcribe(wav):
        calls["stt"] += 1
        assert wav.exists() and wav.stat().st_size > 0          # 真的有用 ffmpeg 抽出音訊
        return [Sentence(0.0, 1.0, "資料庫正規化"), Sentence(1.0, 2.0, "第三正規化")]
    monkeypatch.setattr(stt, "transcribe", fake_transcribe)

    with pool.connection() as conn:
        conn.autocommit = True
        # 1) 沒有金鑰：逐字稿保存、狀態 failed、可重試
        worker.process(conn, worker.claim(conn))
    row = sql("SELECT status, error_code, attempt_count FROM videos WHERE video_id = %s", (vid,))[0]
    assert row == ("failed", "embedding_unconfigured", 1)
    assert sql("SELECT seq, text FROM segments ORDER BY seq") == [(0, "資料庫正規化第三正規化")]

    seg = client.get(f"/api/videos/{vid}/segments", headers=t1).json()["segments"]
    assert seg[0]["embedded"] is False

    # 2) 設好金鑰後重試：跳過語音辨識，只做向量化
    assert client.post(f"/api/videos/{vid}/retry", headers=t1).json() == {"status": "queued"}
    assert client.post(f"/api/videos/{vid}/retry", headers=t1).status_code == 409   # 已在佇列
    monkeypatch.setattr(worker, "embed_texts",
                        lambda texts: [[1.0] + [0.0] * (settings.embedding_dim - 1) for _ in texts])
    with pool.connection() as conn:
        conn.autocommit = True
        worker.process(conn, worker.claim(conn))
    assert calls["stt"] == 1
    assert sql("SELECT status, attempt_count FROM videos") == [("completed", 2)]
    assert sql("SELECT embedding IS NOT NULL, embedding_model FROM segments") == [(True, worker.EMBEDDING_RULE)]

    vids = client.get(f"/api/courses/{cid}/videos", headers=t1).json()["videos"]
    assert vids[0]["segment_count"] == 1 and vids[0]["embedded_count"] == 1


@needs_ffmpeg
def test_worker_no_speech_and_claim_skip_locked(client, auth, sql, sample_video, monkeypatch):
    from app.pipeline import stt
    t1 = auth("t1@example.com", "teacher")
    cid = create_course(client, t1)
    upload(client, t1, cid, sample_video[0])
    monkeypatch.setattr(stt, "transcribe", lambda wav: [])

    with pool.connection() as a, pool.connection() as b:
        a.autocommit = b.autocommit = True
        with a.transaction():
            a.execute("SELECT video_id FROM videos FOR UPDATE")   # 模擬另一個 worker 正在認領
            assert worker.claim(b) is None                        # SKIP LOCKED：不等待、不重複認領
        video = worker.claim(b)
        worker.process(b, video)
    assert sql("SELECT status, error_code FROM videos") == [("failed", "no_speech")]


def test_embedding_requires_key():
    from app.pipeline.embedding import embed_texts
    with pytest.raises(PipelineError) as e:
        embed_texts(["x"])
    assert e.value.code == "embedding_unconfigured"
