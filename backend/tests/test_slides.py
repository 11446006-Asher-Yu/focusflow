"""投影片文字擷取（v0.12）：畫面切換擷取、Gemini 回傳解析、片段合併、worker 流程、重新擷取與問答引用來源。"""
import json
import shutil
import subprocess

import pytest

from app import worker
from app.config import settings
from app.db import pool
from app.pipeline import PipelineError, slides
from app.pipeline.chunking import Sentence
from app.pipeline.generation import Evidence, build_prompt

needs_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 ffmpeg")


def gemini_reply(obj, tokens=300):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj, ensure_ascii=False)}]}}],
            "usageMetadata": {"promptTokenCount": tokens, "candidatesTokenCount": 20}}


# ---------------------------------------------------------------- 單元

def test_parse_frame():
    assert slides.parse_frame(gemini_reply({"is_slide": True, "text": " 第三正規化\n- 移除遞移相依 "})) == \
        (True, "第三正規化\n- 移除遞移相依", 320)
    assert slides.parse_frame(gemini_reply({"is_slide": False, "text": ""}))[0] is False
    assert slides.parse_frame(gemini_reply({"is_slide": True, "text": "   "}))[0] is False   # 沒文字不算
    with pytest.raises(PipelineError):
        slides.parse_frame({"candidates": []})


def test_build_chunks_merges_and_ends_at_next_change():
    frames = [(0.0, False, ""),                       # 開場講者畫面
              (5.0, True, "第一章 資料庫"),
              (40.0, True, "第一章  資料庫"),          # 同一張投影片（只差空白）被判為切換 → 合併
              (60.0, False, ""),                      # 切回講者 → 上一張投影片到 60 秒結束
              (90.0, True, "第二章 正規化")]
    chunks = slides.build_chunks(frames, duration=120.0)
    assert [(c.start, c.end, c.text) for c in chunks] == [(5.0, 60.0, "第一章 資料庫"), (90.0, 120.0, "第二章 正規化")]
    assert chunks[0].language == "zh"
    assert slides.build_chunks([(3.0, True, "x")], duration=3.0)[0].end == 4.0   # end 一定大於 start


@needs_ffmpeg
def test_extract_frames_on_scene_change(tmp_path):
    """紅 → 藍兩個畫面：第一個畫面一定保留，切換時再擷取一張，時間約在 2 秒。"""
    src = tmp_path / "v.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x240:d=2",
                    "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=2",
                    "-filter_complex", "[0][1]concat=n=2:v=1[v]", "-map", "[v]", "-g", "12", str(src)], check=True)
    frames = slides.extract_frames(src, tmp_path / "frames", 4.0)
    assert len(frames) == 2 and frames[0].time == 0.0 and 1.5 <= frames[1].time <= 2.5
    assert all(f.path.exists() and f.path.stat().st_size > 0 for f in frames)


def test_prompt_marks_slide_evidence():
    p = build_prompt("什麼是正規化", [Evidence(1, "第一講", 0, 5, "老師說"), Evidence(2, "第一講", 5, 9, "投影片字", "slide")], [])
    assert "[1]（第一講 00:00–00:05）老師說" in p and "[2]（第一講 00:05–00:09，投影片）投影片字" in p


# ---------------------------------------------------------------- worker 與 API

@pytest.fixture
def video(client, auth, sql, tmp_path, monkeypatch):
    """一支已上傳、等待處理的影片；語音辨識與向量化以假函式代替，投影片擷取開啟。"""
    from app.pipeline import stt
    t = auth("t@example.com", "teacher")
    s = auth("s@example.com", "student")
    cid = client.post("/api/courses", json={"title": "課"}, headers=t).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=t)
    client.post(f"/api/courses/{cid}/enrollments", json={"email": "s@example.com"}, headers=t)
    f = tmp_path / "v.mp4"
    f.write_bytes(b"video")
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第一講', 'upload', %s, %s, 120, 'queued' FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(f), "c" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))

    calls = {"stt": 0, "slides": 0, "embedded": []}
    monkeypatch.setattr(stt, "extract_audio", lambda *a: None)

    def fake_transcribe(wav, lang):
        calls["stt"] += 1
        return [Sentence(0.0, 30.0, "今天介紹正規化")]
    monkeypatch.setattr(stt, "transcribe", fake_transcribe)

    def fake_slides(src, workdir, duration):
        calls["slides"] += 1
        if calls.get("fail"):
            raise PipelineError("slides_failed", "投影片文字辨識服務暫時無法使用")
        return [slides.SlideChunk(5.0, 60.0, "第三正規化：移除遞移相依", "zh")]
    monkeypatch.setattr(slides, "extract_slides", fake_slides)

    def fake_embed(texts):
        calls["embedded"].extend(texts)
        return [[1.0] + [0.0] * (settings.embedding_dim - 1) for _ in texts]
    monkeypatch.setattr(worker, "embed_texts", fake_embed)
    monkeypatch.setattr(settings, "slides_enabled", True)
    return {"t": t, "s": s, "cid": cid, "vid": vid, "calls": calls}


