"""① 音訊抽取（FFmpeg）、② 語音辨識（Faster-Whisper）、③ 逐字稿正規化（轉繁體）。

faster-whisper 與 OpenCC 只裝在 worker 主機（requirements-worker.txt），所以在函式內才匯入。
"""
import logging
import os
import subprocess
from pathlib import Path

from ..config import resolve_path, settings
from . import PipelineError
from .chunking import Sentence

log = logging.getLogger(__name__)

# 引導 Whisper 輸出繁體中文（Whisper 的中文常預設輸出簡體）；之後仍會再用 OpenCC 轉一次
INITIAL_PROMPT = "以下是繁體中文的課程講解內容。"

_model = None
_converter = None


def extract_audio(src: Path, dst: Path, duration: float | None) -> None:
    timeout = max(600, int((duration or 0) * 2))
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", str(dst)],
            capture_output=True, text=True, timeout=timeout, check=True,
        )
    except subprocess.TimeoutExpired:
        raise PipelineError("audio_extract_failed", "音訊抽取逾時")
    except (subprocess.CalledProcessError, OSError) as e:
        log.warning("ffmpeg failed: %s", getattr(e, "stderr", e))
        raise PipelineError("audio_extract_failed", "無法從影片取出音訊")


def _get_model():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel
        models_dir = resolve_path(settings.models_dir)
        models_dir.mkdir(parents=True, exist_ok=True)
        log.info("loading whisper model %s (%s/%s)", settings.whisper_model,
                 settings.whisper_device, settings.whisper_compute_type)
        _model = WhisperModel(settings.whisper_model, device=settings.whisper_device,
                              compute_type=settings.whisper_compute_type, download_root=str(models_dir),
                              cpu_threads=os.cpu_count() or 2)
    return _model


def _to_traditional(text: str) -> str:
    global _converter
    if _converter is None:
        from opencc import OpenCC
        _converter = OpenCC("s2twp")   # 簡體 → 台灣正體（含常用詞彙）
    return _converter.convert(text)


def _load_wav(wav: Path):
    """讀取 FFmpeg 產生的 16 kHz 單聲道 16-bit WAV，轉成 Whisper 要的 float32 陣列。

    不讓 faster-whisper 用 PyAV 自己解碼：兩者版本搭配不當時會出錯（實測 PyAV 新版不接受
    faster-whisper 1.2.1 傳入的參數），而音訊在上一步已經轉好格式了。
    """
    import wave

    import numpy as np
    with wave.open(str(wav), "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise PipelineError("audio_extract_failed", "音訊格式不符（需 16 kHz 單聲道）")
        frames = w.readframes(w.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def transcribe(wav: Path) -> list[Sentence]:
    try:
        segments, info = _get_model().transcribe(
            _load_wav(wav), language=settings.whisper_language or None, beam_size=settings.whisper_beam_size,
            vad_filter=True, initial_prompt=INITIAL_PROMPT,
        )
        sentences = []
        for seg in segments:          # 產生器：實際辨識在這裡逐段進行
            text = _to_traditional(seg.text.strip())
            if text:
                sentences.append(Sentence(start=round(seg.start, 2), end=round(seg.end, 2), text=text))
        log.info("transcribed %s: %d sentences, language=%s", wav.name, len(sentences), info.language)
        return sentences
    except PipelineError:
        raise
    except Exception:
        log.exception("whisper failed")
        raise PipelineError("transcribe_failed", "語音辨識失敗")
