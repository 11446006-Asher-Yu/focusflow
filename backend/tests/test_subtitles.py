"""字幕優先（v0.15）：字幕檔與字幕軌解析、燒在畫面上的字幕、worker 選擇來源、上傳字幕檔與改用語音辨識。"""
import json
import shutil
import subprocess

import pytest

from app import worker
from app.config import settings
from app.db import pool
from app.pipeline import PipelineError, burned, subtitles
from app.pipeline.chunking import Sentence

needs_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 ffmpeg")

SRT = """1
00:00:01,000 --> 00:00:03,500
<i>今天介紹</i>正規化

2
00:00:03,500 --> 00:00:05,000
今天介紹正規化

3
01:00:06,000 --> 01:00:08,000
{\\an8}第一正規化：欄位不可再分割
"""

VTT = """WEBVTT
Kind: captions

00:00.000 --> 00:02.000 align:start position:0%
what is a foreign key

00:02.000 --> 00:04.000
what is a foreign key
it points to another table

00:04.000 --> 00:06.000
it points to another table
and keeps data consistent
"""


# ---------------------------------------------------------------- 字幕檔

def test_parse_srt_strips_tags_and_merges_repeats():
    s = subtitles.parse_subtitle_text(SRT)
    assert [(x.start, x.end, x.text) for x in s] == [
        (1.0, 5.0, "今天介紹正規化"),                       # 相同字幕接續 → 合併
        (3606.0, 3608.0, "第一正規化：欄位不可再分割")]     # 含小時、去掉 ASS 標記


def test_parse_vtt_rolling_captions_keep_each_line_once():
    s = subtitles.parse_subtitle_text(VTT)
    assert [x.text for x in s] == ["what is a foreign key", "it points to another table",
                                   "and keeps data consistent"]
    assert s[0].start == 0.0 and s[2].end == 6.0


def test_usable_needs_enough_text():
    short = [Sentence(0, 1, "片頭")]
    assert not subtitles.usable(short)
    assert subtitles.usable([Sentence(i, i + 1, "這是一段足夠長的字幕內容") for i in range(3)])


def test_read_subtitle_file_big5_and_invalid(tmp_path):
    p = tmp_path / "a.srt"
    p.write_bytes("1\n00:00:01,000 --> 00:00:02,000\n資料庫\n".encode("big5"))
    assert subtitles.read_subtitle_file(p)[0].text == "資料庫"


def test_pick_track_prefers_language():
    tracks = [{"index": 2, "codec": "subrip", "language": "eng"},
              {"index": 3, "codec": "subrip", "language": "chi"}]
    assert subtitles.pick_track(tracks, "zh")["index"] == 3
    assert subtitles.pick_track(tracks, "en")["index"] == 2
    assert subtitles.pick_track([{"index": 4, "codec": "ass", "language": ""}], "zh")["index"] == 4
    assert subtitles.pick_track([], "zh") is None


@needs_ffmpeg
def test_from_tracks_reads_embedded_subtitle(tmp_path):
    srt = tmp_path / "s.srt"
    srt.write_text(SRT.replace("01:00:06", "00:00:06").replace("01:00:08", "00:00:08"), encoding="utf-8")
    src = tmp_path / "v.mkv"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x120:d=9",
                    "-i", str(srt), "-map", "0:v", "-map", "1:s", "-c:s", "srt",
                    "-metadata:s:s:0", "language=chi", str(src)], check=True)
    assert subtitles.text_tracks(src)[0]["language"] == "chi"
    s = subtitles.from_tracks(src, tmp_path, "zh")
    assert [x.text for x in s] == ["今天介紹正規化", "第一正規化：欄位不可再分割"]
    plain = tmp_path / "plain.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=160x120:d=1", str(plain)],
                   check=True)
    assert subtitles.from_tracks(plain, tmp_path, "zh") == []


# ---------------------------------------------------------------- 燒在畫面上的字幕

def reply(items, tokens=100):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps({"items": items}, ensure_ascii=False)}]}}],
            "usageMetadata": {"promptTokenCount": tokens, "candidatesTokenCount": 10}}


