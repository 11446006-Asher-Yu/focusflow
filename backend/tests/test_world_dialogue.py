"""校園地圖對話狀態（v0.22）：依學生的進度挑出老師、阿棠、小傅的開場話題，題目不外洩答案。"""
from psycopg.types.json import Jsonb

from tests.test_practice import course  # noqa: F401  共用 fixture（課程、一支影片、學生）

CHOICE = {"qtype": "choice", "prompt": "WHERE 子句的用途是什麼？", "options": ["篩選資料列", "排序"],
          "correct_option": 0, "explanation": "WHERE 篩選資料列。"}


def _video(sql, cid):
    return sql("SELECT video_id FROM course_videos WHERE course_id = %s", (cid,))[0][0]


def _publish(client, c, body):
    qid = client.post(f"/api/courses/{c['cid']}/quiz/questions", json=body, headers=c["t"]).json()["question"]["question_id"]
    assert client.patch(f"/api/quiz/questions/{qid}", json={"status": "published"}, headers=c["t"]).status_code == 200
    return qid


def test_empty_state_and_permissions(client, course):
    c = course
    url = f"/api/courses/{c['cid']}/world/dialogue"
    r = client.get(url, headers=c["s"])
    assert r.status_code == 200 and all(v is None for v in r.json().values())
    assert client.get(url, headers=c["t"]).json()["assignment"] is None        # 教師：空狀態
    assert client.get(url, headers=c["o"]).status_code in (403, 404)           # 沒修課


def test_dialogue_state_picks_topics(client, course, sql):
    c = course
    cid, url = c["cid"], f"/api/courses/{course['cid']}/world/dialogue"
    vid = _video(sql, cid)
    client.patch(f"/api/courses/{cid}", json={"practice_areas": ["quiz"]}, headers=c["t"])
    qid = _publish(client, c, {**CHOICE, "video_id": vid})
    _publish(client, c, {"qtype": "short", "prompt": "說明 JOIN", "reference_answer": "接表"})   # 簡答題不會被挑中
    aid = client.post(f"/api/courses/{cid}/teach/assignments", json={"topic": "第三正規化"},
                      headers=c["t"]).json()["assignment"]["assignment_id"]
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    sid2 = sql("SELECT user_id FROM users WHERE email = 's2@example.com'")[0][0]
    sql("INSERT INTO video_views (student_id, video_id, completed_at) VALUES (%s, %s, now())", (sid, vid))
    sql("""INSERT INTO peer_questions (course_id, asker_id, title, body) VALUES (%s, %s, 'LEFT JOIN 怎麼用', '不懂')""",
        (cid, sid2))
    sql("""INSERT INTO teach_sessions (user_id, course_id, topic, status, finished_at, score_total, feedback)
           VALUES (%s, %s, 'WHERE', 'finished', now(), 80, %s)""",
        (sid, cid, Jsonb({"summary": "", "correct": [], "wrong": [],
                          "missing": [{"point": "WHERE 在 GROUP BY 之前執行", "used": [1]}]})))

    d = client.get(url, headers=c["s"]).json()
    assert d["assignment"]["assignment_id"] == aid and d["assignment"]["topic"] == "第三正規化"
    assert d["recent_video"]["video_id"] == vid
    for key in ("video_check", "pop_quiz", "teach_check"):
        q = d[key]
        assert q["question_id"] == qid and q["qtype"] == "choice"
        assert "correct_option" not in q and "explanation" not in q          # 作答前不給答案
    assert d["open_peer"]["title"] == "LEFT JOIN 怎麼用" and d["open_peer"]["open_count"] == 1
    assert d["recent_teach"]["topic"] == "WHERE" and d["recent_teach"]["score_total"] == 80
    assert d["junior_gap"] == {"topic": "WHERE", "point": "WHERE 在 GROUP BY 之前執行"}

    # 提問者本人看不到自己的問題；完成老師的題目後就不再轉述；回答過的信箱問題不再邀請
    d2 = client.get(url, headers=c["s2"]).json()
    assert d2["open_peer"] is None and d2["recent_video"] is None and d2["recent_teach"] is None
    sql("""INSERT INTO teach_sessions (user_id, course_id, topic, status, finished_at, assignment_id)
           VALUES (%s, %s, '第三正規化', 'finished', now(), %s)""", (sid, cid, aid))
    pq = sql("SELECT peer_question_id FROM peer_questions WHERE course_id = %s", (cid,))[0][0]
    sql("INSERT INTO peer_answers (peer_question_id, author_id, body) VALUES (%s, %s, '用 LEFT JOIN')", (pq, sid))
    d = client.get(url, headers=c["s"]).json()
    assert d["assignment"] is None and d["open_peer"] is None

    # 關閉觀念測驗後不出題，但其他話題照常
    client.patch(f"/api/courses/{cid}", json={"practice_areas": []}, headers=c["t"])
    d = client.get(url, headers=c["s"]).json()
    assert d["pop_quiz"] is None and d["video_check"] is None and d["teach_check"] is None
    assert d["recent_video"] is not None and d["recent_teach"] is not None
