"""④ 切段：依時間順序合併相鄰句子，再加一句就會超過長度、句數或秒數上限時切出新片段；一句話不會被切開。

語言（v0.4）：
- 每句依文字判斷語言（zh／en／other）。Whisper 的逐段語言偵測不會把結果附在句子上，
  所以由這裡自己判斷，也方便測試。
- 語言改變時切出新片段，讓每個片段只有一種語言（中文句子夾英文術語仍算 zh）。
- 長度以「中文一字算 1、英文一個單字算 2」計算：一般語速下，220 個中文字和 110 個英文單字
  都大約是 45 秒，同一個上限可以同時適用中英文。
"""
import re
from dataclasses import dataclass

_LATIN_WORD = re.compile(r"[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*")
_HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_KANA_HANGUL = re.compile(r"[\u3040-\u30ff\uac00-\ud7af]")
ENGLISH_WORD_WEIGHT = 2
MIN_TAIL_LENGTH = 15          # 最後一段短於這個長度時併入前一段


@dataclass
class Sentence:
    start: float
    end: float
    text: str


@dataclass
class Chunk:
    start: float
    end: float
    text: str
    language: str = "zh"


def detect_language(text: str) -> str:
    """zh：有中文字且中文字數 ≥ 英文單字數；en：以英文為主；other：日文、韓文或判斷不出。"""
    if _KANA_HANGUL.search(text):
        return "other"
    han = len(_HAN.findall(text))
    words = len(_LATIN_WORD.findall(text))
    if han == 0 and words == 0:
        return "other"
    return "zh" if han >= words else "en"


def text_length(text: str) -> int:
    """中文（含標點）一字算 1，英文一個單字算 ENGLISH_WORD_WEIGHT，空白不算。"""
    words = _LATIN_WORD.findall(text)
    rest = _LATIN_WORD.sub("", text)
    return len("".join(rest.split())) + ENGLISH_WORD_WEIGHT * len(words)


def _join(parts: list[str]) -> str:
    out = ""
    for p in parts:
        # 中文直接相連；英文句子之間、或前後都是英數字時補一個空白，避免英文單字黏在一起
        prev = out[-1:]
        if out and prev.isascii() and not prev.isspace() and p[:1].isascii() and p[:1].isalnum():
            out += " "
        out += p
    return out


def chunk_sentences(sentences: list[Sentence], max_chars: int, max_sentences: int,
                    max_seconds: float) -> list[Chunk]:
    chunks: list[Chunk] = []
    counts: list[int] = []        # 每個片段的句數
    current: list[Sentence] = []
    current_lang = ""
    current_len = 0

    def flush():
        if current:
            start, end = current[0].start, current[-1].end
            chunks.append(Chunk(start=start, end=max(end, start + 0.01), text=_join([s.text for s in current]),
                                language=current_lang))
            counts.append(len(current))
            current.clear()

    for s in sentences:
        text = s.text.strip()
        if not text:
            continue
        s = Sentence(s.start, s.end, text)
        lang, length = detect_language(text), text_length(text)
        if current:
            too_long = (current_len + length > max_chars or len(current) + 1 > max_sentences
                        or s.end - current[0].start > max_seconds)
            # 「other」多半是很短的句子（例如只有標點），併入前一段，不因此切段
            lang_changed = lang != current_lang and lang != "other" and current_lang != "other"
            if too_long or lang_changed:
                flush()
        if not current:
            current_lang, current_len = lang, 0
        elif current_lang == "other" and lang != "other":
            current_lang = lang
        current.append(s)
        current_len += length
    flush()

    # 結尾太短的片段（例如只有「拜拜」）沒有可搜尋的內容，併入前一段；合併後仍須符合句數與秒數上限
    if (len(chunks) >= 2 and text_length(chunks[-1].text) < MIN_TAIL_LENGTH
            and chunks[-1].language in (chunks[-2].language, "other")
            and counts[-1] + counts[-2] <= max_sentences
            and chunks[-1].end - chunks[-2].start <= max_seconds):
        tail = chunks.pop()
        prev = chunks[-1]
        chunks[-1] = Chunk(start=prev.start, end=tail.end, text=_join([prev.text, tail.text]), language=prev.language)
    return chunks
