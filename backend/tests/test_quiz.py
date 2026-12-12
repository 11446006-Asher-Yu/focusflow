"""觀念測驗（v0.17）與課程練習區設定：題目驗證、自動批改、簡答 AI 評分、AI 出題草稿、權限、練習區開關。"""
from decimal import Decimal

import pytest

from app import quiz
from app.config import settings
from app.pipeline import PipelineError
from app.pipeline.gemini import JsonReply
from app.routers import quiz as quiz_router
from tests.test_practice import course  # noqa: F401  共用 fixture（課程、兩支影片片段、學生）
from tests.test_teach import vec


CHOICE = {"qtype": "choice", "prompt": "哪個子句用來篩選資料列？", "options": ["WHERE", "ORDER BY", "GROUP BY"],
          "correct_option": 0, "explanation": "WHERE 篩選資料列。"}


# ---------------------------------------------------------------- 單元

def test_clean_question_rules():
    assert quiz.clean_question(CHOICE)["options"] == ["WHERE", "ORDER BY", "GROUP BY"]
    for bad, msg in [({**CHOICE, "options": ["A"]}, "2～6"), ({**CHOICE, "options": ["A", "A"]}, "重複"),
                     ({**CHOICE, "correct_option": 5}, "正確"), ({"qtype": "truefalse", "prompt": "x"}, "是非"),
                     ({"qtype": "fill", "prompt": "x", "accepted_answers": [" "]}, "填空"),
                     ({"qtype": "fill", "prompt": "x", "numeric_answer": "abc"}, "數字"),
                     ({"qtype": "short", "prompt": "x"}, "參考答案"), ({"qtype": "essay", "prompt": "x"}, "題型"),
                     ({**CHOICE, "prompt": "  "}, "題目")]:
        with pytest.raises(quiz.QuizError, match=msg):
            quiz.clean_question(bad)
    f = quiz.clean_question({"qtype": "fill", "prompt": "x", "numeric_answer": "1,250", "tolerance": "0.5",
                             "accepted_answers": ["一千兩百五十", ""]})
    assert f["numeric_answer"] == Decimal("1250") and f["accepted_answers"] == ["一千兩百五十"]


def test_grade_auto():
    c = quiz.clean_question(CHOICE)
    assert quiz.grade_auto(c, "0") and not quiz.grade_auto(c, "1") and not quiz.grade_auto(c, "x")
    tf = quiz.clean_question({"qtype": "truefalse", "prompt": "x", "correct_bool": False})
    assert quiz.grade_auto(tf, "false") and not quiz.grade_auto(tf, "true")
    fill = quiz.clean_question({"qtype": "fill", "prompt": "x", "accepted_answers": ["Primary Key", "主鍵"]})
    assert quiz.grade_auto(fill, " primary  key。") and quiz.grade_auto(fill, "ＰＲＩＭＡＲＹ ＫＥＹ")
    assert quiz.grade_auto(fill, "主鍵") and not quiz.grade_auto(fill, "外鍵")
    num = quiz.clean_question({"qtype": "fill", "prompt": "x", "numeric_answer": 3.14, "tolerance": 0.01})
    assert quiz.grade_auto(num, "3.15") and quiz.grade_auto(num, "３.１３") and not quiz.grade_auto(num, "3.2")
    exact = quiz.clean_question({"qtype": "fill", "prompt": "x", "numeric_answer": "12.5"})
    assert quiz.grade_auto(exact, "12.50") and not quiz.grade_auto(exact, "12.6")
    assert quiz.grade_auto(quiz.clean_question({"qtype": "fill", "prompt": "x", "numeric_answer": "25"}), "25%")
    assert quiz.answer_text(num) == "3.14（誤差 ±0.01 以內都算對）"
    assert quiz.answer_text(c) == "(A) WHERE"


# ---------------------------------------------------------------- 練習區開關

def test_practice_areas_setting(client, course):
    c = course
    co = client.get(f"/api/courses/{c['cid']}", headers=c["t"]).json()["course"]
    assert co["practice_areas"] == []
    r = client.patch(f"/api/courses/{c['cid']}", json={"practice_areas": ["quiz", "sql", "quiz"]}, headers=c["t"])
    assert r.json()["course"]["practice_areas"] == ["quiz", "sql"]
    assert client.patch(f"/api/courses/{c['cid']}", json={"practice_areas": ["python"]}, headers=c["t"]).status_code == 422
    assert client.get(f"/api/courses/{c['cid']}", headers=c["s"]).json()["course"]["practice_areas"] == ["quiz", "sql"]


