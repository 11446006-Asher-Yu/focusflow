"""LINE Bot：簽章、綁定碼、綁定與改綁、切換課程、在選定課程中提問（手冊 UC-05 E1～E9）。

不會真的呼叫 LINE：攔截 client._post，記下要送出的訊息。
"""
import base64
import hashlib
import hmac
import json

import pytest

from app import qa
from app.config import settings
from app.line import bot, client as line_client
from app.pipeline.embedding import EMBEDDING_RULE
from app.pipeline.generation import Answer

SECRET = "test-line-secret"


def vec(i: int) -> str:
    return "[" + ",".join("1" if j == i else "0" for j in range(settings.embedding_dim)) + "]"


@pytest.fixture
def line(monkeypatch):
    monkeypatch.setattr(settings, "line_channel_secret", SECRET)
    monkeypatch.setattr(settings, "line_channel_access_token", "test-token")
    monkeypatch.setattr(settings, "line_bot_id", "@testbot")
    monkeypatch.setattr(settings, "public_base_url", "https://ff.example")
    sent = []

    def fake_post(path, payload):
        sent.append((path, payload))
        return True
    monkeypatch.setattr(line_client, "_post", fake_post)
    return sent


@pytest.fixture
def ai(monkeypatch):
    monkeypatch.setattr(qa, "embed_texts", lambda texts: [[1.0] + [0.0] * (settings.embedding_dim - 1)
                                                          for _ in texts])
    monkeypatch.setattr(qa, "generate_answer", lambda q, ev, hist: Answer("外鍵參照另一張表的主鍵。", [1], False))


