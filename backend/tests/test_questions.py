"""網頁問答：權限、字數與每日次數、常見問題快取、引用、失敗重試、影片播放連結。

外部 AI 服務一律以假函式取代：向量用 one-hot，生成回答由測試指定。
"""
import re

import pytest

from app import qa
from app.config import settings
from app.pipeline import PipelineError
from app.pipeline.embedding import EMBEDDING_RULE
from app.pipeline.generation import NO_MATCH_ANSWER, Answer, parse_answer


def vec(i: int) -> list[float]:
    v = [0.0] * settings.embedding_dim
    v[i] = 1.0
    return v


def pg(v: list[float]) -> str:
    return "[" + ",".join(str(x) for x in v) + "]"


@pytest.fixture
def course(client, auth, sql, tmp_path):
    """教師一門已發布的課、一位修課學生、一位沒修課的學生、一支已處理完成的影片（3 個片段）。"""
    teacher = auth("t@example.com", "teacher")
    student = auth("s@example.com", "student")
    outsider = auth("o@example.com", "student")
    cid = client.post("/api/courses", json={"title": "資料庫管理"}, headers=teacher).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=teacher)
    sql("INSERT INTO enrollments (course_id, student_id) SELECT %s, user_id FROM users WHERE email = 's@example.com'",
        (cid,))
    f = tmp_path / "lecture.mp4"
    f.write_bytes(b"fake video bytes" * 100)
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第一講', 'upload', %s, %s, 120, 'completed' FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(f), "a" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    texts = ["外鍵用來參照另一張表的主鍵", "第三正規化要消除遞移相依", "今天的作業是畫 ERD"]
    for i, text in enumerate(texts):
        sql("""INSERT INTO segments (video_id, seq, start_sec, end_sec, text, language, embedding, embedding_model)
               VALUES (%s, %s, %s, %s, %s, 'zh', %s::vector, %s)""",
            (vid, i, i * 20, i * 20 + 20, text, pg(vec(i)), EMBEDDING_RULE))
    return {"cid": cid, "vid": vid, "teacher": teacher, "student": student, "outsider": outsider}


@pytest.fixture
def ai(monkeypatch):
    """假的 AI 服務：問題含「外鍵」→ 向量 0，含「正規化」→ 向量 1，其他 → 向量 5（與片段都不像）。"""
    calls = {"embed": 0, "generate": [], "fail": False, "answer": None}

    def embed(texts):
        calls["embed"] += 1
        t = texts[0]
        if m := re.search(r"#(\d+)", t):              # 「#n」：每題不同的向量（不會互相命中快取）
            return [vec(10 + int(m.group(1)))]
        return [vec(0 if "外鍵" in t else 1 if "正規化" in t else 5)]

    def generate(question, evidences, history):
        calls["generate"].append({"question": question, "history": history,
                                  "first": evidences[0].text, "count": len(evidences)})
        if calls["fail"]:
            raise PipelineError("generation_failed", "x")
        if calls["answer"]:
            return calls["answer"]
        return Answer(text=f"根據課程：{evidences[0].text}", used=[1], no_match=False)

    monkeypatch.setattr(qa, "embed_texts", embed)
    monkeypatch.setattr(qa, "generate_answer", generate)
    return calls


def ask(client, headers, cid, text, conversation_id=None):
    return client.post(f"/api/courses/{cid}/questions", headers=headers,
                       json={"question": text, "conversation_id": conversation_id})


def test_answer_with_sources_then_faq_hits(client, course, ai, sql):
    c = course
    r = ask(client, c["student"], c["cid"], "什麼是外鍵？")
    assert r.status_code == 201, r.text
    q = r.json()["question"]
    assert q["status"] == "answered" and not q["from_faq"]
    assert q["answer_text"] == "根據課程：外鍵用來參照另一張表的主鍵"           # 最相近的片段排第一
    assert [(s["rank"], s["video_title"], float(s["start_sec"])) for s in q["sources"]] == [(1, "第一講", 0.0)]
    assert ai["generate"][0]["count"] == 3
    assert r.json()["status"]["remaining"] == 4

    # 第一層快取：標點、空白不同也算同一題，不呼叫 AI 服務
    embeds = ai["embed"]
    q2 = ask(client, c["student"], c["cid"], "什麼是 外鍵").json()["question"]
    assert q2["from_faq"] and q2["answer_text"] == q["answer_text"] and len(q2["sources"]) == 1
    assert ai["embed"] == embeds and len(ai["generate"]) == 1

    # 第二層快取：文字不同但向量相同（相似度 1 ≥ 0.95）
    r3 = ask(client, c["student"], c["cid"], "外鍵是做什麼的").json()
    q3 = r3["question"]
    assert q3["from_faq"] and len(ai["generate"]) == 1
    assert sql("SELECT hit_count FROM faqs") == [(2,)]
    assert sql("SELECT count(*) FROM usage_logs WHERE event = 'ask'") == [(3,)]
    # 快取命中不呼叫 AI 服務，不扣今日次數（未拍板 candidate；手冊是快取命中也計入）
    assert r3["status"]["remaining"] == 4


