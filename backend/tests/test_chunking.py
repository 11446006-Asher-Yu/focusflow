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


# ---------------- 語言（v0.4）

def test_detect_language():
    from app.pipeline.chunking import detect_language
    assert detect_language("第三正規化要消除遞移相依") == "zh"
    assert detect_language("這個 foreign key 參照另一張表") == "zh"      # 中文夾英文術語仍算中文
    assert detect_language("A foreign key references another table.") == "en"
    assert detect_language("これは日本語です") == "other"
    assert detect_language("……") == "other"


def test_text_length_weights_english_words():
    from app.pipeline.chunking import text_length
    assert text_length("資料庫") == 3
    assert text_length("primary key") == 4            # 英文一個單字算 2
    assert text_length("使用 Python 套件") == 6


def test_language_change_starts_new_chunk():
    sents = [S(0, 3, "今天介紹正規化"), S(3, 6, "Now let's look at an example."),
             S(6, 8, "This is the second form."), S(8, 10, "回到中文說明")]
    chunks = chunk_sentences(sents, 220, 6, 45)
    assert [(c.language, c.text) for c in chunks] == [
        ("zh", "今天介紹正規化"),
        ("en", "Now let's look at an example. This is the second form."),
        ("zh", "回到中文說明"),
    ]


def test_english_chunk_limit_uses_word_weight():
    words = " ".join(["word"] * 60)                     # 60 個單字 = 120
    chunks = chunk_sentences([S(0, 5, words), S(5, 10, words)], 220, 6, 45)
    assert len(chunks) == 2                              # 合起來 240 > 220


# ---------------- 小問題修正：結尾短片段、標點

def test_tiny_tail_merged_into_previous():
    sents = [S(0, 40, "一" * 200), S(40, 50, "二" * 100), S(50, 50.4, "拜拜")]
    chunks = chunk_sentences(sents, 220, 6, 45)
    assert [len(c.text) for c in chunks] == [200, 102]
    assert chunks[-1].end == 50.4


def test_tiny_tail_kept_when_language_differs():
    sents = [S(0, 40, "一" * 200), S(40, 41, "OK bye")]
    chunks = chunk_sentences(sents, 220, 6, 45)
    assert [c.language for c in chunks] == ["zh", "en"]


def test_normalize_punctuation():
    from app.pipeline.stt import normalize_punctuation
    assert normalize_punctuation("大家好,我是GP,我是一個Youtuber,在上字幕") == "大家好，我是GP，我是一個Youtuber，在上字幕"
    assert normalize_punctuation("記得, 影片要公開.OK,接著") == "記得，影片要公開。OK，接著"
    assert normalize_punctuation("版本 3.12 很好") == "版本 3.12 很好"           # 小數點不變
    assert normalize_punctuation("Hello, world. It works!") == "Hello, world. It works!"   # 英文不變