# ---------------------------------------------------------------- 題目與作答

def make(client, c, body=CHOICE, headers=None):
    return client.post(f"/api/courses/{c['cid']}/quiz/questions", json=body, headers=headers or c["t"])


def test_teacher_crud_and_student_flow(client, sql, course):
    c = course
    assert make(client, c, headers=c["s"]).status_code == 403
    assert make(client, c, headers=c["t2"]).status_code == 404
    assert make(client, c, body={**CHOICE, "options": ["A"]}).json()["detail"]["code"] == "quiz_invalid"
    vid = sql("SELECT video_id FROM course_videos WHERE course_id = %s", (c["cid"],))[0][0]
    q = make(client, c, body={**CHOICE, "video_id": vid, "start_sec": 30}).json()["question"]
    assert q["status"] == "draft" and q["position"] == 1 and q["video_title"] == "第五講 SQL 查詢"
    assert make(client, c, body={**CHOICE, "video_id": 999999}).json()["detail"]["code"] == "quiz_video_invalid"
    # 建第一題時自動開啟觀念測驗
    assert client.get(f"/api/courses/{c['cid']}", headers=c["t"]).json()["course"]["practice_areas"] == ["quiz"]
    qid = q["question_id"]

    # 草稿學生看不到
    assert client.get(f"/api/courses/{c['cid']}/quiz", headers=c["s"]).json()["questions"] == []
    assert client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": "0"}, headers=c["s"]).status_code == 404
    r = client.patch(f"/api/quiz/questions/{qid}", json={"status": "published", "options": ["WHERE", "HAVING"]},
                     headers=c["t"])
    assert r.json()["question"]["options"] == ["WHERE", "HAVING"] and r.json()["question"]["status"] == "published"
    assert client.patch(f"/api/quiz/questions/{qid}", json={"correct_option": 9}, headers=c["t"]).status_code == 400

    # 學生：作答前看不到答案
    rows = client.get(f"/api/courses/{c['cid']}/quiz", headers=c["s"]).json()["questions"]
    assert len(rows) == 1 and "correct_option" not in rows[0] and "explanation" not in rows[0]
    assert rows[0]["options"] == ["WHERE", "HAVING"] and rows[0]["my_attempts"] == 0
    wrong = client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": "1"}, headers=c["s"]).json()
    assert wrong["is_correct"] is False and wrong["answer_text"] == "(A) WHERE" and wrong["start_sec"] == 30
    assert client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": "0"}, headers=c["s"]).json()["is_correct"]
    rows = client.get(f"/api/courses/{c['cid']}/quiz", headers=c["s"]).json()["questions"]
    assert rows[0]["my_attempts"] == 2 and rows[0]["my_solved"] is True and rows[0]["answer_text"] == "(A) WHERE"
    assert client.get(f"/api/courses/{c['cid']}/quiz", headers=c["o"]).status_code == 404

    # 教師試作答不記錄；統計
    assert client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": "0"}, headers=c["t"]).json()["recorded"] is False
    t = client.get(f"/api/courses/{c['cid']}/quiz", headers=c["t"]).json()["questions"][0]
    assert (t["attempts"], t["students"], t["solved"]) == (2, 1, 1)

    # 老師關掉觀念測驗：學生看不到、不能作答
    client.patch(f"/api/courses/{c['cid']}", json={"practice_areas": []}, headers=c["t"])
    assert client.get(f"/api/courses/{c['cid']}/quiz", headers=c["s"]).json() == {"questions": [], "enabled": False}
    assert client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": "0"}, headers=c["s"]).status_code == 404

    assert client.delete(f"/api/quiz/questions/{qid}", headers=c["s"]).status_code == 403
    assert client.delete(f"/api/quiz/questions/{qid}", headers=c["t"]).status_code == 200
    assert sql("SELECT count(*) FROM quiz_attempts")[0][0] == 0