def test_faq_hits_do_not_use_up_daily_limit(client, course, ai):
    c = course
    assert ask(client, c["student"], c["cid"], "什麼是外鍵").status_code == 201
    for i in range(8):                                              # 超過每日 5 題，但都是快取命中
        assert ask(client, c["student"], c["cid"], "什麼是外鍵" + "？" * i).status_code == 201
    for i in range(4):
        assert ask(client, c["student"], c["cid"], f"問題#{i}").status_code == 201
    r = ask(client, c["student"], c["cid"], "問題#6")
    assert r.status_code == 429 and "常見問題回覆的不計" in r.json()["detail"]["message"]


def test_tokens_recorded(client, course, ai, sql, auth):
    c = course
    ai["answer"] = Answer(text="根據課程：外鍵", used=[1], no_match=False, prompt_tokens=1234, output_tokens=56)
    qid = ask(client, c["student"], c["cid"], "什麼是外鍵").json()["question"]["question_id"]
    assert sql("SELECT prompt_tokens, output_tokens FROM questions WHERE question_id = %s", (qid,)) == [(1234, 56)]
    hit = ask(client, c["student"], c["cid"], "什麼是外鍵？").json()["question"]["question_id"]
    assert sql("SELECT prompt_tokens, output_tokens FROM questions WHERE question_id = %s", (hit,)) == [(None, None)]
    t = client.get("/api/admin/stats", headers=auth("a@example.com", "admin")).json()["totals"]
    assert (t["month_generated"], t["month_faq_hits"], t["month_prompt_tokens"], t["month_output_tokens"]) \
        == (1, 1, 1234, 56)


