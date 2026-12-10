"""SQL 練習區 API（v0.14）：AI 出題草稿→驗證→上架、學生看不到答案、執行與提交批改、教師統計、權限。

AI 出題以假函式取代；SQL 實際在測試資料庫的暫時 schema 執行（一律 ROLLBACK）。
"""
import pytest

from app import practice
from app.config import settings
from app.pipeline import PipelineError
from app.pipeline.embedding import EMBEDDING_RULE
from app.pipeline.gemini import JsonReply
from app.routers import practice as practice_router

SCHEMA = """CREATE TABLE customer (cust_id INT PRIMARY KEY, name VARCHAR(20), city VARCHAR(10));
CREATE TABLE orders (order_id INT PRIMARY KEY, cust_id INT REFERENCES customer, amount INT);
INSERT INTO customer VALUES (1, '王小明', '台北'), (2, '李小華', '台中'), (3, '陳大文', '台北');
INSERT INTO orders VALUES (10, 1, 100), (11, 1, 200), (12, 2, 50);"""

DRAFT = {
    "title": "客戶訂單", "description": "一家小店的客戶與訂單", "schema_sql": SCHEMA,
    "problems": [
        {"title": "台北客戶", "prompt": "列出住在台北的客戶姓名，依 cust_id 排序", "answer_sql":
         "SELECT name FROM customer WHERE city = '台北' ORDER BY cust_id;", "order_matters": True,
         "hint": "用 WHERE", "used": [1, 99]},
        {"title": "消費總額", "prompt": "每位有訂單的客戶姓名與消費總額", "answer_sql":
         "SELECT c.name, sum(o.amount) FROM customer c JOIN orders o ON o.cust_id = c.cust_id GROUP BY c.name",
         "order_matters": False, "hint": "JOIN 後 GROUP BY", "used": [2]},
        {"title": "壞題", "prompt": "這題答案有錯", "answer_sql": "SELECT nope FROM customer",
         "order_matters": False, "hint": "", "used": []},
    ],
}


def vec(i):
    v = [0.0] * settings.embedding_dim
    v[i] = 1.0
    return v


def pg(v):
    return "[" + ",".join(str(x) for x in v) + "]"


