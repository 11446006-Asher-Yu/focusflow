"""貨幣系統（v0.18，docs/currency-plan.md）：發獎、不重複、購買、退款、教師發放扣回、獎勵規則、交流信箱、帳本不可改。"""
import uuid

import psycopg
import pytest

from app import qa
from app.db import pool
from tests.test_teach import ai, course, say, start  # noqa: F401  共用 fixture


def balance(client, headers):
    return client.get("/api/wallet", headers=headers).json()["balance"]


def watch(client, sql, c, ago_sec=600):
    """開啟影片 → 把開啟時間往前調 → 標記看完。"""
    client.post(f"/api/videos/{c['vid']}/views", json={"course_id": c["cid"]}, headers=c["s"])
    sql("UPDATE video_views SET first_opened_at = now() - make_interval(secs => %s) WHERE video_id = %s",
        (ago_sec, c["vid"]))
    return client.post(f"/api/videos/{c['vid']}/views", json={"completed": True, "course_id": c["cid"]},
                       headers=c["s"]).json()


PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def audit(sql):
    return sql("SELECT * FROM v_wallet_audit")


# ---------------------------------------------------------------- 看影片

def test_video_reward_once_and_needs_watch_time(client, sql, course):
    c = course
    r = watch(client, sql, c)
    assert r["completed_now"] and r["reward"]["amount"] == 10 and r["reward"]["label"] == "看完影片"
    assert balance(client, c["s"]) == 10
    # 再按一次完成：不重複
    again = client.post(f"/api/videos/{c['vid']}/views", json={"completed": True}, headers=c["s"]).json()
    assert again["reward"] is None and balance(client, c["s"]) == 10
    assert audit(sql) == []


def test_video_too_fast_is_completed_without_reward(client, sql, course):
    r = watch(client, sql, course, ago_sec=10)        # 影片 120 秒，至少要 60 秒
    assert r["completed_now"] and r["reward"] is None
    assert balance(client, course["s"]) == 0