def test_parse_answer_reads_usage():
    data = {"candidates": [{"content": {"parts": [{"text": '{"answer": "外鍵參照主鍵", "used": [1]}'}]}}],
            "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 40, "thoughtsTokenCount": 10}}
    a = parse_answer(data, {1})
    assert (a.prompt_tokens, a.output_tokens) == (900, 50)
    no_usage = parse_answer({"candidates": data["candidates"]}, {1})
    assert (no_usage.prompt_tokens, no_usage.output_tokens) == (None, None)


def test_limits_and_permissions(client, course, ai):
    c = course
    assert ask(client, c["student"], c["cid"], "字" * (settings.question_max_chars + 1)).json()["detail"]["code"] == "question_too_long"
    assert ask(client, c["student"], c["cid"], "   ").json()["detail"]["code"] == "question_empty"
    assert ask(client, c["outsider"], c["cid"], "什麼是外鍵").status_code == 404      # 沒修課
    for i in range(5):
        assert ask(client, c["student"], c["cid"], f"問題#{i}").status_code == 201
    r = ask(client, c["student"], c["cid"], "問題#6")
    assert r.status_code == 429 and r.json()["detail"]["code"] == "daily_limit_exceeded"
    # 教師在自己的課程測試不受每日次數限制
    for i in range(6):
        assert ask(client, c["teacher"], c["cid"], f"教師測試{i}").status_code == 201


def test_unlimited_by_default(client, course, ai, monkeypatch):
    """DAILY_QUESTION_LIMIT=0（正式站預設）：學生提問不限次數，也不顯示剩餘題數。"""
    monkeypatch.setattr(settings, "daily_question_limit", 0)
    c = course
    for i in range(7):
        assert ask(client, c["student"], c["cid"], f"問題#{i}").status_code == 201
    st = client.get(f"/api/courses/{c['cid']}/qa", headers=c["student"]).json()
    assert st["remaining"] is None and st["daily_limit"] is None


def test_failed_not_counted_and_retry(client, course, ai):
    c = course
    ai["fail"] = True
    r = ask(client, c["student"], c["cid"], "什麼是外鍵")
    q = r.json()["question"]
    assert q["status"] == "failed" and q["error_message"] and r.json()["status"]["remaining"] == 5
    ai["fail"] = False
    r = client.post(f"/api/questions/{q['question_id']}/retry", headers=c["student"])
    assert r.json()["question"]["status"] == "answered" and r.json()["status"]["remaining"] == 4
    assert client.post(f"/api/questions/{q['question_id']}/retry", headers=c["student"]).status_code == 409
    assert client.post(f"/api/questions/{q['question_id']}/retry", headers=c["outsider"]).status_code == 404


def test_follow_up_uses_history_and_skips_cache(client, course, ai, sql):
    c = course
    first = ask(client, c["student"], c["cid"], "什麼是外鍵").json()["question"]
    conv = first["conversation_id"]
    # 同一題當追問：有對話歷史就不用快取，重新檢索並帶入前一輪
    follow = ask(client, c["student"], c["cid"], "什麼是外鍵", conv).json()["question"]
    assert not follow["from_faq"] and len(ai["generate"]) == 2
    assert ai["generate"][1]["history"] == [("什麼是外鍵", first["answer_text"])]
    assert sql("SELECT count(*) FROM faqs") == [(1,)]                     # 追問的回答不寫入快取

    detail = client.get(f"/api/conversations/{conv}", headers=c["student"]).json()
    assert [q["question_id"] for q in detail["questions"]] == [first["question_id"], follow["question_id"]]
    convs = client.get(f"/api/courses/{c['cid']}/conversations", headers=c["student"]).json()["conversations"]
    assert convs[0]["question_count"] == 2
    # 別人的對話
    assert ask(client, c["teacher"], c["cid"], "接著問", conv).json()["detail"]["code"] == "conversation_access_denied"
    assert client.get(f"/api/conversations/{conv}", headers=c["teacher"]).status_code == 404


def test_no_match_not_cached_and_cache_cleared_on_reprocess(client, course, ai, sql):
    c = course
    ai["answer"] = Answer(text=NO_MATCH_ANSWER, used=[], no_match=True)
    q = ask(client, c["student"], c["cid"], "期末考考什麼").json()["question"]
    assert q["status"] == "no_match" and q["sources"] == []
    assert sql("SELECT count(*) FROM faqs") == [(0,)]

    ai["answer"] = None
    ask(client, c["student"], c["cid"], "什麼是外鍵")
    assert sql("SELECT count(*) FROM faqs") == [(1,)]
    assert client.delete(f"/api/courses/{c['cid']}/faqs", headers=c["student"]).status_code == 403
    assert client.delete(f"/api/courses/{c['cid']}/faqs", headers=c["teacher"]).json() == {"cleared": 1}

    ask(client, c["student"], c["cid"], "什麼是外鍵")
    assert sql("SELECT count(*) FROM faqs") == [(1,)]
    # 重新辨識影片 → 相關課程的快取清除
    r = client.patch(f"/api/videos/{c['vid']}", json={"speech_language": "zh"}, headers=c["teacher"])
    assert r.status_code == 200
    assert sql("SELECT count(*) FROM faqs") == [(0,)]


def test_course_without_segments(client, auth, ai):
    teacher = auth("t2@example.com", "teacher")
    cid = client.post("/api/courses", json={"title": "空課程"}, headers=teacher).json()["course"]["course_id"]
    assert client.get(f"/api/courses/{cid}/qa", headers=teacher).json()["ready"] is False
    q = ask(client, teacher, cid, "什麼是外鍵").json()["question"]
    assert q["status"] == "no_match" and ai["generate"] == []


def test_parse_answer_only_keeps_valid_citations():
    def resp(obj):
        import json
        return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj, ensure_ascii=False)}]}}]}
    a = parse_answer(resp({"answer": "外鍵參照主鍵", "used": [2, 99, 2, "x"]}), {1, 2, 3})
    assert (a.text, a.used, a.no_match) == ("外鍵參照主鍵", [2], False)
    # 沒有任何有效引用 → 視為沒有依據，改成拒答
    assert parse_answer(resp({"answer": "瞎掰的內容", "used": [42]}), {1, 2}).no_match
    assert parse_answer(resp({"answer": NO_MATCH_ANSWER, "used": []}), {1}).no_match
    with pytest.raises(PipelineError):
        parse_answer({"candidates": []}, {1})


def test_normalize_question():
    assert qa.normalize_question("什麼是 外鍵？") == qa.normalize_question("什麼是外鍵?") == "什麼是外鍵"
    assert qa.normalize_question("ＥＲＤ 是什麼") == "erd是什麼"


def test_play_url_and_media_token(client, course):
    c = course
    url = client.get(f"/api/videos/{c['vid']}/play", headers=c["student"]).json()["url"]
    r = client.get(url, headers={"Range": "bytes=0-9"})
    assert r.status_code == 206 and r.content == b"fake video"
    assert client.get(f"/api/videos/{c['vid']}/play", headers=c["outsider"]).status_code == 404
    token = url.split("t=")[1]
    assert client.get(f"/api/media/videos/{c['vid'] + 1}?t={token}").status_code == 403   # 只能看這支影片
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_video_info_lists_visible_courses(client, course):
    c = course
    info = client.get(f"/api/videos/{c['vid']}/info", headers=c["student"]).json()
    assert info["courses"] == [{"course_id": c["cid"], "title": "資料庫管理"}] and info["title"]
    assert client.get(f"/api/videos/{c['vid']}/info", headers=c["teacher"]).json()["courses"][0]["course_id"] == c["cid"]
    assert client.get(f"/api/videos/{c['vid']}/info", headers=c["outsider"]).status_code == 404