@pytest.fixture
def course(client, auth, sql, tmp_path):
    """教師一門已發布、有影片的課；一門沒有影片的課；學生 s 修這兩門課。"""
    teacher = auth("t@example.com", "teacher")
    student = auth("s@example.com", "student")
    cid = client.post("/api/courses", json={"title": "資料庫管理"}, headers=teacher).json()["course"]["course_id"]
    empty = client.post("/api/courses", json={"title": "空課程"}, headers=teacher).json()["course"]["course_id"]
    for c in (cid, empty):
        client.patch(f"/api/courses/{c}", json={"status": "published"}, headers=teacher)
        client.post(f"/api/courses/{c}/enrollments", json={"email": "s@example.com"}, headers=teacher)
    f = tmp_path / "v.mp4"
    f.write_bytes(b"x" * 100)
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第一講', 'upload', %s, %s, 120, 'completed' FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(f), "b" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    sql("""INSERT INTO segments (video_id, seq, start_sec, end_sec, text, language, embedding, embedding_model)
           VALUES (%s, 0, 83, 100, '外鍵用來參照另一張表的主鍵', 'zh', %s::vector, %s)""", (vid, vec(0), EMBEDDING_RULE))
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    return {"cid": cid, "empty": empty, "vid": vid, "teacher": teacher, "student": student, "sid": sid}


def sign(body: bytes) -> str:
    return base64.b64encode(hmac.new(SECRET.encode(), body, hashlib.sha256).digest()).decode()


def post_events(client, events):
    body = json.dumps({"destination": "U0", "events": events}).encode()
    return client.post("/api/line/webhook", content=body,
                       headers={"x-line-signature": sign(body), "content-type": "application/json"})


def text_event(msg, user="U-line-1", token="rt"):
    return {"type": "message", "replyToken": token, "source": {"type": "user", "userId": user},
            "message": {"type": "text", "id": "1", "text": msg}}


def postback(data, user="U-line-1"):
    return {"type": "postback", "replyToken": "rt", "source": {"type": "user", "userId": user},
            "postback": {"data": data}}


def last_text(sent):
    msgs = [m for path, p in sent if path in ("/message/reply", "/message/push") for m in p["messages"]]
    return msgs[-1]


def bind_code(client, headers, course_id=None):
    r = client.post("/api/line/bind-token", json={"course_id": course_id}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- 簽章（E1）

def test_signature(client, line):
    body = b'{"events":[]}'
    assert client.post("/api/line/webhook", content=body).status_code == 401
    r = client.post("/api/line/webhook", content=body, headers={"x-line-signature": "bad"})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "line_signature_invalid"
    # LINE 後台「Verify」送的是空事件
    assert client.post("/api/line/webhook", content=body, headers={"x-line-signature": sign(body)}).status_code == 200


def test_not_configured(client, monkeypatch):
    monkeypatch.setattr(settings, "line_channel_secret", "")
    r = client.post("/api/line/webhook", content=b"{}", headers={"x-line-signature": "x"})
    assert r.status_code == 500 and r.json()["detail"]["code"] == "line_not_configured"


# ---------------------------------------------------------------- 綁定（E2）

def test_bind_token_only_for_students(client, auth, line, course):
    assert client.post("/api/line/bind-token", json={}, headers=course["teacher"]).status_code == 403
    d = bind_code(client, course["student"])
    assert len(d["code"]) == 9 and d["code"][4] == "-"
    assert d["message"] == f"綁定 {d['code']}"
    assert d["send_url"].startswith("https://line.me/R/oaMessage/%40testbot/?")
    assert d["qr_svg"].startswith("<svg")
    # 不能拿沒修的課產生綁定碼
    other = client.post("/api/courses", json={"title": "別的課"}, headers=course["teacher"]).json()["course"]["course_id"]
    assert client.post("/api/line/bind-token", json={"course_id": other}, headers=course["student"]).status_code == 404


def test_bind_flow(client, sql, line, course):
    post_events(client, [text_event("你好")])
    assert "還沒有綁定" in last_text(line)["text"]

    post_events(client, [text_event("綁定 ABCD-EFGH")])
    assert "無效或已過期" in last_text(line)["text"]

    old = bind_code(client, course["student"])
    d = bind_code(client, course["student"])                      # 重新產生：舊的作廢
    post_events(client, [text_event(old["message"])])
    assert "無效或已過期" in last_text(line)["text"]

    post_events(client, [text_event(d["message"].lower())])       # 大小寫不拘
    assert "綁定成功" in last_text(line)["text"]
    assert sql("SELECT line_user_id, active_course_id FROM line_accounts WHERE user_id = %s",
               (course["sid"],))[0] == ("U-line-1", None)
    post_events(client, [text_event(d["message"])])               # 用過即失效
    assert "無效或已過期" in last_text(line)["text"]

    r = client.get("/api/line/binding", headers=course["student"]).json()
    assert r["bound"] is True and r["active_course"] is None

    # 選了課：網站顯示該課；課程改回草稿（學生看不到）後當作尚未選課
    sql("UPDATE line_accounts SET active_course_id = %s WHERE user_id = %s", (course["cid"], course["sid"]))
    r = client.get("/api/line/binding", headers=course["student"]).json()
    assert r["active_course"]["course_id"] == course["cid"]
    sql("UPDATE courses SET status = 'draft' WHERE course_id = %s", (course["cid"],))
    assert client.get("/api/line/binding", headers=course["student"]).json()["active_course"] is None


def test_expired_code(client, sql, line, course):
    d = bind_code(client, course["student"])
    sql("UPDATE line_bind_tokens SET created_at = now() - interval '20 minutes', expires_at = now() - interval '1 minute'")
    post_events(client, [text_event(d["message"])])
    assert "無效或已過期" in last_text(line)["text"]
    assert sql("SELECT count(*) FROM line_bind_tokens")[0][0] == 0


def test_rebind_line_account_to_another_user(client, auth, sql, line, course):
    other = auth("s2@example.com", "student")
    post_events(client, [text_event(bind_code(client, course["student"])["message"])])
    post_events(client, [text_event(bind_code(client, other)["message"])])   # 同一個 LINE 帳號改綁
    rows = sql("SELECT u.email FROM line_accounts la JOIN users u USING (user_id)")
    assert rows == [("s2@example.com",)]
    assert client.get("/api/line/binding", headers=course["student"]).json()["bound"] is False


def test_bind_with_course(client, sql, line, course):
    d = bind_code(client, course["student"], course["cid"])
    post_events(client, [text_event(d["message"])])
    assert "目前提問課程：資料庫管理" in last_text(line)["text"]
    assert sql("SELECT active_course_id FROM line_accounts")[0][0] == course["cid"]


def test_unbind(client, line, course):
    assert client.delete("/api/line/binding", headers=course["student"]).status_code == 404
    post_events(client, [text_event(bind_code(client, course["student"])["message"])])
    assert client.delete("/api/line/binding", headers=course["student"]).status_code == 200
    post_events(client, [text_event("切換課程")])
    assert "還沒有綁定" in last_text(line)["text"]


# ---------------------------------------------------------------- 切換課程（E3～E6）

def test_switch_course(client, sql, line, course):
    post_events(client, [text_event(bind_code(client, course["student"])["message"])])

    post_events(client, [text_event("什麼是外鍵")])                                   # 還沒選課（E6）
    assert "切換課程" in last_text(line)["text"]

    post_events(client, [postback(f"action=select_course&course_id={course['cid']}")])   # 沒先輸入切換課程
    assert "請先輸入「切換課程」" in last_text(line)["text"]

    post_events(client, [text_event("切換課程")])
    tpl = last_text(line)
    assert tpl["type"] == "template"
    assert [a["label"] for a in tpl["template"]["actions"]] == ["空課程", "資料庫管理"]

    post_events(client, [text_event("什麼是外鍵")])                                   # 選課途中（E6）
    assert "課程按鈕" in last_text(line)["text"]

    post_events(client, [postback(f"action=select_course&course_id={course['empty']}")])  # 沒影片（E5）
    assert "還沒有可提問的影片" in last_text(line)["text"]
    assert sql("SELECT active_course_id, chat_state FROM line_accounts")[0] == (None, "idle")

    post_events(client, [text_event("切換課程")])
    post_events(client, [postback("action=select_course&course_id=999999")])          # 偽造的 postback（E4）
    assert "沒有這門課的存取權限" in last_text(line)["text"]

    post_events(client, [text_event("切換課程")])
    post_events(client, [postback(f"action=select_course&course_id={course['cid']}")])
    assert "已切換到「資料庫管理」" in last_text(line)["text"]
    post_events(client, [text_event("目前課程")])
    assert "資料庫管理" in last_text(line)["text"]


def test_no_courses(client, auth, line):
    h = auth("lonely@example.com", "student")
    post_events(client, [text_event(bind_code(client, h)["message"])])
    post_events(client, [text_event("切換課程")])
    assert "目前沒有可切換的課程" in last_text(line)["text"]                          # E3


# ---------------------------------------------------------------- 提問（E7～E9）

def select(client, course):
    post_events(client, [text_event(bind_code(client, course["student"], course["cid"])["message"])])


def test_ask(client, sql, line, ai, course):
    select(client, course)
    post_events(client, [text_event("什麼是外鍵")])
    reply = last_text(line)["text"]
    assert reply.startswith("外鍵參照另一張表的主鍵。")
    assert f"https://ff.example/videos/{course['vid']}?t=83" in reply
    assert "01:23" in reply
    assert ("/chat/loading/start", {"chatId": "U-line-1", "loadingSeconds": 20}) in line
    row = sql("SELECT channel, conversation_id, status FROM questions")[0]
    assert row == ("line", None, "answered")
    # 網頁與 LINE 合併計算次數
    assert client.get(f"/api/courses/{course['cid']}/qa", headers=course["student"]).json()["remaining"] == 4


def test_ask_limits(client, sql, line, ai, course):
    select(client, course)
    post_events(client, [text_event("問" * (settings.question_max_chars + 1))])
    assert f"最多 {settings.question_max_chars} 個字" in last_text(line)["text"]                                  # E8
    for _ in range(5):
        sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
               VALUES (%s, %s, 'web', 'q', 'answered')""", (course["sid"], course["cid"]))
    post_events(client, [text_event("什麼是外鍵")])
    assert "已用完" in last_text(line)["text"]


