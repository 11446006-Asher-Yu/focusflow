"""字幕優先（v0.15）：影片有字幕時直接用字幕當逐字稿，不做語音辨識。

手冊沒有這一步，使用者 2026-12-12 要求。來源依序：
1. 教師上傳的字幕檔（.srt／.vtt）
2. 影片檔內的文字字幕軌（mkv、mp4 等可開關的字幕；SubRip、ASS、mov_text、WebVTT）
3. 燒在畫面上的字幕（pipeline/burned.py，用 Gemini 讀畫面下方的文字）
都沒有（或內容太少）才做語音辨識。字幕會轉成台灣正體、整理標點，再照語音逐字稿的規則切片段。
"""
import json
import logging
import re
import subprocess
from pathlib import Path

from . import PipelineError
from .chunking import Sentence

log = logging.getLogger(__name__)

SUBTITLE_EXT = {".srt", ".vtt"}
MAX_SUBTITLE_BYTES = 2 * 1024 * 1024
MIN_SENTENCES = 3            # 字幕少於 3 句或 20 個字視為不可用（可能只是片頭字卡），改用下一種來源
MIN_CHARS = 20

# 影片語言（videos.speech_language）→ 字幕軌語言標籤的偏好（ISO 639-1／639-2）
TRACK_LANGS = {
    "zh": {"zh", "chi", "zho", "cmn", "yue", "chs", "cht"},
    "en": {"en", "eng"},
    "mixed": {"zh", "chi", "zho", "cmn", "yue", "chs", "cht", "en", "eng"},
}
TEXT_CODECS = {"subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text"}

_TIME = re.compile(
    r"(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})")
_TAG = re.compile(r"<[^>]*>|\{\\[^}]*\}")


def _secs(h, m, s, ms) -> float:
    return int(h or 0) * 3600 + int(m) * 60 + int(s) + int(ms.ljust(3, "0")) / 1000


def parse_subtitle_text(text: str) -> list[Sentence]:
    """解析 SRT 或 WebVTT。去掉格式標記；YouTube 自動字幕那種逐行捲動、重複出現的行只保留一次；
    連續相同文字的字幕合併成一句。"""
    text = text.replace("﻿", "").replace("\r\n", "\n").replace("\r", "\n")
    sentences: list[Sentence] = []
    prev_lines: list[str] = []
    for block in re.split(r"\n\s*\n", text):
        lines = block.strip().split("\n")
        idx = next((i for i, line in enumerate(lines) if _TIME.search(line)), None)
        if idx is None:
            continue                                   # WEBVTT 標頭、NOTE、STYLE 或序號
        t = _TIME.search(lines[idx]).groups()
        start, end = _secs(*t[:4]), _secs(*t[4:])
        body = []
        for line in lines[idx + 1:]:
            line = _TAG.sub("", line).replace("&nbsp;", " ").replace("&amp;", "&").strip()
            line = line.replace("\\N", " ").replace("\\n", " ")
            if line and line not in prev_lines and line not in body:   # 捲動字幕：上一則已出現的行不重複
                body.append(line)
        prev_lines = [_TAG.sub("", line).strip() for line in lines[idx + 1:]]
        content = " ".join(body).strip()
        last = sentences[-1] if sentences else None
        if end <= start:
            continue
        if not content:
            if last and any(prev_lines) and start - last.end < 1.0:
                last.end = max(last.end, end)          # 整則都是上一則的重複：延長上一句
            continue
        if last and _norm(last.text) == _norm(content) and start - last.end < 1.0:
            last.end = max(last.end, end)
            continue
        sentences.append(Sentence(start=start, end=end, text=content))
    sentences.sort(key=lambda s: s.start)
    return sentences


def _norm(text: str) -> str:
    return re.sub(r"[\s，。、,.!?！？]+", "", text)


def finalize(sentences: list[Sentence]) -> list[Sentence]:
    """轉台灣正體、整理標點、去掉空白句。OpenCC 只裝在 worker 主機；沒有時（本機測試）保留原文。"""
    from .stt import _to_traditional, normalize_punctuation
    out = []
    for s in sentences:
        text = s.text
        try:
            text = _to_traditional(text)
        except ImportError:
            pass
        text = normalize_punctuation(re.sub(r"\s+", " ", text).strip())
        if text:
            out.append(Sentence(start=s.start, end=s.end, text=text))
    return out


def usable(sentences: list[Sentence]) -> bool:
    return len(sentences) >= MIN_SENTENCES and sum(len(s.text) for s in sentences) >= MIN_CHARS


def read_subtitle_file(path: Path) -> list[Sentence]:
    raw = path.read_bytes()[:MAX_SUBTITLE_BYTES]
    for enc in ("utf-8-sig", "utf-16", "big5", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise PipelineError("subtitle_unreadable", "字幕檔的文字編碼無法辨識")
    return parse_subtitle_text(text)


def text_tracks(src: Path) -> list[dict]:
    """影片內的文字字幕軌：[{index, codec, language}]。圖片字幕（PGS、DVD）無法轉文字，略過。"""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "s", "-show_entries",
             "stream=index,codec_name:stream_tags=language", "-of", "json", str(src)],
            capture_output=True, text=True, timeout=60, check=True).stdout
        streams = json.loads(out).get("streams", [])
    except (subprocess.SubprocessError, OSError, ValueError):
        return []
    return [{"index": s["index"], "codec": s.get("codec_name", ""),
             "language": (s.get("tags") or {}).get("language", "").lower()}
            for s in streams if s.get("codec_name", "") in TEXT_CODECS]


def pick_track(tracks: list[dict], speech_language: str) -> dict | None:
    if not tracks:
        return None
    wanted = TRACK_LANGS.get(speech_language, set())
    return next((t for t in tracks if t["language"] in wanted), tracks[0])


def from_tracks(src: Path, workdir: Path, speech_language: str) -> list[Sentence]:
    track = pick_track(text_tracks(src), speech_language)
    if track is None:
        return []
    dst = workdir / "track.srt"
    try:
        subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", str(src),
                        "-map", f"0:{track['index']}", "-f", "srt", str(dst)],
                       capture_output=True, timeout=300, check=True)
    except (subprocess.SubprocessError, OSError):
        log.warning("subtitle track %s could not be extracted", track)
        return []
    log.info("subtitle track %s (%s, %s) extracted", track["index"], track["codec"], track["language"] or "?")
    return parse_subtitle_text(dst.read_text(encoding="utf-8", errors="replace"))