def test_parse_batch_maps_numbers_and_ignores_extra():
    texts, tokens = burned.parse_batch(reply([{"n": 2, "text": " 第二句 "}, {"n": 1, "text": "第一句"},
                                              {"n": 9, "text": "多的"}]), 3)
    assert texts == ["第一句", "第二句", ""] and tokens == 110
    with pytest.raises(PipelineError):
        burned.parse_batch({"candidates": []}, 2)


def test_build_sentences_merges_consecutive_same_text():
    frames = [(0.0, ""), (1.0, "大家好"), (2.0, "大家好。"), (3.0, "今天講外鍵"), (4.0, ""), (5.0, "今天講外鍵")]
    s = burned.build_sentences(frames, 1.0)
    assert [(x.start, x.end, x.text) for x in s] == [(1.0, 3.0, "大家好"), (3.0, 4.0, "今天講外鍵"),
                                                     (5.0, 6.0, "今天講外鍵")]


def test_extract_burned_probe_then_reads_all(tmp_path, monkeypatch):
    strips = []
    for i in range(10):
        p = tmp_path / f"strip_{i:05d}.jpg"
        p.write_bytes(b"img")
        strips.append((float(i), p))
    monkeypatch.setattr(settings, "gemini_api_key", "k")
    monkeypatch.setattr(settings, "burned_batch_size", 4)
    monkeypatch.setattr(burned, "extract_strips", lambda *a: strips)
    calls = []

    def fake_read(client, images):
        calls.append(len(images))
        return [f"第{len(calls)}批字幕" for _ in images], 50
    monkeypatch.setattr(burned, "read_batch", fake_read)
    s = burned.extract_burned(tmp_path / "v.mp4", tmp_path, 10.0)
    assert calls[0] == 8 and calls[1:] == [4, 4, 2]            # 先抽 8 張判斷，再每 4 張一批
    assert [x.text for x in s] == ["第2批字幕", "第3批字幕", "第4批字幕"]

    calls.clear()
    monkeypatch.setattr(burned, "read_batch", lambda c, imgs: (calls.append(1) or ["", "", "台標", "", "", "", "", ""], 5))
    assert burned.extract_burned(tmp_path / "v.mp4", tmp_path, 10.0) == []     # 只有 1 張有字 → 沒有字幕
    assert len(calls) == 1


# ---------------------------------------------------------------- worker 選擇來源

@pytest.fixture
def queued(client, auth, sql, tmp_path, monkeypatch):
    from app.pipeline import stt
    t = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "課"}, headers=t).json()["course"]["course_id"]
    f = tmp_path / "v.mp4"
    f.write_bytes(b"video")
    sub = tmp_path / "v.srt"
    sub.write_text(SRT, encoding="utf-8")
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status,
                                     subtitle_path)
                 SELECT user_id, '第一講', 'upload', %s, %s, 120, 'queued', %s FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(f), "e" * 64, str(sub)))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    calls = {"stt": 0}
    monkeypatch.setattr(stt, "extract_audio", lambda *a: None)

    def fake_transcribe(wav, lang):
        calls["stt"] += 1
        return [Sentence(0.0, 30.0, "語音辨識的內容")]
    monkeypatch.setattr(stt, "transcribe", fake_transcribe)
    monkeypatch.setattr(worker, "embed_texts",
                        lambda texts: [[1.0] + [0.0] * (settings.embedding_dim - 1) for _ in texts])
    return {"t": t, "cid": cid, "vid": vid, "calls": calls, "sub": sub}


def run_worker():
    with pool.connection() as conn:
        conn.autocommit = True
        worker.process(conn, worker.claim(conn))


def test_worker_uses_uploaded_subtitle_file(client, sql, queued):
    queued["sub"].write_text(SRT + "\n4\n01:00:09,000 --> 01:00:12,000\n第二正規化：消除部分相依\n", encoding="utf-8")
    run_worker()
    assert queued["calls"]["stt"] == 0                                         # 有字幕就不做語音辨識
    assert sql("SELECT status, transcript_source FROM videos WHERE video_id = %s", (queued["vid"],))[0] == \
        ("completed", "file")
    text = "".join(r[0] for r in sql("SELECT text FROM segments WHERE video_id = %s ORDER BY seq", (queued["vid"],)))
    assert "第一正規化" in text and "第二正規化" in text