def run_worker():
    with pool.connection() as conn:
        conn.autocommit = True
        worker.process(conn, worker.claim(conn))


def test_worker_adds_slide_segments(client, sql, video):
    run_worker()
    v, calls = video, video["calls"]
    assert sql("SELECT status, slides_status FROM videos") == [("completed", "done")]
    assert sql("SELECT seq, source, text FROM segments ORDER BY seq") == [
        (0, "speech", "今天介紹正規化"), (1, "slide", "第三正規化：移除遞移相依")]
    assert any("投影片：第三正規化" in t for t in calls["embedded"])          # 向量化時標示來源
    row = client.get(f"/api/courses/{v['cid']}/videos", headers=v["t"]).json()["videos"][0]
    assert row["slide_count"] == 1 and row["slides_status"] == "done"
    segs = client.get(f"/api/videos/{v['vid']}/segments", headers=v["t"]).json()["segments"]
    assert [s["source"] for s in segs] == ["speech", "slide"]                    # 依時間排列
    notified = sql("SELECT count(*) FROM notifications")[0][0]

    # 重新擷取：不重跑語音辨識、不重複通知；舊投影片片段換成新的
    assert client.post(f"/api/videos/{v['vid']}/slides", headers=v["s"]).status_code in (403, 404)
    assert client.post(f"/api/videos/{v['vid']}/slides", headers=v["t"]).json() == {"status": "queued"}
    assert client.post(f"/api/videos/{v['vid']}/slides", headers=v["t"]).status_code == 409   # 已在佇列
    run_worker()
    assert calls["stt"] == 1 and calls["slides"] == 2
    assert sql("SELECT count(*) FROM segments WHERE source = 'slide'")[0][0] == 1
    assert sql("SELECT count(*) FROM notifications")[0][0] == notified


def test_slide_failure_does_not_fail_video(client, sql, video):
    video["calls"]["fail"] = True
    run_worker()
    assert sql("SELECT status, slides_status, slides_error FROM videos") == [
        ("completed", "failed", "投影片文字辨識服務暫時無法使用")]
    assert sql("SELECT source FROM segments") == [("speech",)]


def test_slides_disabled_skips_step(client, sql, video, monkeypatch):
    monkeypatch.setattr(settings, "slides_enabled", False)
    run_worker()
    assert video["calls"]["slides"] == 0
    assert sql("SELECT status, slides_status FROM videos") == [("completed", None)]
    assert client.post(f"/api/videos/{video['vid']}/slides", headers=video["t"]).status_code == 409


def test_answer_cites_slide_source(client, sql, video, monkeypatch):
    """問答引用投影片片段時，來源標示 slide（網頁回傳與 LINE 文字都看得到）。"""
    from app import qa
    from app.line import bot
    from app.pipeline.generation import Answer
    run_worker()
    monkeypatch.setattr(qa, "embed_texts", lambda texts: [[1.0] + [0.0] * (settings.embedding_dim - 1) for _ in texts])
    seen = {}

    def gen(question, evidences, history):
        seen["sources"] = [e.source for e in evidences]
        n = next(e.number for e in evidences if e.source == "slide")
        return Answer("第三正規化要移除遞移相依。", [n], False)
    monkeypatch.setattr(qa, "generate_answer", gen)
    r = client.post(f"/api/courses/{video['cid']}/questions", headers=video["s"], json={"question": "什麼是第三正規化"})
    q = r.json()["question"]
    assert sorted(seen["sources"]) == ["slide", "speech"]
    assert [s["source"] for s in q["sources"]] == ["slide"]
    monkeypatch.setattr(settings, "public_base_url", "https://ff.example")
    assert "（投影片）" in bot.format_answer(q)