def test_short_answer_ai_grading(client, sql, course, monkeypatch):
    c = course
    q = make(client, c, body={"qtype": "short", "prompt": "說明 WHERE 與 HAVING 的差別",
                              "reference_answer": "WHERE 在分組前篩選資料列，HAVING 在分組後篩選群組。",
                              "rubric": "分組前後"}).json()["question"]
    client.patch(f"/api/quiz/questions/{q['question_id']}", json={"status": "published"}, headers=c["t"])
    seen = []

    def fake(system, prompt, schema, **kw):
        seen.append(prompt)
        return JsonReply({"score": 130 if "分組前" in prompt.split("<<<")[1] else 40, "feedback": "說明了分組前後的差別。"}, 50, 10)
    monkeypatch.setattr(quiz, "generate_json", fake)
    monkeypatch.setattr(settings, "quiz_short_daily", 2)
    url = f"/api/quiz/questions/{q['question_id']}/answer"
    r = client.post(url, json={"answer": "WHERE 是分組前，HAVING 是分組後"}, headers=c["s"]).json()
    assert r["is_correct"] is True and r["score"] == 100 and r["feedback"] == "說明了分組前後的差別。"
    assert "<<<" in seen[0] and "參考答案：WHERE 在分組前" in seen[0]
    r = client.post(url, json={"answer": "不知道"}, headers=c["s"]).json()
    assert r["is_correct"] is False and r["score"] == 40
    assert client.post(url, json={"answer": "再一次"}, headers=c["s"]).json()["detail"]["code"] == "quiz_short_limit"
    assert sql("SELECT sum(prompt_tokens) FROM quiz_attempts")[0][0] == 100

    def down(*a, **kw):
        raise PipelineError("generation_unconfigured", "尚未設定 Gemini API 金鑰")
    monkeypatch.setattr(quiz, "generate_json", down)
    assert client.post(url, json={"answer": "x"}, headers=c["t"]).status_code == 503


def test_ai_draft_keeps_valid_questions_as_drafts(client, sql, course, monkeypatch):
    c = course
    monkeypatch.setattr(quiz_router, "embed_texts", lambda texts: [vec(1)])
    base = {"options": [], "correct_option": 0, "correct_bool": False, "accepted_answers": [], "numeric_answer": "",
            "tolerance": "", "reference_answer": "", "rubric": "", "explanation": "解析"}
    data = {"questions": [
        {**base, "qtype": "choice", "prompt": "JOIN 的用途？", "options": ["接表", "刪表", "建表", "改名"], "used": [1]},
        {**base, "qtype": "fill", "prompt": "3 筆各 2.5 元共 ____ 元", "numeric_answer": "7.5", "tolerance": "0.01", "used": []},
        {**base, "qtype": "choice", "prompt": "壞題", "options": ["只有一個"], "used": [1]},        # 不合格 → 丟掉
        {**base, "qtype": "short", "prompt": "沒要求的題型", "reference_answer": "x", "used": [1]},  # 題型不符 → 丟掉
    ]}
    monkeypatch.setattr(quiz, "draft", lambda focus, count, qtypes, sources: JsonReply(data, 10, 10))
    r = client.post(f"/api/courses/{c['cid']}/quiz/draft", json={"focus": "JOIN", "count": 4, "qtypes": ["choice", "fill"]},
                    headers=c["t"])
    assert r.status_code == 201
    qs = r.json()["questions"]
    assert [q["qtype"] for q in qs] == ["choice", "fill"] and r.json()["skipped"] == 2
    assert all(q["status"] == "draft" and q["ai_generated"] for q in qs)
    assert qs[0]["video_title"] == "第五講 SQL 查詢" and float(qs[0]["start_sec"]) == 60.0   # 片段 [1]＝第二段（60 秒）
    assert qs[1]["video_id"] is None and float(qs[1]["numeric_answer"]) == 7.5
    assert client.post(f"/api/courses/{c['cid']}/quiz/draft", json={"focus": "JOIN"}, headers=c["s"]).status_code == 403
    data["questions"] = data["questions"][2:]
    assert client.post(f"/api/courses/{c['cid']}/quiz/draft", json={"focus": "JOIN", "qtypes": ["choice"]},
                       headers=c["t"]).json()["detail"]["code"] == "quiz_draft_invalid"