def test_worker_falls_back_to_speech_and_mode_switch(client, sql, queued, monkeypatch):
    queued["sub"].write_text("1\n00:00:01,000 --> 00:00:02,000\n片頭\n", encoding="utf-8")   # 太少 → 不可用
    run_worker()
    assert queued["calls"]["stt"] == 1
    assert sql("SELECT transcript_source FROM videos WHERE video_id = %s", (queued["vid"],))[0][0] == "speech"

    # 字幕可用，但教師選「一律語音辨識」
    queued["sub"].write_text(SRT + "\n4\n01:00:09,000 --> 01:00:12,000\n第二正規化：消除部分相依\n", encoding="utf-8")
    r = client.patch(f"/api/videos/{queued['vid']}", json={"transcript_mode": "speech"}, headers=queued["t"])
    assert r.status_code == 200 and r.json()["transcript_mode"] == "speech"
    run_worker()
    assert queued["calls"]["stt"] == 2
    assert sql("SELECT transcript_mode, transcript_source FROM videos WHERE video_id = %s",
               (queued["vid"],))[0] == ("speech", "speech")
    r = client.patch(f"/api/videos/{queued['vid']}", json={"transcript_mode": "auto"}, headers=queued["t"])
    run_worker()
    assert queued["calls"]["stt"] == 2
    assert sql("SELECT transcript_source FROM videos WHERE video_id = %s", (queued["vid"],))[0][0] == "file"
    assert client.patch(f"/api/videos/{queued['vid']}", json={"transcript_mode": "x"},
                        headers=queued["t"]).status_code == 400


def test_worker_uses_burned_subtitles(client, sql, queued, monkeypatch):
    sql("UPDATE videos SET subtitle_path = NULL WHERE video_id = %s", (queued["vid"],))
    monkeypatch.setattr(settings, "burned_subtitles_enabled", True)
    monkeypatch.setattr(burned, "extract_burned", lambda src, workdir, duration: [
        Sentence(0, 2, "大家好"), Sentence(2, 4, "今天講外鍵的觀念"), Sentence(4, 6, "外鍵指向另一張表的主鍵")])
    run_worker()
    assert queued["calls"]["stt"] == 0
    assert sql("SELECT transcript_source FROM videos WHERE video_id = %s", (queued["vid"],))[0][0] == "burned"

    def boom(*a):
        raise PipelineError("burned_failed", "畫面字幕辨識服務暫時無法使用")
    monkeypatch.setattr(burned, "extract_burned", boom)
    client.patch(f"/api/videos/{queued['vid']}", json={"speech_language": "zh"}, headers=queued["t"])
    run_worker()                                                               # 字幕失敗 → 改做語音辨識，不讓影片失敗
    assert queued["calls"]["stt"] == 1
    assert sql("SELECT status, transcript_source FROM videos WHERE video_id = %s", (queued["vid"],))[0] == \
        ("completed", "speech")


# ---------------------------------------------------------------- 上傳字幕檔

@needs_ffmpeg
def test_upload_with_subtitle_file(client, auth, sql, tmp_path):
    t = auth("t@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "課"}, headers=t).json()["course"]["course_id"]
    src = tmp_path / "a.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x120:d=2",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-shortest", str(src)], check=True)

    def up(name, content, path=src):
        with open(path, "rb") as f:
            return client.post(f"/api/courses/{cid}/videos", headers=t, data={"title": "第一講"},
                               files={"file": (path.name, f, "video/mp4"),
                                      "subtitle": (name, content.encode("utf-8"), "text/plain")})

    assert up("a.txt", SRT).json()["detail"]["code"] == "subtitle_invalid"
    assert up("a.srt", "沒有時間的文字").json()["detail"]["code"] == "subtitle_invalid"
    r = up("a.srt", SRT)
    assert r.status_code == 201
    v = r.json()["video"]
    assert v["has_subtitle_file"] is True and v["transcript_mode"] == "auto" and v["transcript_source"] is None
    path = sql("SELECT subtitle_path FROM videos WHERE video_id = %s", (v["video_id"],))[0][0]
    assert path.endswith(".srt")
    sql("UPDATE videos SET status = 'failed' WHERE video_id = %s", (v["video_id"],))
    assert client.delete(f"/api/videos/{v['video_id']}", headers=t).status_code == 200
    from pathlib import Path
    assert not Path(path).exists()                                             # 刪影片時字幕檔一起刪