def test_ask_after_revoke(client, sql, line, ai, course):
    select(client, course)
    client.delete(f"/api/courses/{course['cid']}/enrollments/{course['sid']}", headers=course["teacher"])
    assert sql("SELECT active_course_id FROM line_accounts")[0][0] is None   # 撤銷時已清除
    sql("UPDATE line_accounts SET active_course_id = %s", (course["cid"],))  # 模擬清除前就已選課
    post_events(client, [text_event("什麼是外鍵")])
    assert "不在這門課的修課名單上" in last_text(line)["text"]                         # E7
    assert sql("SELECT active_course_id FROM line_accounts")[0][0] is None


def test_ask_failed_and_history(client, sql, line, monkeypatch, ai, course):
    select(client, course)
    seen = []
    monkeypatch.setattr(qa, "generate_answer",
                        lambda q, ev, hist: seen.append(hist) or Answer("回答", [1], False))
    post_events(client, [text_event("什麼是外鍵")])
    post_events(client, [text_event("可以再舉例嗎")])
    assert seen[1] == [("什麼是外鍵", "回答")]                                           # 帶入前一題
    # 切換課程後對話紀錄清空
    post_events(client, [text_event("切換課程")])
    post_events(client, [postback(f"action=select_course&course_id={course['cid']}")])
    sql("DELETE FROM faqs")                                    # 假向量都一樣，避免命中快取
    post_events(client, [text_event("那主鍵呢")])
    assert seen[-1] == []

    from app.pipeline import PipelineError

    def boom(*a):
        raise PipelineError("generation_failed", "boom")
    monkeypatch.setattr(qa, "generate_answer", boom)
    post_events(client, [text_event("什麼是候選鍵")])
    assert "不會扣次數" in last_text(line)["text"]                                     # E9