@pytest.fixture
def course(client, auth, sql, tmp_path):
    t = auth("t@example.com", "teacher")
    t2 = auth("t2@example.com", "teacher")
    s = auth("s@example.com", "student", name="王同學")
    s2 = auth("s2@example.com", "student", name="李同學")
    o = auth("o@example.com", "student")
    cid = client.post("/api/courses", json={"title": "資料庫管理"}, headers=t).json()["course"]["course_id"]
    client.patch(f"/api/courses/{cid}", json={"status": "published"}, headers=t)
    sql("INSERT INTO enrollments (course_id, student_id) SELECT %s, user_id FROM users "
        "WHERE email IN ('s@example.com', 's2@example.com')", (cid,))
    vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT user_id, '第五講 SQL 查詢', 'upload', %s, %s, 600, 'completed' FROM users
                 WHERE email = 't@example.com' RETURNING video_id""", (str(tmp_path / "v.mp4"), "c" * 64))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 1)", (cid, vid))
    for i, text in enumerate(["WHERE 用來篩選資料列", "JOIN 把兩張表接起來，GROUP BY 分組加總"]):
        sql("""INSERT INTO segments (video_id, seq, start_sec, end_sec, text, language, embedding, embedding_model)
               VALUES (%s, %s, %s, %s, %s, 'zh', %s::vector, %s)""",
            (vid, i, i * 60, i * 60 + 60, text, pg(vec(i)), EMBEDDING_RULE))
    return {"cid": cid, "t": t, "t2": t2, "s": s, "s2": s2, "o": o}


@pytest.fixture
def ai(monkeypatch):
    calls = {"draft": [], "data": DRAFT, "fail": False}

    def draft(focus, count, sources):
        calls["draft"].append({"focus": focus, "count": count, "sources": sources})
        if calls["fail"]:
            raise PipelineError("practice_draft_failed", "AI 出題服務暫時無法使用")
        return JsonReply(calls["data"], 1000, 500)

    monkeypatch.setattr(practice_router, "embed_texts", lambda texts: [vec(0)])
    monkeypatch.setattr(practice, "draft", draft)
    monkeypatch.setattr(settings, "practice_runs_per_minute", 1000)
    return calls


def make_set(client, c):
    r = client.post(f"/api/courses/{c['cid']}/practice/draft", json={"focus": "WHERE 與 JOIN", "count": 3},
                    headers=c["t"])
    assert r.status_code == 201, r.text
    return r.json()


def publish_all(client, c, data):
    for p in data["problems"]:
        if p["answer_checked_at"]:
            client.patch(f"/api/practice/problems/{p['problem_id']}", json={"status": "published"}, headers=c["t"])
    r = client.patch(f"/api/practice/sets/{data['set_id']}", json={"status": "published"}, headers=c["t"])
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- AI 出題與審核

def test_ai_draft_is_validated_and_unpublished(client, course, ai):
    data = make_set(client, course)
    assert data["status"] == "draft" and data["ai_generated"] and data["schema_sql"] == SCHEMA
    p1, p2, bad = data["problems"]
    assert all(p["status"] == "draft" for p in data["problems"])
    assert p1["answer_checked_at"] and p2["answer_checked_at"]
    assert bad["answer_checked_at"] is None and "nope" in bad["check_error"]
    assert p1["answer_sql"].endswith("ORDER BY cust_id")                       # 結尾分號去掉
    assert [s["excerpt"] for s in p1["sources"]] == ["WHERE 用來篩選資料列"]   # 不存在的片段編號 99 被丟掉
    assert ai["draft"][0]["count"] == 3 and ai["draft"][0]["sources"][0]["rank"] == 1

    # 驗證失敗的題目不能上架；改好答案後可以
    r = client.patch(f"/api/practice/problems/{bad['problem_id']}", json={"status": "published"}, headers=course["t"])
    assert r.status_code == 409
    r = client.patch(f"/api/practice/problems/{bad['problem_id']}",
                     json={"answer_sql": "SELECT name FROM customer", "status": "published"}, headers=course["t"])
    assert r.status_code == 200 and r.json()["check_error"] is None
    # 題組裡沒有上架的題目時不能上架題組
    s2 = client.post(f"/api/courses/{course['cid']}/practice", headers=course["t"],
                     json={"title": "空題組", "schema_sql": SCHEMA}).json()
    assert client.patch(f"/api/practice/sets/{s2['set_id']}", json={"status": "published"},
                        headers=course["t"]).status_code == 409


def test_ai_draft_failures(client, course, ai):
    ai["fail"] = True
    assert client.post(f"/api/courses/{course['cid']}/practice/draft", json={"focus": "JOIN"},
                       headers=course["t"]).status_code == 502
    ai["fail"] = False
    ai["data"] = {**DRAFT, "schema_sql": "DROP TABLE users;"}
    r = client.post(f"/api/courses/{course['cid']}/practice/draft", json={"focus": "JOIN"}, headers=course["t"])
    assert r.status_code == 502 and r.json()["detail"]["code"] == "practice_draft_invalid"
    assert client.post(f"/api/courses/{course['cid']}/practice/draft", json={"focus": "JOIN"},
                       headers=course["s"]).status_code == 403


def test_schema_change_rechecks_answers(client, course, ai):
    data = publish_all(client, course, make_set(client, course))
    assert data["status"] == "published"
    new_schema = SCHEMA.replace("city VARCHAR(10)", "town VARCHAR(10)").replace("台北", "台北")
    r = client.patch(f"/api/practice/sets/{data['set_id']}", json={"schema_sql": new_schema}, headers=course["t"])
    out = r.json()
    p1 = out["problems"][0]                                  # 用到 city 的題目失敗並自動下架
    assert p1["status"] == "draft" and p1["answer_checked_at"] is None and "city" in p1["check_error"]
    assert out["problems"][1]["status"] == "published"
    assert {x["ok"] for x in out["recheck"]} == {True, False}
    r = client.patch(f"/api/practice/sets/{data['set_id']}", json={"schema_sql": "CREATE FUNCTION x() RETURNS int"},
                     headers=course["t"])
    assert r.status_code == 400


# ---------------------------------------------------------------- 學生

def test_student_view_hides_answers_and_drafts(client, course, ai):
    data = make_set(client, course)
    sid = data["set_id"]
    assert client.get(f"/api/courses/{course['cid']}/practice", headers=course["s"]).json()["sets"] == []
    assert client.get(f"/api/practice/sets/{sid}", headers=course["s"]).status_code == 404     # 草稿看不到
    publish_all(client, course, data)
    listed = client.get(f"/api/courses/{course['cid']}/practice", headers=course["s"]).json()["sets"]
    assert listed[0]["problem_count"] == 2 and listed[0]["solved_count"] == 0
    view = client.get(f"/api/practice/sets/{sid}", headers=course["s"]).json()
    assert view["viewer"] == "student" and "schema_sql" not in view
    assert len(view["problems"]) == 2                                         # 壞題沒上架
    assert all("answer_sql" not in p and "sources" not in p for p in view["problems"])
    tables = client.get(f"/api/practice/sets/{sid}/tables", headers=course["s"]).json()["tables"]
    assert [t["name"] for t in tables] == ["customer", "orders"]
    bad = data["problems"][2]["problem_id"]
    assert client.post(f"/api/practice/problems/{bad}/submit", json={"sql": "SELECT 1"},
                       headers=course["s"]).status_code == 404               # 沒上架的題目不能提交
    for h in (course["o"], course["t2"]):
        assert client.get(f"/api/practice/sets/{sid}", headers=h).status_code == 404


def test_run_and_submit(client, sql, course, ai):
    data = publish_all(client, course, make_set(client, course))
    sid, p1, p2 = data["set_id"], data["problems"][0]["problem_id"], data["problems"][1]["problem_id"]
    r = client.post(f"/api/practice/sets/{sid}/run", json={"sql": "SELECT * FROM customer"}, headers=course["s"]).json()
    assert r["ok"] and len(r["rows"]) == 3
    r = client.post(f"/api/practice/sets/{sid}/run", json={"sql": "DELETE FROM customer"}, headers=course["s"]).json()
    assert not r["ok"]

    wrong = client.post(f"/api/practice/problems/{p2}/submit", headers=course["s"],
                        json={"sql": "SELECT c.name, o.amount FROM customer c JOIN orders o ON o.cust_id = c.cust_id"}).json()
    assert not wrong["correct"] and wrong["expected_rows"] == 2 and len(wrong["result"]["rows"]) == 3
    assert wrong["sources"][0]["excerpt"].startswith("JOIN")                  # 答錯時附相關影片片段
    order = client.post(f"/api/practice/problems/{p1}/submit", headers=course["s"],
                        json={"sql": "SELECT name FROM customer WHERE city = '台北' ORDER BY cust_id DESC"}).json()
    assert not order["correct"] and "順序" in order["message"]
    ok = client.post(f"/api/practice/problems/{p2}/submit", headers=course["s"],
                     json={"sql": "select name, sum(amount) as total from customer natural join orders group by name;"}).json()
    assert ok["correct"] and ok["sources"] == []
    assert sql("SELECT count(*), count(*) FILTER (WHERE is_correct) FROM practice_attempts") == [(3, 1)]

    view = client.get(f"/api/practice/sets/{sid}", headers=course["s"]).json()
    assert [(p["solved"], p["attempts"]) for p in view["problems"]] == [(False, 1), (True, 2)]
    assert view["problems"][1]["last_sql"].startswith("select name")
    assert client.post(f"/api/practice/problems/{p1}/submit", json={"sql": " ; "},
                       headers=course["s"]).status_code == 400


def test_throttle(client, course, ai, monkeypatch):
    data = publish_all(client, course, make_set(client, course))
    monkeypatch.setattr(settings, "practice_runs_per_minute", 2)
    practice_router._runs.clear()
    codes = [client.post(f"/api/practice/sets/{data['set_id']}/run", json={"sql": "SELECT 1"},
                         headers=course["s"]).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


# ---------------------------------------------------------------- 教師統計

def test_teacher_stats(client, course, ai):
    data = publish_all(client, course, make_set(client, course))
    p2 = data["problems"][1]["problem_id"]
    client.post(f"/api/practice/problems/{p2}/submit", json={"sql": "SELECT name FROM customer"}, headers=course["s"])
    client.post(f"/api/practice/problems/{p2}/submit", headers=course["s"],
                json={"sql": "SELECT c.name, sum(o.amount) FROM customer c JOIN orders o USING (cust_id) GROUP BY c.name"})
    st = client.get(f"/api/practice/sets/{data['set_id']}/stats", headers=course["t"]).json()
    assert st["published_problems"] == 2
    rows = {x["name"]: x for x in st["students"]}
    assert rows["王同學"]["solved"] == 1 and rows["王同學"]["attempts"] == 2
    assert rows["李同學"]["attempts"] == 0                                     # 沒作答的也列出
    assert st["recent_wrong"][0]["sql_text"] == "SELECT name FROM customer"
    detail = client.get(f"/api/practice/sets/{data['set_id']}", headers=course["t"]).json()
    assert detail["problems"][1]["stats"] == {"attempts": 2, "students": 1, "solved": 1}
    assert client.get(f"/api/practice/sets/{data['set_id']}/stats", headers=course["s"]).status_code == 403
    assert client.get(f"/api/practice/sets/{data['set_id']}/stats", headers=course["t2"]).status_code == 404


def test_delete_problem_and_set(client, sql, course, ai):
    data = publish_all(client, course, make_set(client, course))
    for p in data["problems"][:2]:
        out = client.delete(f"/api/practice/problems/{p['problem_id']}", headers=course["t"]).json()
    assert out["status"] == "draft"                                           # 沒有上架的題目 → 題組自動下架
    assert client.delete(f"/api/practice/sets/{data['set_id']}", headers=course["s"]).status_code == 403
    assert client.delete(f"/api/practice/sets/{data['set_id']}", headers=course["t"]).json() == {"ok": True}
    assert sql("SELECT count(*) FROM practice_problems")[0][0] == 0


def test_manual_set_and_problem(client, course, ai):
    s = client.post(f"/api/courses/{course['cid']}/practice", headers=course["t"],
                    json={"title": "手動題組", "description": "自己出的", "schema_sql": SCHEMA}).json()
    assert not s["ai_generated"] and s["problems"] == []
    out = client.post(f"/api/practice/sets/{s['set_id']}/problems", headers=course["t"],
                      json={"title": "全部客戶", "prompt": "列出所有客戶", "answer_sql": "SELECT * FROM customer;"}).json()
    assert out["problems"][0]["answer_checked_at"] and out["problems"][0]["position"] == 1
    out = client.post(f"/api/practice/sets/{s['set_id']}/problems", headers=course["t"],
                      json={"title": "沒資料", "prompt": "x", "answer_sql": "SELECT * FROM customer WHERE false"}).json()
    assert out["problems"][1]["answer_checked_at"] is None and "沒有回傳" in out["problems"][1]["check_error"]
    bad = client.post(f"/api/courses/{course['cid']}/practice", headers=course["t"],
                      json={"title": "壞", "schema_sql": "CREATE TABLE a (id int); SELECT pg_sleep(1);"})
    assert bad.status_code == 400
    assert client.post(f"/api/courses/{course['cid']}/practice", headers=course["s"],
                       json={"title": "x", "schema_sql": SCHEMA}).status_code == 403
