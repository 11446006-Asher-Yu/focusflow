"""校園地圖對話狀態（v0.22）：依學生的進度挑出老師、阿棠、小傅的開場話題，題目不外洩答案。"""
from psycopg.types.json import Jsonb
import pytest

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


def test_teach_check_reward_first_correct_try_once_per_session(client, course, sql):
    """老師驗收答對發學分幣：只算練習結束後第一次作答、同一次練習只發一次、別人的練習或太久以前的不算。"""
    c = course
    cid = c["cid"]
    client.patch(f"/api/courses/{cid}", json={"practice_areas": ["quiz"]}, headers=c["t"])
    q1 = _publish(client, c, CHOICE)
    q2 = _publish(client, c, {**CHOICE, "prompt": "ORDER BY 的用途是什麼？", "options": ["排序", "篩選"]})
    q3 = _publish(client, c, {**CHOICE, "prompt": "GROUP BY 的用途是什麼？", "options": ["分組", "排序"]})
    q4 = _publish(client, c, {**CHOICE, "prompt": "HAVING 的用途是什麼？", "options": ["篩選分組", "排序"]})
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]

    def session(age="0 hours", user=sid):
        return sql(f"""INSERT INTO teach_sessions (user_id, course_id, topic, status, finished_at, score_total)
                       VALUES (%s, %s, 'WHERE', 'finished', now() - interval '{age}', 80) RETURNING session_id""",
                   (user, cid))[0][0]

    def answer(qid, value, check, who="s"):
        r = client.post(f"/api/quiz/questions/{qid}/answer", json={"answer": value, "teach_check": check}, headers=c[who])
        assert r.status_code == 200
        return r.json()

    def coins():
        return sql("SELECT count(*), COALESCE(sum(amount), 0) FROM coin_transactions WHERE user_id = %s AND source_type = 'teach_check'",
                   (sid,))[0]

    s1 = session()
    r = answer(q1, "0", s1)
    assert r["is_correct"] and r["reward"]["amount"] == 5 and r["reward"]["label"] == "老師驗收答對"
    assert answer(q2, "0", s1)["reward"] is None                       # 同一次練習只發一次
    assert coins() == (1, 5)

    s2 = session()
    assert answer(q3, "1", s2)["reward"] is None                       # 答錯
    assert answer(q3, "0", s2)["reward"] is None                       # 答錯後重答答對不發
    assert answer(q4, "0", session("4 days"))["reward"] is None        # 太久以前的練習
    s2_other = session(user=sql("SELECT user_id FROM users WHERE email = 's2@example.com'")[0][0])
    assert answer(q2, "0", s2_other)["reward"] is None                 # 別人的練習
    assert answer(q2, "0", None)["reward"] is None                     # 一般作答不發
    assert coins() == (1, 5)


@pytest.mark.parametrize("previously_completed", [False, True])
def test_rewatching_an_old_video_counts_as_recent(client, course, sql, previously_completed):
    """以前看過的影片（第一次打開超過 7 天）今天重看，阿棠仍要出看完影片的檢查題。"""
    c = course
    cid, url = c["cid"], f"/api/courses/{course['cid']}/world/dialogue"
    vid = _video(sql, cid)
    client.patch(f"/api/courses/{cid}", json={"practice_areas": ["quiz"]}, headers=c["t"])
    qid = _publish(client, c, {**CHOICE, "video_id": vid})
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    sql("""INSERT INTO video_views (student_id, video_id, first_opened_at, last_opened_at, completed_at)
           VALUES (%s, %s, now() - interval '20 days', now() - interval '20 days',
                   CASE WHEN %s THEN now() - interval '19 days' ELSE NULL END)""", (sid, vid, previously_completed))
    before = sql("SELECT first_opened_at, completed_at FROM video_views WHERE student_id = %s AND video_id = %s", (sid, vid))[0]
    assert client.get(url, headers=c["s"]).json()["recent_video"] is None       # 太久以前看的

    r = client.post(f"/api/videos/{vid}/views", json={"completed": False, "course_id": cid}, headers=c["s"])
    assert r.status_code == 200
    d = client.get(url, headers=c["s"]).json()
    assert d["recent_video"]["video_id"] == vid and d["video_check"]["question_id"] == qid
    after = sql("SELECT first_opened_at, completed_at, last_opened_at FROM video_views WHERE student_id = %s AND video_id = %s", (sid, vid))[0]
    assert after[:2] == before  # 第一次打開與原完成時間不變，學分幣的判斷不受影響
    assert after[2] > before[0]
    assert r.json()["completed_now"] is False and r.json()["reward"] is None


def test_rewatching_selects_the_most_recent_video_without_repeating_open_logs(client, course, sql):
    c, cid = course, course["cid"]
    old = _video(sql, cid)
    new = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                 SELECT uploaded_by, '另一支影片', 'upload', file_path, %s, 600, 'completed'
                 FROM videos WHERE video_id = %s RETURNING video_id""", ('d' * 64, old))[0][0]
    sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, 2)", (cid, new))
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    client.post(f"/api/videos/{old}/views", json={"course_id": cid}, headers=c["s"])
    sql("""UPDATE video_views SET first_opened_at = now() - interval '20 days',
           last_opened_at = now() - interval '20 days', completed_at = now() - interval '19 days'
           WHERE student_id = %s AND video_id = %s""", (sid, old))
    sql("""INSERT INTO video_views (student_id, video_id, first_opened_at, last_opened_at, completed_at)
           VALUES (%s, %s, now() - interval '2 days', now() - interval '2 days', now() - interval '1 day')""", (sid, new))
    url = f"/api/courses/{cid}/world/dialogue"
    assert client.get(url, headers=c["s"]).json()["recent_video"]["video_id"] == new
    response = client.post(f"/api/videos/{old}/views", json={"course_id": cid}, headers=c["s"])
    assert response.status_code == 200
    assert client.get(url, headers=c["s"]).json()["recent_video"]["video_id"] == old
    assert sql("SELECT count(*) FROM usage_logs WHERE user_id = %s AND event = 'video_open'", (sid,))[0][0] == 1
