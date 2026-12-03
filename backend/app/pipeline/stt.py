"""① 音訊抽取（FFmpeg）、② 語音辨識（Faster-Whisper）、③ 逐字稿正規化（轉繁體）。

faster-whisper 與 OpenCC 只裝在 worker 主機（requirements-worker.txt），所以在函式內才匯入。
"""
import logging
import os
import re
import subprocess
from pathlib import Path

from ..config import resolve_path, settings
from . import PipelineError
from .chunking import Sentence

log = logging.getLogger(__name__)

# 影片語言（videos.speech_language）→ Whisper 設定
#   zh：固定中文。句子裡夾的英文術語 Whisper 多半會直接寫成英文。
#   en：固定英文。
#   mixed：不固定語言，每段（約 30 秒）重新偵測（faster-whisper 的 multilingual 選項）。
# 提示詞用來引導用字；Whisper 的中文常預設輸出簡體，之後仍會再用 OpenCC 轉一次。
WHISPER_OPTIONS = {
    "zh": {"language": "zh", "multilingual": False,
           # 提示詞本身帶標點，Whisper 才會跟著加標點（實測：不帶標點時 37 句完全沒有標點）
           "initial_prompt": "以下是繁體中文的課程講解內容，請使用全形標點符號。例如：大家好，今天我們要介紹資料庫的正規化。"},
    "en": {"language": "en", "multilingual": False,
           "initial_prompt": "The following is a university lecture."},
    "mixed": {"language": None, "multilingual": True,
              "initial_prompt": "以下是繁體中文與英文夾雜的課程講解。This lecture mixes Chinese and English."},
}
LANGUAGES = tuple(WHISPER_OPTIONS)
_HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")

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


_HALF_TO_FULL = {",": "，", "?": "？", "!": "！", ":": "：", ";": "；"}


def normalize_punctuation(text: str) -> str:
    """Whisper 在中文裡常輸出半形標點（實測多為半形逗號），緊鄰中文字時改成全形。

    英文句子裡的標點、小數點與網址不受影響：只處理前一個或後一個字是中文字的標點，
    句點只在前一個字是中文字、後面不是數字時才改成「。」。
    """
    han = _HAN.pattern
    text = re.sub(rf"(?<={han})([,?!:;])|([,?!:;])(?={han})",
                  lambda m: _HALF_TO_FULL[m.group(1) or m.group(2)], text)
    text = re.sub(rf"(?<={han})\.(?!\d)", "。", text)
    return re.sub(rf"([，。？！：；、])\s+", r"\1", text)   # 全形標點後面不需要空白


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


def transcribe(wav: Path, speech_language: str = "zh") -> list[Sentence]:
    opts = WHISPER_OPTIONS.get(speech_language)
    if opts is None:
        raise PipelineError("invalid_language", f"不支援的影片語言：{speech_language}")
    try:
        segments, info = _get_model().transcribe(
            _load_wav(wav), beam_size=settings.whisper_beam_size, vad_filter=True, **opts,
        )
        sentences = []
        for seg in segments:          # 產生器：實際辨識在這裡逐段進行
            text = seg.text.strip()
            if _HAN.search(text):     # 只有含中文字的句子才轉正體；英文不受影響
                text = normalize_punctuation(_to_traditional(text))
            if text:
                sentences.append(Sentence(start=round(seg.start, 2), end=round(seg.end, 2), text=text))
        log.info("transcribed %s (%s): %d sentences, first detected language=%s",
                 wav.name, speech_language, len(sentences), info.language)
        return sentences
    except PipelineError:
        raise
    except Exception:
        log.exception("whisper failed")
        raise PipelineError("transcribe_failed", "語音辨識失敗")