def test_reply_falls_back_to_push(client, monkeypatch, line, course):
    calls = []

    def fake_post(path, payload):
        calls.append(path)
        return path != "/message/reply"                        # 回覆憑證逾時
    monkeypatch.setattr(line_client, "_post", fake_post)
    post_events(client, [text_event("你好")])
    assert calls == ["/message/reply", "/message/push"]


def test_format_answer_dedupes_sources():
    q = {"status": "answered", "answer_text": "答", "sources": [
        {"video_id": 1, "video_title": "A", "start_sec": 5}, {"video_id": 1, "video_title": "A", "start_sec": 5.4},
        {"video_id": None, "video_title": "已刪除", "start_sec": 1}, {"video_id": 2, "video_title": "B", "start_sec": 3725}]}
    out = bot.format_answer(q)
    assert out.count("/videos/1?t=5") == 1 and "/videos/2?t=3725" in out and "1:02:05" in out
    assert "已刪除" not in out


def test_must_change_password_blocks_line(client, sql, line, ai, course):
    """已綁定 LINE 的學生若被標記為必須改密碼（初始密碼為學號），先請他到網站改密碼，不回答問題。"""
    d = bind_code(client, course["student"], course["cid"])
    post_events(client, [text_event(f"綁定 {d['code']}")])
    sql("UPDATE users SET must_change_password = TRUE WHERE user_id = %s", (course["sid"],))
    post_events(client, [text_event("什麼是外鍵")])
    assert "修改密碼" in last_text(line)["text"]
    assert sql("SELECT count(*) FROM questions")[0][0] == 0
    post_events(client, [postback(f"action=select_course&course_id={course['cid']}")])
    assert "修改密碼" in last_text(line)["text"]


def test_delete_line_questions(client, sql, line, ai, course):
    """LINE 提問也可刪除（依課程整批）：問題、回答、引用片段永久刪除；網頁對話不受影響；課程封存後也能刪。"""
    select(client, course)
    post_events(client, [text_event("什麼是外鍵")])
    post_events(client, [text_event("那主鍵呢")])
    web = client.post(f"/api/courses/{course['cid']}/questions", headers=course["student"],
                      json={"question": "網頁上的問題"}).json()["question"]["conversation_id"]
    groups = client.get("/api/conversations", headers=course["student"]).json()["line_questions"]
    assert [(g["course_id"], g["question_count"]) for g in groups] == [(course["cid"], 2)]

    sql("UPDATE questions SET status = 'pending' WHERE channel = 'line' AND question_text = '那主鍵呢'")
    r = client.delete(f"/api/courses/{course['cid']}/line-questions", headers=course["student"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "line_questions_busy"
    sql("UPDATE questions SET status = 'answered' WHERE channel = 'line'")

    client.patch(f"/api/courses/{course['cid']}", json={"status": "archived"}, headers=course["teacher"])
    assert client.delete(f"/api/courses/{course['cid']}/line-questions", headers=course["teacher"]).status_code == 404
    r = client.delete(f"/api/courses/{course['cid']}/line-questions", headers=course["student"])
    assert r.status_code == 200 and r.json()["deleted_questions"] == 2
    assert sql("SELECT count(*) FROM questions WHERE channel = 'line'")[0][0] == 0
    assert sql("""SELECT count(*) FROM question_sources qs LEFT JOIN questions q USING (question_id)
                  WHERE q.question_id IS NULL""")[0][0] == 0
    data = client.get("/api/conversations", headers=course["student"]).json()
    assert data["line_questions"] == [] and [c["conversation_id"] for c in data["conversations"]] == [web]
    assert client.delete(f"/api/courses/{course['cid']}/line-questions", headers=course["student"]).status_code == 404