def test_no_daily_cap_by_default(client, sql, course, tmp_path):
    c = course
    for i in range(8):
        vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                     SELECT user_id, %s, 'upload', %s, %s, 120, 'completed' FROM users WHERE email = 't@example.com'
                     RETURNING video_id""", (f"第{i}講", str(tmp_path / f"{i}.mp4"), f"{i:064d}"))[0][0]
        sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, %s)", (c["cid"], vid, i + 2))
        watch(client, sql, {**c, "vid": vid})
    assert balance(client, c["s"]) == 80      # 8 支都有獎勵，沒有每日上限


def test_course_daily_cap_and_disabled_rule(client, sql, course, tmp_path):
    c = course
    r = client.put(f"/api/courses/{c['cid']}/reward-rules/video_complete",
                   json={"amount": 10, "daily_cap": 15}, headers=c["t"])
    assert r.status_code == 200
    vids = []
    for i in range(3):
        vid = sql("""INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec, status)
                     SELECT user_id, %s, 'upload', %s, %s, 120, 'completed' FROM users WHERE email = 't@example.com'
                     RETURNING video_id""", (f"第{i}講", str(tmp_path / f"{i}.mp4"), f"{i:064d}"))[0][0]
        sql("INSERT INTO course_videos (course_id, video_id, position) VALUES (%s, %s, %s)", (c["cid"], vid, i + 2))
        vids.append(vid)
    amounts = [(watch(client, sql, {**c, "vid": v})["reward"] or {}).get("amount") for v in vids]
    assert amounts == [10, 5, None]           # 上限 15：第二支只補到 15
    # 停用
    client.put(f"/api/courses/{c['cid']}/reward-rules/video_complete", json={"amount": 10, "enabled": False}, headers=c["t"])
    assert watch(client, sql, c)["reward"] is None


def test_unenrolled_and_teacher_get_nothing(client, sql, course):
    c = course
    sql("UPDATE enrollments SET status = 'revoked', revoked_at = now() WHERE course_id = %s", (c["cid"],))
    with pool.connection() as conn, conn.cursor() as cur:
        from app import coins
        uid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
        assert coins.award(cur, uid, "video_complete", "video:999", c["cid"]) is None
        tid = sql("SELECT user_id FROM users WHERE email = 't@example.com'")[0][0]
        assert coins.award(cur, tid, "ask", "question:1", None) is None


# ---------------------------------------------------------------- 問 AI

def _question(sql, c, text="什麼是外鍵？"):
    return sql("""INSERT INTO questions (user_id, course_id, channel, question_text, status)
                  SELECT user_id, %s, 'web', %s, 'pending' FROM users WHERE email = 's@example.com'
                  RETURNING question_id""", (c["cid"], text))[0][0]


def test_ask_reward_rules(client, sql, course):
    c = course
    qa._finish(_question(sql, c), "answered", "外鍵參照主鍵", [])
    assert balance(client, c["s"]) == 2
    qa._finish(_question(sql, c), "answered", "同一題再問", [])          # 同天同題只算一次
    qa._finish(_question(sql, c, "第三正規化？"), "answered", "答", [], from_faq=True)   # 快取命中不算
    qa._finish(_question(sql, c, "看不懂"), "no_match", None, [])
    qa._finish(_question(sql, c, "壞掉"), "failed", None, [], error_code="x")
    assert balance(client, c["s"]) == 2
    qa._finish(_question(sql, c, "什麼是主鍵？"), "answered", "答", [])
    assert balance(client, c["s"]) == 4


# ---------------------------------------------------------------- 教 AI 學弟

def test_teach_reward_by_score_and_topup(client, sql, course, ai):
    c = course
    sid = start(client, c).json()["session_id"]
    for _ in range(3):
        say(client, c, sid)
    # 假評分：90/60/75 → 總分 75 → 15
    assert balance(client, c["s"]) == 15
    # 同主題同天再練一次，改成高分 → 只補差額 10
    ai_total = sql("SELECT score_total FROM teach_sessions WHERE session_id = %s", (sid,))[0][0]
    assert ai_total == 75
    sid2 = start(client, c).json()["session_id"]
    for _ in range(3):
        say(client, c, sid2)
    assert balance(client, c["s"]) == 15      # 同分不補
    # 同主題同天第三次拿到 85 分 → 補到 25，只發差額 10
    from app import coins
    uid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    with pool.connection() as conn, conn.cursor() as cur:
        rewards = coins.teach_reward(cur, {"session_id": 990001, "user_id": uid, "course_id": c["cid"],
                                           "topic": "外鍵", "score_total": 85, "assignment_id": None})
    assert [r["amount"] for r in rewards] == [10]   # 25 - 15
    assert balance(client, c["s"]) == 25 and audit(sql) == []


# ---------------------------------------------------------------- 商店

@pytest.fixture
def shop(client, auth, sql, course):
    admin = auth("a@example.com", "admin")
    r = client.post("/api/shop/items", json={"item_type": "furniture", "asset_key": "sofa-red", "title": "紅沙發",
                                             "price": 30}, headers=admin)
    assert r.status_code == 201
    item = r.json()["item_id"]
    # 家具要先有圖片才能上架
    assert client.post(f"/api/shop/items/{item}/status", json={"status": "published"}, headers=admin).status_code == 409
    assert client.post(f"/api/shop/items/{item}/image", files={"file": ("a.png", PNG, "image/png")},
                       headers=admin).status_code == 200
    assert client.post(f"/api/shop/items/{item}/status", json={"status": "published"}, headers=admin).status_code == 200
    return {**course, "admin": admin, "item": item}


def grant(client, c, amount, headers=None, request_id=None):
    sid = client.get(f"/api/courses/{c['cid']}/coins/students", headers=c["t"]).json()["students"][0]["user_id"]
    return client.post(f"/api/courses/{c['cid']}/coins/adjust",
                       json={"student_id": sid, "amount": amount, "reason": "課堂表現",
                             "request_id": request_id or uuid.uuid4().hex}, headers=headers or c["t"])


def test_purchase_flow(client, sql, shop):
    c = shop
    r = client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "insufficient_balance"
    assert grant(client, c, 50).status_code == 200
    r = client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])
    assert r.status_code == 200 and r.json()["balance"] == 20
    again = client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])
    assert again.status_code == 409 and again.json()["detail"]["code"] == "already_owned"
    items = client.get("/api/shop/items", headers=c["s"]).json()
    assert items["balance"] == 20 and items["items"][0]["owned"] is True
    assert [i["title"] for i in client.get("/api/me/items", headers=c["s"]).json()["items"]] == ["紅沙發"]
    # 退款 → 收藏移除、可以再買
    txn = sql("SELECT txn_id FROM coin_transactions WHERE source_type = 'purchase'")[0][0]
    assert client.post(f"/api/shop/transactions/{txn}/refund", json={"reason": "誤買"}, headers=c["t"]).status_code == 404
    r = client.post(f"/api/shop/transactions/{txn}/refund", json={"reason": "誤買"}, headers=c["admin"])
    assert r.status_code == 200 and balance(client, c["s"]) == 50
    assert client.get("/api/me/items", headers=c["s"]).json()["items"] == []
    assert client.post(f"/api/shop/transactions/{txn}/refund", json={"reason": "x"}, headers=c["admin"]).status_code == 409
    assert client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"]).status_code == 200
    assert audit(sql) == []


def test_item_permissions_and_course_items(client, sql, shop):
    c = shop
    # 教師不能上架全站商品，只能上架自己課程的
    r = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat", "title": "帽子", "price": 60},
                    headers=c["t"])
    assert r.status_code == 403
    r = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat", "title": "帽子", "price": 60,
                                             "course_id": c["cid"]}, headers=c["t2"])
    assert r.status_code == 404
    item = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat", "title": "帽子", "price": 60,
                                                "course_id": c["cid"]}, headers=c["t"]).json()["item_id"]
    # 草稿看不到
    assert all(i["item_id"] != item for i in client.get("/api/shop/items", headers=c["s"]).json()["items"])
    client.post(f"/api/shop/items/{item}/status", json={"status": "published"}, headers=c["t"])
    assert any(i["item_id"] == item for i in client.get("/api/shop/items", headers=c["s"]).json()["items"])
    # 沒修這門課的學生看不到也買不到
    assert all(i["item_id"] != item for i in client.get("/api/shop/items", headers=c["o"]).json()["items"])
    assert client.post(f"/api/shop/items/{item}/purchase", headers=c["o"]).status_code == 404
    # 同一個素材代碼不能重複
    dup = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat", "title": "x", "price": 1,
                                               "course_id": c["cid"]}, headers=c["t"])
    assert dup.status_code == 409


def test_cg_needs_image_and_story_needs_lines(client, sql, shop, tmp_path):
    c = shop
    cg = client.post("/api/shop/items", json={"item_type": "cg", "asset_key": "cg-1", "title": "CG", "price": 150},
                     headers=c["admin"]).json()["item_id"]
    assert client.post(f"/api/shop/items/{cg}/status", json={"status": "published"}, headers=c["admin"]).status_code == 409
    bad = client.post(f"/api/shop/items/{cg}/image", files={"file": ("a.png", b"not an image", "image/png")},
                     headers=c["admin"])
    assert bad.status_code == 400
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
    assert client.post(f"/api/shop/items/{cg}/image", files={"file": ("a.png", png, "image/png")},
                      headers=c["admin"]).status_code == 200
    assert client.post(f"/api/shop/items/{cg}/status", json={"status": "published"}, headers=c["admin"]).status_code == 200
    img = client.get(f"/api/shop/items/{cg}/image", headers=c["s"])
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"
    r = client.post("/api/shop/items", json={"item_type": "story", "asset_key": "s1", "title": "劇情", "price": 200},
                    headers=c["admin"])
    assert r.status_code == 400
    r = client.post("/api/shop/items", json={"item_type": "story", "asset_key": "s1", "title": "劇情", "price": 200,
                                             "story": [{"speaker": "小傅", "text": "學長姐好！"}]}, headers=c["admin"])
    assert r.status_code == 201


def test_story_cg_is_owner_only_and_marks_position(client, sql, shop):
    c = shop
    lines = [{"speaker": "小傅", "text": "你來了！"}, {"speaker": "你", "text": "我坐這裡。", "cg": True}]
    sid = client.post("/api/shop/items", json={"item_type": "story", "asset_key": "story-junior", "title": "空椅子",
                                               "price": 10, "story": lines}, headers=c["admin"]).json()["item_id"]
    stored = sql("SELECT content FROM shop_items WHERE item_id = %s", (sid,))[0][0]
    assert stored["lines"] == [{"speaker": "小傅", "text": "你來了！"}, {"speaker": "你", "text": "我坐這裡。", "cg": True}]
    assert stored["host"] == "junior" and stored["mood"] == "afternoon"                   # 沒指定時的預設
    r = client.put(f"/api/shop/items/{sid}", json={"story_host": "librarian", "story_mood": "rain"}, headers=c["admin"])
    assert r.status_code == 200
    stored = sql("SELECT content FROM shop_items WHERE item_id = %s", (sid,))[0][0]
    assert stored["host"] == "librarian" and stored["mood"] == "rain" and len(stored["lines"]) == 2   # 對話保留
    assert client.put(f"/api/shop/items/{sid}", json={"story_mood": "storm"}, headers=c["admin"]).status_code == 422
    # 結尾心得：可單獨更新；只改其他欄位時保留；空清單清掉
    assert "reflection" not in stored
    r = client.put(f"/api/shop/items/{sid}", json={"story_reflection": ["原來小傅很勇敢。", "我學到：先開口。"]},
                   headers=c["admin"])
    assert r.status_code == 200
    client.put(f"/api/shop/items/{sid}", json={"story_mood": "night"}, headers=c["admin"])
    stored = sql("SELECT content FROM shop_items WHERE item_id = %s", (sid,))[0][0]
    assert stored["reflection"] == ["原來小傅很勇敢。", "我學到：先開口。"] and stored["mood"] == "night"
    client.put(f"/api/shop/items/{sid}", json={"story_reflection": []}, headers=c["admin"])
    assert "reflection" not in sql("SELECT content FROM shop_items WHERE item_id = %s", (sid,))[0][0]
    assert client.put(f"/api/shop/items/{sid}", json={"story_reflection": ["x"] * 9},
                      headers=c["admin"]).status_code == 422
    assert client.put(f"/api/shop/items/{c['item']}", json={"story_reflection": ["x"]},
                      headers=c["admin"]).status_code == 400                                 # 不是劇情商品
    client.put(f"/api/shop/items/{sid}", json={"story_mood": "rain", "story_reflection": ["我學到：先開口。"]},
               headers=c["admin"])
    # CG 選填：沒有圖也能上架
    assert client.post(f"/api/shop/items/{sid}/image", files={"file": ("a.png", PNG, "image/png")},
                       headers=c["admin"]).status_code == 200
    assert client.post(f"/api/shop/items/{sid}/status", json={"status": "published"}, headers=c["admin"]).status_code == 200
    listed = [i for i in client.get("/api/shop/items", headers=c["s"]).json()["items"] if i["item_id"] == sid][0]
    assert listed["story_host"] == "librarian" and "content" not in listed                    # 買之前只透露找誰，不給對話
    listed = [i for i in client.get("/api/shop/items", headers=c["s"]).json()["items"] if i["item_id"] == sid][0]
    assert listed["has_image"] is True
    assert client.get(f"/api/shop/items/{sid}/image", headers=c["s"]).status_code == 404     # 沒買看不到 CG
    assert grant(client, c, 10).status_code == 200
    assert client.post(f"/api/shop/items/{sid}/purchase", headers=c["s"]).status_code == 200
    assert client.get(f"/api/shop/items/{sid}/image", headers=c["s"]).status_code == 200     # 買了才看得到
    mine = lambda: [i for i in client.get("/api/me/items", headers=c["s"]).json()["items"] if i["item_id"] == sid][0]
    assert mine()["story_seen_at"] is None
    assert client.post(f"/api/me/items/{sid}/seen", headers=c["s"]).status_code == 204
    first = mine()["story_seen_at"]
    assert first is not None
    client.post(f"/api/me/items/{sid}/seen", headers=c["s"])
    assert mine()["story_seen_at"] == first                                                 # 只記第一次
    assert client.post(f"/api/me/items/{c['item']}/seen", headers=c["s"]).status_code == 404  # 不是劇情／沒買


def test_wishlist_add_list_remove_and_cleared_on_purchase(client, sql, shop):
    c = shop
    item = c["item"]
    assert client.put(f"/api/shop/items/{item}/wish", headers=c["s"]).status_code == 204
    assert client.put(f"/api/shop/items/{item}/wish", headers=c["s"]).status_code == 204          # 重複收藏沒關係
    assert client.put("/api/shop/items/999999/wish", headers=c["s"]).status_code == 404
    assert client.put(f"/api/shop/items/{item}/wish", headers=c["t"]).status_code == 403          # 只有學生有收藏
    listed = [i for i in client.get("/api/shop/items", headers=c["s"]).json()["items"] if i["item_id"] == item][0]
    assert listed["wished"] is True
    wl = client.get("/api/me/wishlist", headers=c["s"]).json()
    assert [i["item_id"] for i in wl["items"]] == [item] and wl["items"][0]["available"] is True
    client.post(f"/api/shop/items/{item}/status", json={"status": "draft"}, headers=c["admin"])   # 下架仍留在收藏
    assert client.get("/api/me/wishlist", headers=c["s"]).json()["items"][0]["available"] is False
    client.post(f"/api/shop/items/{item}/status", json={"status": "published"}, headers=c["admin"])
    assert client.delete(f"/api/shop/items/{item}/wish", headers=c["s"]).status_code == 204
    assert client.get("/api/me/wishlist", headers=c["s"]).json()["items"] == []
    client.put(f"/api/shop/items/{item}/wish", headers=c["s"])
    assert grant(client, c, 30).status_code == 200
    assert client.post(f"/api/shop/items/{item}/purchase", headers=c["s"]).status_code == 200
    assert sql("SELECT count(*) FROM wishlist_items")[0][0] == 0                                   # 買下就從收藏移除


def test_first_publish_notifies_students_once(client, sql, shop):
    c = shop
    shop_notes = lambda: sql("SELECT n.title, u.role FROM notifications n JOIN users u ON u.user_id = n.recipient_id "
                             "WHERE n.type = 'shop' ORDER BY n.notification_id")
    students = sql("SELECT count(*) FROM users WHERE role = 'student' AND is_active")[0][0]
    first = shop_notes()                                                       # fixture 上架的全站家具：每位學生一則
    assert len(first) == students and all("紅沙發" in t and role == "student" for t, role in first)
    item = c["item"]
    client.post(f"/api/shop/items/{item}/status", json={"status": "draft"}, headers=c["admin"])
    client.post(f"/api/shop/items/{item}/status", json={"status": "published"}, headers=c["admin"])
    assert len(shop_notes()) == students                                       # 下架再上架不重複通知
    hat = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat-n", "title": "帽子", "price": 5,
                                               "course_id": c["cid"]}, headers=c["t"]).json()["item_id"]
    client.post(f"/api/shop/items/{hat}/status", json={"status": "published"}, headers=c["t"])
    rows = sql("SELECT n.recipient_id, u.role FROM notifications n JOIN users u ON u.user_id = n.recipient_id "
               "WHERE n.type = 'shop' AND n.title LIKE %s", ("%帽子%",))
    assert rows and all(role == "student" for _, role in rows)


# ---------------------------------------------------------------- 教師發放與扣回

def test_teacher_grant_revoke_and_idempotent(client, sql, shop):
    c = shop
    rid = uuid.uuid4().hex
    assert grant(client, c, 100, request_id=rid).json()["balance"] == 100
    dup = grant(client, c, 100, request_id=rid).json()             # 同一請求重送不重複
    assert dup.get("duplicate") and balance(client, c["s"]) == 100
    assert grant(client, c, 501).status_code == 422
    assert grant(client, c, 10, headers=c["t2"]).status_code == 404     # 別的老師
    r = grant(client, c, -150)                                        # 扣超過餘額：只扣到 0
    assert r.status_code == 200 and r.json()["amount"] == -100 and balance(client, c["s"]) == 0
    assert "實扣 100" in sql("SELECT reason FROM coin_transactions WHERE source_type = 'teacher_revoke'")[0][0]
    assert grant(client, c, -5).status_code == 409
    notes = sql("SELECT title FROM notifications WHERE type = 'coins' ORDER BY notification_id")
    assert [n[0] for n in notes] == ["老師發放了 100 學分幣", "老師扣回了 100 學分幣"]
    ledger = client.get(f"/api/courses/{c['cid']}/coins/transactions", headers=c["t"]).json()["transactions"]
    assert [t["source_type"] for t in ledger] == ["teacher_revoke", "teacher_grant"]
    mine = client.get("/api/wallet/transactions", headers=c["s"]).json()["transactions"]
    assert mine[0]["label"] == "老師扣回" and mine[0]["actor_name"]
    assert audit(sql) == []


def test_reward_rule_permissions(client, sql, shop):
    c = shop
    rules = client.get(f"/api/courses/{c['cid']}/reward-rules", headers=c["t"]).json()["rules"]
    assert {r["source_type"]: r["daily_cap"] for r in rules}["ask"] is None
    assert client.get(f"/api/courses/{c['cid']}/reward-rules", headers=c["t2"]).status_code == 404
    assert client.get("/api/reward-rules", headers=c["t"]).status_code == 403
    r = client.put("/api/reward-rules/ask", json={"amount": 3}, headers=c["admin"])
    assert {x["source_type"]: x["amount"] for x in r.json()["rules"]}["ask"] == 3
    r = client.put(f"/api/courses/{c['cid']}/reward-rules/teach", json={"amount": 0, "tiers": [[90, 40], [0, 1]]},
                   headers=c["t"])
    teach_rule = {x["source_type"]: x for x in r.json()["rules"]}["teach"]
    assert teach_rule["params"]["tiers"] == [[90, 40], [0, 1]] and teach_rule["overridden"]
    r = client.delete(f"/api/courses/{c['cid']}/reward-rules/teach", headers=c["t"])
    assert not {x["source_type"]: x for x in r.json()["rules"]}["teach"]["overridden"]


# ---------------------------------------------------------------- 交流信箱

@pytest.fixture
def mailbox(client, auth, sql, course):
    peer = auth("p@example.com", "student", name="李同學")
    sql("INSERT INTO enrollments (course_id, student_id) SELECT %s, user_id FROM users WHERE email = 'p@example.com'",
        (course["cid"],))
    return {**course, "p": peer}


def test_mailbox_answer_accept_recommend_hide(client, sql, mailbox):
    c = mailbox
    r = client.post(f"/api/courses/{c['cid']}/peer-questions",
                    json={"title": "外鍵可以是 NULL 嗎？", "body": "看第一講不太懂", "video_id": c["vid"], "start_sec": 30},
                    headers=c["s"])
    assert r.status_code == 201
    qid = r.json()["peer_question_id"]
    assert client.post(f"/api/courses/{c['cid']}/peer-questions", json={"title": "x", "body": "y"},
                       headers=c["o"]).status_code == 404          # 沒修課
    assert client.post(f"/api/peer-questions/{qid}/answers", json={"body": "自問自答"}, headers=c["s"]).status_code == 400
    aid = client.post(f"/api/peer-questions/{qid}/answers", json={"body": "可以，代表沒有關聯"},
                      headers=c["p"]).json()["answer_id"]
    assert sql("SELECT title FROM notifications WHERE type = 'peer'")[0][0].startswith("你的問題")
    assert client.post(f"/api/peer-questions/{qid}/accept", json={"answer_id": aid}, headers=c["p"]).status_code == 403
    r = client.post(f"/api/peer-questions/{qid}/accept", json={"answer_id": aid}, headers=c["s"])
    assert r.json() == {"peer_question_id": qid, "status": "resolved", "rewarded": True}
    assert balance(client, c["p"]) == 15
    assert client.post(f"/api/peer-answers/{aid}/recommend", headers=c["s"]).status_code == 403
    assert client.post(f"/api/peer-answers/{aid}/recommend", headers=c["t"]).json()["rewarded"] is True
    assert client.post(f"/api/peer-answers/{aid}/recommend", headers=c["t"]).json()["rewarded"] is False
    assert balance(client, c["p"]) == 25
    detail = client.get(f"/api/peer-questions/{qid}", headers=c["p"]).json()
    assert detail["status"] == "resolved" and detail["answers"][0]["accepted"] and detail["video_title"] == "第一講"
    # 隱藏：扣回採納與推薦、問題改回待解決
    r = client.post(f"/api/peer-answers/{aid}/hide", headers=c["t"])
    assert r.json()["reversed"] == 25 and balance(client, c["p"]) == 0
    assert client.get(f"/api/peer-questions/{qid}", headers=c["s"]).json()["status"] == "open"
    assert client.get(f"/api/peer-questions/{qid}", headers=c["s"]).json()["answers"] == []
    assert audit(sql) == []


def test_mailbox_same_pair_once_per_day(client, sql, mailbox):
    c = mailbox
    for i in range(2):
        qid = client.post(f"/api/courses/{c['cid']}/peer-questions", json={"title": f"問題{i}", "body": "?"},
                          headers=c["s"]).json()["peer_question_id"]
        aid = client.post(f"/api/peer-questions/{qid}/answers", json={"body": "答"}, headers=c["p"]).json()["answer_id"]
        r = client.post(f"/api/peer-questions/{qid}/accept", json={"answer_id": aid}, headers=c["s"]).json()
        assert r["rewarded"] is (i == 0)
    assert balance(client, c["p"]) == 15
    listing = client.get(f"/api/courses/{c['cid']}/peer-questions", headers=c["s"]).json()
    assert len(listing["questions"]) == 2 and listing["can_manage"] is False


# ---------------------------------------------------------------- 資料庫層保護

def test_ledger_is_append_only_and_balance_never_negative(client, sql, shop):
    grant(client, shop, 20)
    with pytest.raises(psycopg.errors.RaiseException):
        sql("UPDATE coin_transactions SET amount = 999")
    with pytest.raises(psycopg.errors.RaiseException):
        sql("DELETE FROM coin_transactions")
    with pytest.raises(psycopg.errors.CheckViolation):
        sql("UPDATE wallets SET balance = -1")
    with pytest.raises(psycopg.errors.UniqueViolation):
        sql("""INSERT INTO coin_transactions (user_id, amount, source_type, source_ref, balance_after)
               SELECT user_id, 1, 'teacher_grant', source_ref, 21 FROM coin_transactions LIMIT 1""")


# ---------------------------------------------------------------- 刪除商品、工作室擺放家具（021）

ROOM = "/api/campus/studios/me"


def place(client, headers, objects, revision=None):
    if revision is None:
        revision = client.get(ROOM, headers=headers).json()["room"]["revision"]
    return client.put(ROOM, headers=headers, json={"revision": revision, "visibility": "course", "invitees": [],
                                                   "layout": {"wall": "cream", "floor": "oak", "objects": objects}})


def test_only_cg_and_furniture_take_images(client, sql, shop):
    c = shop
    hat = client.post("/api/shop/items", json={"item_type": "outfit", "asset_key": "hat", "title": "帽子", "price": 60},
                      headers=c["admin"]).json()["item_id"]
    r = client.post(f"/api/shop/items/{hat}/image", files={"file": ("a.png", PNG, "image/png")}, headers=c["admin"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "image_not_allowed"


def test_place_owned_furniture_in_studio(client, sql, shop):
    c = shop
    sofa = {"id": "s1", "kind": "item", "item": c["item"], "x": 50, "y": 66}
    # 還沒買：儲存時略過
    r = place(client, c["s"], [sofa])
    assert r.status_code == 200 and r.json()["room"]["layout"]["objects"] == []
    # 沒指定商品的 item 物件不合法
    assert place(client, c["s"], [{"id": "s2", "kind": "item", "x": 50, "y": 66}]).status_code == 422
    grant(client, c, 50)
    client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])
    r = place(client, c["s"], [sofa])
    objects = r.json()["room"]["layout"]["objects"]
    assert r.status_code == 200 and objects[0]["item"] == c["item"] and objects[0]["title"] == "紅沙發"
    # 把讀回來的版面（含 title）原封不動存回去也可以
    assert place(client, c["s"], objects).status_code == 200
    # 修同一門課的老師參觀時看得到，也拿得到圖片
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    visit = client.get(f"/api/campus/studios/{sid}", headers=c["t"])
    assert visit.status_code == 200 and visit.json()["room"]["layout"]["objects"][0]["item"] == c["item"]
    assert client.get(f"/api/shop/items/{c['item']}/image", headers=c["o"]).status_code == 200


def test_delete_item_refunds_owners_and_keeps_ledger(client, sql, shop):
    c = shop
    grant(client, c, 50)
    client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])
    place(client, c["s"], [{"id": "s1", "kind": "item", "item": c["item"], "x": 50, "y": 66},
                           {"id": "c1", "kind": "chair", "x": 43, "y": 65}])
    assert balance(client, c["s"]) == 20
    # 教師不能刪全站商品
    assert client.delete(f"/api/shop/items/{c['item']}", headers=c["t"]).status_code == 404
    r = client.delete(f"/api/shop/items/{c['item']}", headers=c["admin"])
    assert r.status_code == 200 and r.json()["refunded"] == 1
    assert balance(client, c["s"]) == 50
    # 退款不算「在本課獲得」
    students = client.get(f"/api/courses/{c['cid']}/coins/students", headers=c["t"]).json()["students"]
    assert students[0]["course_earned"] == 50
    assert client.get("/api/me/items", headers=c["s"]).json()["items"] == []
    assert sql("SELECT count(*) FROM shop_items WHERE item_id = %s", (c["item"],))[0][0] == 0
    # 帳本保留：購買與退款兩筆都在、看得出商品名稱
    txns = client.get("/api/wallet/transactions", headers=c["s"]).json()["transactions"]
    assert [(t["source_type"], t["item_title"]) for t in txns[:2]] == [("refund", "紅沙發"), ("purchase", "紅沙發")]
    assert "商品已刪除" in txns[0]["reason"]
    # 工作室的沙發被拿掉，椅子還在
    stored = sql("SELECT layout FROM studio_rooms r JOIN users u ON u.user_id = r.owner_id WHERE u.email = 's@example.com'")
    assert [o["kind"] for o in stored[0][0]["objects"]] == ["chair"]
    assert audit(sql) == []
    # 帳本其他欄位仍然不能改
    with pytest.raises(psycopg.errors.RaiseException):
        sql("UPDATE coin_transactions SET item_title = 'x'")


def test_delete_unsold_item(client, sql, shop):
    c = shop
    item = client.post("/api/shop/items", json={"item_type": "furniture", "asset_key": "lamp", "title": "檯燈",
                                                "price": 20, "course_id": c["cid"]}, headers=c["t"]).json()["item_id"]
    assert client.delete(f"/api/shop/items/{item}", headers=c["t2"]).status_code == 404
    r = client.delete(f"/api/shop/items/{item}", headers=c["t"])
    assert r.status_code == 200 and r.json()["refunded"] == 0


# ---------------------------------------------------------------- 管理員全站總覽

def test_admin_overview_wallets_ledger_and_adjust(client, sql, shop):
    c = shop
    grant(client, c, 50)
    client.post(f"/api/shop/items/{c['item']}/purchase", headers=c["s"])        # -30
    for path in ("/api/admin/coins/overview", "/api/admin/coins/wallets", "/api/admin/coins/transactions"):
        assert client.get(path, headers=c["t"]).status_code == 403
        assert client.get(path, headers=c["s"]).status_code == 403
    sid = sql("SELECT user_id FROM users WHERE email = 's@example.com'")[0][0]
    # 全站發放：不屬於任何課程、學生看到「管理員發放」並收到通知
    r = client.post("/api/admin/coins/adjust", headers=c["admin"],
                    json={"student_id": sid, "amount": 25, "reason": "活動獎勵", "request_id": uuid.uuid4().hex})
    assert r.status_code == 200 and r.json()["balance"] == 45
    assert client.post("/api/admin/coins/adjust", headers=c["t"],
                       json={"student_id": sid, "amount": 5, "reason": "x", "request_id": uuid.uuid4().hex}).status_code == 403
    mine = client.get("/api/wallet/transactions", headers=c["s"]).json()["transactions"]
    assert mine[0]["label"] == "管理員發放" and mine[0]["course_title"] is None
    assert sql("SELECT title FROM notifications WHERE type = 'coins' ORDER BY notification_id DESC LIMIT 1")[0][0] \
        == "管理員發放了 25 學分幣"
    # 總覽
    o = client.get("/api/admin/coins/overview", headers=c["admin"]).json()
    t = o["totals"]
    assert (t["granted"], t["spent"], t["circulating"], t["ledger_total"]) == (75, 30, 45, 45)
    assert o["audit"] == [] and {r["source_type"] for r in o["by_source"]} == {"teacher_grant", "purchase"}
    # 錢包列表與搜尋（沒有錢包的學生也列出，餘額 0）
    w = client.get("/api/admin/coins/wallets", headers=c["admin"]).json()["students"]
    assert w[0]["user_id"] == sid and w[0]["balance"] == 45 and any(s["balance"] == 0 for s in w)
    assert [s["user_id"] for s in client.get("/api/admin/coins/wallets?q=s@ex", headers=c["admin"]).json()["students"]] == [sid]
    # 全站帳本篩選
    led = client.get("/api/admin/coins/transactions", headers=c["admin"]).json()["transactions"]
    assert len(led) == 3 and led[1]["item_title"] == "紅沙發"
    only = client.get("/api/admin/coins/transactions?source_type=purchase", headers=c["admin"]).json()["transactions"]
    assert [x["source_type"] for x in only] == ["purchase"]
    assert client.get("/api/admin/coins/transactions?source_type=bogus", headers=c["admin"]).status_code == 400
    assert client.get("/api/admin/coins/transactions?date_from=2000-01-01&date_to=2000-01-02",
                      headers=c["admin"]).json()["transactions"] == []
    # 帳目不符時會被列出
    sql("UPDATE wallets SET balance = balance + 1 WHERE user_id = %s", (sid,))
    bad = client.get("/api/admin/coins/overview", headers=c["admin"]).json()["audit"]
    assert [(b["user_id"], b["balance"], b["ledger_total"]) for b in bad] == [(sid, 46, 45)]
