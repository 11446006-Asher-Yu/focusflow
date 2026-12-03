"""④ 切段：依時間順序合併相鄰句子，再加一句就會超過字數、句數或秒數上限時切出新片段；一句話不會被切開。"""
from dataclasses import dataclass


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


def _join(parts: list[str]) -> str:
    out = ""
    for p in parts:
        # 中文直接相連；前後都是英數字時補一個空白，避免英文單字黏在一起
        if out and out[-1].isascii() and out[-1].isalnum() and p[:1].isascii() and p[:1].isalnum():
            out += " "
        out += p
    return out


def chunk_sentences(sentences: list[Sentence], max_chars: int, max_sentences: int,
                    max_seconds: float) -> list[Chunk]:
    chunks: list[Chunk] = []
    current: list[Sentence] = []

    def flush():
        if current:
            start, end = current[0].start, current[-1].end
            chunks.append(Chunk(start=start, end=max(end, start + 0.01), text=_join([s.text for s in current])))
            current.clear()

    for s in sentences:
        text = s.text.strip()
        if not text:
            continue
        s = Sentence(s.start, s.end, text)
        if current:
            chars = sum(len(x.text) for x in current) + len(text)
            too_long = (chars > max_chars or len(current) + 1 > max_sentences
                        or s.end - current[0].start > max_seconds)
            if too_long:
                flush()
        current.append(s)
    flush()
    return chunks