def test_unexpected_error_marks_failed(client, course, ai, monkeypatch, sql):
    """回答流程發生非預期錯誤：記為失敗（不扣次數），不會卡在 pending。"""
    def boom(*a):
        raise RuntimeError("bug")
    monkeypatch.setattr(qa, "generate_answer", boom)
    r = client.post(f"/api/courses/{course['cid']}/questions", json={"question": "什麼是外鍵"},
                    headers=course["student"])
    assert r.status_code == 201 and r.json()["question"]["status"] == "failed"
    assert r.json()["status"]["remaining"] == 5


def test_delete_conversation(client, course, ai, sql):
    """學生刪除自己的對話：問題、回答、引用片段一起刪除；常見問題快取不受影響；別人不能刪。"""
    c = course
    r = ask(client, c["student"], c["cid"], "什麼是外鍵")
    conv = r.json()["question"]["conversation_id"]
    ask(client, c["student"], c["cid"], "那正規化呢", conv)
    other = ask(client, c["student"], c["cid"], "問題#3").json()["question"]["conversation_id"]
    faqs_before = sql("SELECT count(*) FROM faqs")[0][0]
    assert sql("SELECT count(*) FROM question_sources")[0][0] > 0

    assert client.delete(f"/api/conversations/{conv}", headers=c["outsider"]).status_code == 404
    assert client.delete(f"/api/conversations/{conv}", headers=c["teacher"]).status_code == 404

    sql("UPDATE questions SET status = 'pending' WHERE conversation_id = %s AND question_text = '那正規化呢'", (conv,))
    r = client.delete(f"/api/conversations/{conv}", headers=c["student"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "conversation_busy"
    sql("UPDATE questions SET status = 'answered' WHERE conversation_id = %s", (conv,))

    r = client.delete(f"/api/conversations/{conv}", headers=c["student"])
    assert r.status_code == 200 and r.json() == {"ok": True, "deleted_questions": 2}
    assert sql("SELECT count(*) FROM questions WHERE conversation_id = %s OR question_text IN ('什麼是外鍵', '那正規化呢')",
               (conv,))[0][0] == 0
    assert sql("""SELECT count(*) FROM question_sources qs LEFT JOIN questions q USING (question_id)
                  WHERE q.question_id IS NULL""")[0][0] == 0
    assert sql("SELECT count(*) FROM faqs")[0][0] == faqs_before
    ids = [x["conversation_id"] for x in client.get(f"/api/courses/{c['cid']}/conversations", headers=c["student"]).json()["conversations"]]
    assert ids == [other]
    assert client.get(f"/api/conversations/{conv}", headers=c["student"]).status_code == 404
    assert client.delete(f"/api/conversations/{conv}", headers=c["student"]).status_code == 404


def test_my_conversations_include_archived_course(client, course, ai, sql):
    """個人資料頁「我的對話」：課程封存後學生打不開課程，但仍列出自己的對話並可刪除；首頁最近提問標示打不開。"""
    c = course
    conv = ask(client, c["student"], c["cid"], "什麼是外鍵").json()["question"]["conversation_id"]
    ask(client, c["outsider"], c["cid"], "問題#2")                       # 別人的（沒修課，不會建立）
    lst = client.get("/api/conversations", headers=c["student"]).json()["conversations"]
    assert [(x["conversation_id"], x["can_open"], x["question_count"]) for x in lst] == [(conv, True, 1)]
    assert client.get("/api/stats/student", headers=c["student"]).json()["recent_questions"][0]["can_open"] is True

    client.patch(f"/api/courses/{c['cid']}", json={"status": "archived"}, headers=c["teacher"])
    assert client.get(f"/api/conversations/{conv}", headers=c["student"]).status_code == 404   # 內容看不到
    lst = client.get("/api/conversations", headers=c["student"]).json()["conversations"]
    assert lst[0]["can_open"] is False and lst[0]["course_status"] == "archived"
    assert client.get("/api/stats/student", headers=c["student"]).json()["recent_questions"][0]["can_open"] is False
    assert client.delete(f"/api/conversations/{conv}", headers=c["student"]).status_code == 200
    assert client.get("/api/conversations", headers=c["student"]).json()["conversations"] == []
    # 教師看到的是自己課程裡自己的測試對話，不會看到學生的
    assert client.get("/api/conversations", headers=c["teacher"]).json()["conversations"] == []
