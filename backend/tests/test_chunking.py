"""④ 切段規則（手冊表 7-2-2、表 7-2-3）。"""
from app.pipeline.chunking import Sentence, chunk_sentences


def S(start, end, text):
    return Sentence(start, end, text)


def test_merges_until_char_limit_and_never_splits_sentence():
    sents = [S(0, 5, "一" * 100), S(5, 10, "二" * 100), S(10, 15, "三" * 100)]
    chunks = chunk_sentences(sents, max_chars=220, max_sentences=6, max_seconds=45)
    assert [len(c.text) for c in chunks] == [200, 100]
    assert (chunks[0].start, chunks[0].end, chunks[1].start) == (0, 10, 10)


def test_sentence_limit():
    sents = [S(i, i + 1, "字") for i in range(13)]
    chunks = chunk_sentences(sents, max_chars=220, max_sentences=6, max_seconds=45)
    assert [len(c.text) for c in chunks] == [6, 6, 1]


def test_seconds_limit():
    sents = [S(0, 20, "甲"), S(20, 40, "乙"), S(40, 50, "丙")]
    chunks = chunk_sentences(sents, max_chars=220, max_sentences=6, max_seconds=45)
    assert [c.text for c in chunks] == ["甲乙", "丙"]


def test_single_long_sentence_kept_whole():
    chunks = chunk_sentences([S(0, 90, "長" * 300)], 220, 6, 45)
    assert len(chunks) == 1 and len(chunks[0].text) == 300


def test_spacing_between_english_words_and_blank_skipped():
    chunks = chunk_sentences([S(0, 1, "使用 Python"), S(1, 2, "  "), S(2, 3, "pandas 套件")], 220, 6, 45)
    assert chunks[0].text == "使用 Python pandas 套件"


def test_empty():
    assert chunk_sentences([], 220, 6, 45) == []
