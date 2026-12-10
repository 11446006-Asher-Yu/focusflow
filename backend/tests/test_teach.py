"""教 AI 學弟（v0.13）：開始練習、追問、最後一輪自動評分、交給老師、教師檢視、刪除、權限。

外部 AI 服務以假函式取代（向量用 one-hot、學弟與評分回傳固定內容）。
"""
import pytest

from app import teach
from app.config import settings
from app.pipeline import PipelineError
from app.pipeline.embedding import EMBEDDING_RULE
from app.pipeline.gemini import parse_reply
from app.routers import teach as teach_router


def vec(i: int) -> list[float]:
    v = [0.0] * settings.embedding_dim
    v[i] = 1.0
    return v


def pg(v):
    return "[" + ",".join(str(x) for x in v) + "]"


@pytest.fixture
def course(client, auth, sql, tmp_path):
    teacher = auth("t@example.com", "teacher")
    other_teacher = auth("t2@example.com", "teacher")
    student = auth("s@example.com", "student", name="王小明")
    outsider = auth("o@example.com", "student")
    cid = client.post("/api/courses", json={"title": "資料庫管理"}, headers=teacher).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=teacher)
    sql("INSERT INTO enrollments (course_id, student_id) SELECT %s, user_id FROM users WHERE email = 's@example.com'",
        (cid,))
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第一講', 'upload', %s, %s, 120, 'completed' FROM users WHERE email = 't@example.com'
                 RETURNING video_id""", (str(tmp_path / "v.mp4"), "b" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    for i, text in enumerate(["外鍵用來參照另一張表的主鍵", "第三正規化要消除遞移相依", "今天的作業是畫 ERD"]):
        sql("""INSERT INTO segments (video_id, seq, start_sec, end_sec, text, language, embedding, embedding_model)
               VALUES (%s, %s, %s, %s, %s, 'zh', %s::vector, %s)""",
            (vid, i, i * 20, i * 20 + 20, text, pg(vec(i)), EMBEDDING_RULE))
    return {"cid": cid, "vid": vid, "t": teacher, "t2": other_teacher, "s": student, "o": outsider}


@pytest.fixture
def ai(monkeypatch):
    calls = {"junior": [], "eval": [], "fail": None, "topics": 0}

    def junior(topic, sources, turns):
        calls["junior"].append({"topic": topic, "turns": list(turns), "n_sources": len(sources)})
        if calls["fail"] == "junior":
            raise PipelineError("teach_failed", "AI 學弟暫時無法回應")
        return teach.JsonReply({"message": f"學長姐，第 {len(turns) // 2 + 1} 個問題？"}, 100, 20)

    def evaluate(topic, sources, turns):
        calls["eval"].append({"turns": list(turns)})
        if calls["fail"] == "eval":
            raise PipelineError("teach_eval_failed", "評分服務暫時無法使用")
        fb = teach.normalize_feedback({
            "accuracy": 90, "completeness": 60, "clarity": 75, "summary": "講得不錯，但漏了主鍵。",
            "correct": [{"point": "外鍵參照別的表", "used": [1]}],
            "missing": [{"point": "外鍵參照的是主鍵", "used": [1]}],
            "wrong": [{"point": "外鍵一定要唯一", "correction": "外鍵可以重複", "used": [1]}],
        }, {s["rank"] for s in sources})
        return fb, teach.JsonReply({}, 300, 80)

    def topics(excerpts):
        calls["topics"] += 1
        return ["外鍵", "第三正規化"]

    monkeypatch.setattr(teach_router, "embed_texts", lambda texts: [vec(0)])
    monkeypatch.setattr(teach, "junior_reply", junior)
    monkeypatch.setattr(teach, "evaluate", evaluate)
    monkeypatch.setattr(teach, "suggest_topics", topics)
    monkeypatch.setattr(settings, "teach_max_rounds", 3)
    return calls


def start(client, c, headers=None, topic="外鍵"):
    return client.post(f"/api/courses/{c['cid']}/teach", json={"topic": topic}, headers=headers or c["s"])


def say(client, c, sid, text="外鍵就是參照別張表", headers=None):
    return client.post(f"/api/teach/{sid}/turns", json={"content": text}, headers=headers or c["s"])


# ---------------------------------------------------------------- 單元

def test_normalize_feedback_clamps_and_drops_unsupported():
    fb = teach.normalize_feedback({
        "accuracy": 130, "completeness": -5, "clarity": "x", "summary": " 好 ",
        "correct": [{"point": "有引用", "used": [1, 1, 9]}, {"point": "沒引用", "used": []}, "壞資料"],
        "missing": [{"point": "引用不存在的片段", "used": [7]}],
        "wrong": [{"point": "錯", "correction": "對", "used": [2]}],
    }, {1, 2})
    assert (fb["accuracy"], fb["completeness"], fb["clarity"], fb["total"]) == (100, 0, 0, 33)
    assert fb["correct"] == [{"point": "有引用", "used": [1]}]
    assert fb["missing"] == [] and fb["wrong"] == [{"point": "錯", "used": [2], "correction": "對"}]
    assert fb["summary"] == "好"


def test_parse_reply_rejects_non_json():
    raw = {"candidates": [{"content": {"parts": [{"text": '{"message": "嗨"}'}]}}],
           "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 3, "thoughtsTokenCount": 2}}
    r = parse_reply(raw, "x", "y")
    assert r.data == {"message": "嗨"} and (r.prompt_tokens, r.output_tokens) == (10, 5)
    with pytest.raises(PipelineError):
        parse_reply({"candidates": [{"content": {"parts": [{"text": "不是 JSON"}]}}]}, "x", "y")


# ---------------------------------------------------------------- 流程

def test_full_session_auto_evaluates_on_last_round(client, sql, course, ai):
    r = start(client, course)
    assert r.status_code == 201, r.text
    s = r.json()
    sid = s["session_id"]
    assert s["status"] == "active" and s["viewer"] == "owner" and "student_name" not in s
    assert [t["role"] for t in s["turns"]] == ["junior"] and s["rounds_used"] == 0
    assert s["sources"][0]["excerpt"] == "外鍵用來參照另一張表的主鍵"         # 最相近的片段排第一

    s = say(client, course, sid).json()
    assert [t["role"] for t in s["turns"]] == ["junior", "student", "junior"] and s["rounds_used"] == 1
    assert ai["junior"][-1]["turns"][-1] == {"role": "student", "content": "外鍵就是參照別張表"}
    say(client, course, sid, "第二次解釋")
    s = say(client, course, sid, "第三次解釋").json()              # 第 3 輪：不再追問，直接評分
    assert s["status"] == "finished" and s["rounds_used"] == 3
    assert s["turns"][-1] == {**s["turns"][-1], "role": "student", "content": "第三次解釋"}
    assert (s["score_accuracy"], s["score_completeness"], s["score_clarity"], s["score_total"]) == (90, 60, 75, 75)
    assert s["feedback"]["wrong"][0]["correction"] == "外鍵可以重複"
    assert len(ai["junior"]) == 3 and len(ai["eval"]) == 1
    assert sql("SELECT prompt_tokens, output_tokens FROM teach_sessions") == [(600, 140)]
    assert say(client, course, sid).status_code == 409                       # 結束後不能再解釋
    assert sql("SELECT event FROM usage_logs WHERE event = 'teach'") == [("teach",)]

    listed = client.get(f"/api/courses/{course['cid']}/teach", headers=course["s"]).json()
    assert listed["ready"] and [x["session_id"] for x in listed["sessions"]] == [sid]


def test_finish_early_and_validation(client, course, ai):
    sid = start(client, course).json()["session_id"]
    assert client.post(f"/api/teach/{sid}/finish", headers=course["s"]).status_code == 409   # 還沒解釋過
    assert say(client, course, sid, "   ").status_code == 400
    assert say(client, course, sid, "字" * (settings.teach_max_chars + 1)).status_code == 400
    say(client, course, sid)
    r = client.post(f"/api/teach/{sid}/finish", headers=course["s"])
    assert r.status_code == 200 and r.json()["status"] == "finished"
    assert start(client, course, topic="").status_code == 422
    assert start(client, course, topic="字" * 61).status_code == 422


def test_ai_failures_keep_session_usable(client, sql, course, ai):
    ai["fail"] = "junior"
    assert start(client, course).status_code == 502
    assert sql("SELECT count(*) FROM teach_sessions")[0][0] == 0             # 開場失敗不留下空練習
    ai["fail"] = None
    sid = start(client, course).json()["session_id"]
    ai["fail"] = "junior"
    assert say(client, course, sid).status_code == 502
    assert sql("SELECT count(*) FROM teach_turns WHERE session_id = %s", (sid,))[0][0] == 1   # 解釋沒寫入，可重送
    ai["fail"] = None
    say(client, course, sid)
    ai["fail"] = "eval"
    assert client.post(f"/api/teach/{sid}/finish", headers=course["s"]).status_code == 502
    assert sql("SELECT status FROM teach_sessions")[0][0] == "active"
    ai["fail"] = None
    assert client.post(f"/api/teach/{sid}/finish", headers=course["s"]).json()["status"] == "finished"


def test_course_not_ready(client, sql, course, ai):
    sql("DELETE FROM segments")
    r = start(client, course)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "course_not_ready"


# ---------------------------------------------------------------- 權限、交給老師、刪除

def finished(client, course):
    sid = start(client, course).json()["session_id"]
    say(client, course, sid)
    client.post(f"/api/teach/{sid}/finish", headers=course["s"])
    return sid


def test_access_rules(client, course, ai):
    assert start(client, course, headers=course["o"]).status_code == 404     # 沒修課
    sid = start(client, course).json()["session_id"]
    for h in (course["o"], course["t"], course["t2"]):
        assert client.get(f"/api/teach/{sid}", headers=h).status_code == 404  # 別人的、還沒交給老師
        assert say(client, course, sid, headers=h).status_code == 404
        assert client.delete(f"/api/teach/{sid}", headers=h).status_code == 404
    # 還沒結束不能交給老師
    assert client.post(f"/api/teach/{sid}/share", json={"shared": True}, headers=course["s"]).status_code == 409
    assert client.get(f"/api/courses/{course['cid']}/teach/shared", headers=course["s"]).status_code == 403


def test_share_and_teacher_view(client, course, ai):
    sid = finished(client, course)
    private = finished(client, course)                                       # 沒交的不會出現
    assert client.get(f"/api/courses/{course['cid']}/teach/shared", headers=course["t"]).json()["sessions"] == []

    r = client.post(f"/api/teach/{sid}/share", json={"shared": True}, headers=course["s"])
    assert r.status_code == 200 and r.json()["shared_at"]
    data = client.get(f"/api/courses/{course['cid']}/teach/shared", headers=course["t"]).json()
    assert [(x["session_id"], x["student_name"]) for x in data["sessions"]] == [(sid, "王小明")]
    assert data["by_topic"][0]["topic"] == "外鍵" and data["by_topic"][0]["avg_total"] == 75
    assert {g["kind"] for g in data["gaps"]} == {"missing", "wrong"}

    detail = client.get(f"/api/teach/{sid}", headers=course["t"]).json()
    assert detail["viewer"] == "teacher" and detail["student_name"] == "王小明" and len(detail["turns"]) == 3
    assert client.get(f"/api/teach/{private}", headers=course["t"]).status_code == 404
    assert client.get(f"/api/courses/{course['cid']}/teach/shared", headers=course["t2"]).status_code == 404
    assert client.get(f"/api/teach/{sid}", headers=course["t2"]).status_code == 404   # 別的老師

    # 收回後老師就看不到
    client.post(f"/api/teach/{sid}/share", json={"shared": False}, headers=course["s"])
    assert client.get(f"/api/teach/{sid}", headers=course["t"]).status_code == 404


def test_delete_removes_everything(client, sql, course, ai):
    sid = finished(client, course)
    client.post(f"/api/teach/{sid}/share", json={"shared": True}, headers=course["s"])
    assert client.delete(f"/api/teach/{sid}", headers=course["s"]).json() == {"ok": True}
    assert sql("SELECT (SELECT count(*) FROM teach_sessions), (SELECT count(*) FROM teach_turns), "
               "(SELECT count(*) FROM teach_sources)") == [(0, 0, 0)]
    assert client.get(f"/api/courses/{course['cid']}/teach/shared", headers=course["t"]).json()["sessions"] == []


def test_revoked_student_can_delete_but_not_continue(client, sql, course, ai):
    sid = start(client, course).json()["session_id"]
    sql("UPDATE enrollments SET status = 'revoked', revoked_at = now()")
    assert say(client, course, sid).status_code == 404
    assert client.delete(f"/api/teach/{sid}", headers=course["s"]).status_code == 200


# ---------------------------------------------------------------- 建議主題

def test_topics_cached_and_cleared_when_videos_change(client, sql, course, ai):
    url = f"/api/courses/{course['cid']}/teach/topics"
    assert client.get(url, headers=course["s"]).json() == {"topics": ["外鍵", "第三正規化"]}
    client.get(url, headers=course["s"])
    assert ai["topics"] == 1                                                  # 第二次讀快取
    client.delete(f"/api/courses/{course['cid']}/faqs", headers=course["t"])  # 影片內容變動時會清快取
    client.get(url, headers=course["s"])
    assert ai["topics"] == 2
    assert client.get(url, headers=course["o"]).status_code == 404
