"""貨幣系統核心（docs/currency-plan.md）：發放獎勵、購買、教師發放與扣回、退款、反轉獎勵。

所有函式都接收呼叫端的 cursor，在呼叫端的交易裡執行：學習紀錄與獎勵一起提交或一起回滾。
每次變動都先 `SELECT … FOR UPDATE` 鎖住錢包，再寫帳本、更新餘額；帳本 UNIQUE (user_id, source_type, source_ref)
讓同一件事只發一次、重送不重複扣款，wallets.balance 的 CHECK (>= 0) 是不透支的最後一道防線。
"""
import logging
from datetime import datetime, time, timedelta, timezone

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

log = logging.getLogger(__name__)
TAIPEI = timezone(timedelta(hours=8))

# 全站預設獎勵（未拍板（candidate））。reward_rules 表只存覆寫：全站覆寫（course_id NULL）或課程覆寫。
# 預設不設每日上限（使用者決定 2026-12-13：不限制學習次數）。
DEFAULT_RULES = {
    "video_complete": {"amount": 10, "daily_cap": None, "params": {"min_watch_ratio": 0.5}, "enabled": True},
    "ask": {"amount": 2, "daily_cap": None, "params": {}, "enabled": True},
    "teach": {"amount": 15, "daily_cap": None, "params": {"tiers": [[80, 25], [60, 15], [0, 5]]}, "enabled": True},
    "teach_assignment_bonus": {"amount": 10, "daily_cap": None, "params": {}, "enabled": True},
    # 校園地圖：教完小傅後，老師驗收答對（同一次練習只發一次）
    "teach_check": {"amount": 5, "daily_cap": None, "params": {}, "enabled": True},
    "peer_accepted": {"amount": 15, "daily_cap": None, "params": {}, "enabled": True},
    "peer_recommended": {"amount": 10, "daily_cap": None, "params": {}, "enabled": True},
}
REWARD_SOURCES = tuple(DEFAULT_RULES)
REWARD_LABELS = {
    "video_complete": "看完影片", "ask": "問 AI 問題", "teach": "教 AI 學弟", "teach_assignment_bonus": "完成老師出的題目",
    "teach_check": "老師驗收答對",    "peer_accepted": "回答被採納", "peer_recommended": "回答被老師推薦", "purchase": "購買商品", "refund": "退款",
    "teacher_grant": "老師發放", "teacher_revoke": "老師扣回", "reward_reversal": "獎勵扣回",
}
MAX_TEACHER_GRANT = 500


class CoinError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def today_start() -> datetime:
    """台灣今天 0 點（timestamptz），給每日上限計算。"""
    return datetime.combine(datetime.now(TAIPEI).date(), time.min, TAIPEI)


def effective_rule(cur, source_type: str, course_id: int | None) -> dict:
    """生效規則：課程覆寫 → 全站覆寫 → 程式內建預設。"""
    rule = dict(DEFAULT_RULES[source_type])
    rows = cur.execute(
        """SELECT course_id, amount, daily_cap, params, enabled FROM reward_rules
           WHERE source_type = %s AND (course_id IS NULL OR course_id = %s)
           ORDER BY course_id NULLS FIRST""",
        (source_type, course_id),
    ).fetchall()
    for row in rows:   # 全站覆寫在前、課程覆寫在後，後者蓋過前者
        values = row if isinstance(row, dict) else dict(zip(("course_id", "amount", "daily_cap", "params", "enabled"), row))
        rule.update({"amount": values["amount"], "daily_cap": values["daily_cap"],
                     "params": {**DEFAULT_RULES[source_type]["params"], **(values["params"] or {})},
                     "enabled": values["enabled"]})
    return rule


def _lock_wallet(cur, user_id: int) -> int:
    cur.execute("INSERT INTO wallets (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING", (user_id,))
    row = cur.execute("SELECT balance FROM wallets WHERE user_id = %s FOR UPDATE", (user_id,)).fetchone()
    return row["balance"] if isinstance(row, dict) else row[0]


def _write(cur, user_id: int, amount: int, source_type: str, source_ref: str, balance: int, *,
           course_id=None, item_id=None, item_title=None, actor_id=None, reason=None, reverses=None) -> dict | None:
    """寫一筆帳本並更新餘額；同一件事已寫過時回傳 None（不重複）。"""
    after = balance + amount
    if after < 0:
        raise CoinError("insufficient_balance", "學分幣不足")
    row = cur.execute(
        """INSERT INTO coin_transactions (user_id, amount, source_type, source_ref, course_id, item_id, item_title,
                                          actor_id, reason, balance_after, reverses_txn_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (user_id, source_type, source_ref) DO NOTHING
           RETURNING txn_id""",
        (user_id, amount, source_type, source_ref, course_id, item_id, item_title, actor_id, reason, after, reverses),
    ).fetchone()
    if row is None:
        return None
    txn_id = row["txn_id"] if isinstance(row, dict) else row[0]
    earned = amount if amount > 0 and source_type in REWARD_SOURCES + ("teacher_grant",) else 0
    cur.execute("""UPDATE wallets SET balance = balance + %s, lifetime_earned = lifetime_earned + %s, updated_at = now()
                   WHERE user_id = %s""", (amount, earned, user_id))
    return {"txn_id": txn_id, "amount": amount, "source_type": source_type, "balance": after,
            "label": REWARD_LABELS[source_type]}


def award(cur, user_id: int, source_type: str, source_ref: str, course_id: int | None,
          amount: int | None = None) -> dict | None:
    """發放學習獎勵。回傳 {amount, source_type, balance, label}，沒發（停用、金額 0、已領過、達上限）回傳 None。

    包在 SAVEPOINT 裡：獎勵出錯只回滾獎勵並記錄，不影響呼叫端已寫入的學習紀錄。
    """
    try:
        return _award(cur, user_id, source_type, source_ref, course_id, amount)
    except Exception:
        log.exception("award failed: user=%s source=%s ref=%s", user_id, source_type, source_ref)
        return None


def _award(cur, user_id, source_type, source_ref, course_id, amount):
    with cur.connection.transaction():
        # 只發給啟用中的學生；課程已取消修課或未發布也不發
        eligible = cur.execute(
            """SELECT 1 FROM users u WHERE u.user_id = %s AND u.role = 'student' AND u.is_active
                 AND (%s::bigint IS NULL OR EXISTS (
                     SELECT 1 FROM enrollments e JOIN courses c USING (course_id)
                     WHERE e.course_id = %s AND e.student_id = u.user_id AND e.status = 'active' AND c.status = 'published'))""",
            (user_id, course_id, course_id),
        ).fetchone()
        if not eligible:
            return None
        rule = effective_rule(cur, source_type, course_id)
        value = rule["amount"] if amount is None else amount
        if not rule["enabled"] or value <= 0:
            return None
        balance = _lock_wallet(cur, user_id)
        if rule["daily_cap"]:
            row = cur.execute(
                """SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
                   WHERE user_id = %s AND source_type = %s AND created_at >= %s AND amount > 0""",
                (user_id, source_type, today_start()),
            ).fetchone()
            used = row["total"] if isinstance(row, dict) else row[0]
            value = min(value, rule["daily_cap"] - used)
            if value <= 0:
                return None
        return _write(cur, user_id, value, source_type, source_ref, balance, course_id=course_id)


def teach_reward(cur, session: dict) -> list[dict]:
    """教 AI 學弟結束時的獎勵：依分數級距；同一主題同一天只算最高分（補差額）；老師出的題目第一次完成另加。"""
    try:
        with cur.connection.transaction():
            return _teach_reward(cur, session)
    except Exception:
        log.exception("teach reward failed: session=%s", session.get("session_id"))
        return []


def _teach_reward(cur, session: dict) -> list[dict]:
    rewards = []
    user_id, course_id = session["user_id"], session["course_id"]
    rule = effective_rule(cur, "teach", course_id)
    score = session.get("score_total") or 0
    target = next((amount for floor, amount in sorted(rule["params"].get("tiers", []), reverse=True) if score >= floor), 0)
    paid = cur.execute(
        """SELECT COALESCE(SUM(t.amount), 0) AS total FROM coin_transactions t
           JOIN teach_sessions s ON t.source_ref = 'teach:' || s.session_id
           WHERE t.user_id = %s AND t.source_type = 'teach' AND s.course_id = %s AND s.topic = %s
             AND t.created_at >= %s""",
        (user_id, course_id, session["topic"], today_start()),
    ).fetchone()
    paid = paid["total"] if isinstance(paid, dict) else paid[0]
    if target - paid > 0:
        reward = award(cur, user_id, "teach", f"teach:{session['session_id']}", course_id, amount=target - paid)
        if reward:
            rewards.append(reward)
    if session.get("assignment_id"):
        reward = award(cur, user_id, "teach_assignment_bonus", f"assignment:{session['assignment_id']}", course_id)
        if reward:
            rewards.append(reward)
    return rewards


def purchase(cur, user_id: int, item_id: int) -> dict:
    """購買商品（單一交易）：鎖錢包 → 檢查商品與擁有狀態 → 寫帳本 → 加入收藏。"""
    balance = _lock_wallet(cur, user_id)
    item = cur.execute(
        """SELECT i.item_id, i.price, i.status, i.course_id, i.title FROM shop_items i WHERE i.item_id = %s FOR SHARE""",
        (item_id,),
    ).fetchone()
    item = item if item is None or isinstance(item, dict) else dict(zip(("item_id", "price", "status", "course_id", "title"), item))
    if item is None or item["status"] != "published":
        raise CoinError("item_not_found", "這件商品目前買不到", 404)
    if item["course_id"] is not None:
        enrolled = cur.execute(
            """SELECT 1 FROM enrollments e JOIN courses c USING (course_id)
               WHERE e.course_id = %s AND e.student_id = %s AND e.status = 'active' AND c.status = 'published'""",
            (item["course_id"], user_id),
        ).fetchone()
        if not enrolled:
            raise CoinError("item_not_found", "這件商品目前買不到", 404)
    if cur.execute("SELECT 1 FROM user_items WHERE user_id = %s AND item_id = %s", (user_id, item_id)).fetchone():
        raise CoinError("already_owned", "你已經擁有這件商品", 409)
    if balance < item["price"]:
        raise CoinError("insufficient_balance", f"學分幣不足（需要 {item['price']}，目前 {balance}）", 409)
    # 退款後可以再買：source_ref 帶上這是第幾次購買
    times = cur.execute("SELECT count(*) AS n FROM coin_transactions WHERE user_id = %s AND source_type = 'purchase' AND item_id = %s",
                        (user_id, item_id)).fetchone()
    times = times["n"] if isinstance(times, dict) else times[0]
    txn = _write(cur, user_id, -item["price"], "purchase", f"item:{item_id}:{times + 1}", balance,
                 course_id=item["course_id"], item_id=item_id, item_title=item["title"])
    if txn is None:
        raise CoinError("already_owned", "你已經擁有這件商品", 409)
    cur.execute("INSERT INTO user_items (user_id, item_id, txn_id) VALUES (%s, %s, %s)", (user_id, item_id, txn["txn_id"]))
    return {**txn, "item_id": item_id}


def teacher_adjust(cur, actor_id: int, user_id: int, course_id: int | None, amount: int, reason: str, request_id: str) -> dict:
    """教師發放（amount > 0）或扣回（amount < 0）。扣回超過餘額時只扣到 0，原因註明實扣金額。"""
    if amount == 0 or abs(amount) > MAX_TEACHER_GRANT:
        raise CoinError("invalid_amount", f"單次發放或扣回須介於 1 到 {MAX_TEACHER_GRANT}")
    balance = _lock_wallet(cur, user_id)
    source = "teacher_grant" if amount > 0 else "teacher_revoke"
    if amount < 0 and balance + amount < 0:
        if balance == 0:
            raise CoinError("insufficient_balance", "這位學生目前沒有學分幣可以扣回", 409)
        reason = f"{reason}（要求扣回 {-amount}，餘額不足，實扣 {balance}）"
        amount = -balance
    txn = _write(cur, user_id, amount, source, f"request:{request_id}", balance,
                 course_id=course_id, actor_id=actor_id, reason=reason)
    if txn is None:   # 同一個請求編號重送
        row = cur.execute("""SELECT txn_id, amount, source_type, balance_after AS balance FROM coin_transactions
                             WHERE user_id = %s AND source_type = %s AND source_ref = %s""",
                          (user_id, source, f"request:{request_id}")).fetchone()
        return {**(row if isinstance(row, dict) else {}), "duplicate": True}
    return txn


def refund(cur, actor_id: int, txn_id: int, reason: str) -> dict:
    """退款：寫一筆反向交易並移除收藏。"""
    row = cur.execute(
        """SELECT txn_id, user_id, amount, item_id, item_title, course_id FROM coin_transactions
           WHERE txn_id = %s AND source_type = 'purchase'""", (txn_id,),
    ).fetchone()
    if row is None:
        raise CoinError("transaction_not_found", "找不到這筆購買紀錄", 404)
    row = row if isinstance(row, dict) else dict(zip(("txn_id", "user_id", "amount", "item_id", "item_title", "course_id"), row))
    balance = _lock_wallet(cur, row["user_id"])
    txn = _write(cur, row["user_id"], -row["amount"], "refund", f"refund:{txn_id}", balance,
                 course_id=row["course_id"], item_id=row["item_id"], item_title=row["item_title"],
                 actor_id=actor_id, reason=reason, reverses=txn_id)
    if txn is None:
        raise CoinError("already_refunded", "這筆購買已經退款", 409)
    cur.execute("DELETE FROM user_items WHERE user_id = %s AND txn_id = %s", (row["user_id"], txn_id))
    remove_from_studios(cur, row["item_id"], row["user_id"])
    return txn


def remove_from_studios(cur, item_id: int, user_id: int | None = None) -> None:
    """把已退款或刪除的家具從工作室拿掉（user_id 為 None 時處理所有人的工作室）。"""
    cur.execute(
        """UPDATE studio_rooms SET layout = jsonb_set(layout, '{objects}', COALESCE((
                  SELECT jsonb_agg(o) FROM jsonb_array_elements(layout->'objects') o
                  WHERE COALESCE((o->>'item')::bigint, 0) <> %(item)s), '[]'::jsonb))
           WHERE (%(user)s::bigint IS NULL OR owner_id = %(user)s)
             AND layout->'objects' @> jsonb_build_array(jsonb_build_object('item', %(item)s))""",
        {"item": item_id, "user": user_id},
    )


def delete_item(cur, actor_id: int, item_id: int, title: str) -> int:
    """刪除商品：先退款給目前擁有的學生（寫反向紀錄），再從工作室移除，最後刪除商品。回傳退款人數。"""
    owned = cur.execute("SELECT txn_id FROM user_items WHERE item_id = %s ORDER BY txn_id", (item_id,)).fetchall()
    for row in owned:
        txn_id = row["txn_id"] if isinstance(row, dict) else row[0]
        refund(cur, actor_id, txn_id, f"商品已刪除：{title}")
    remove_from_studios(cur, item_id)
    cur.execute("DELETE FROM shop_items WHERE item_id = %s", (item_id,))
    return len(owned)


def reverse_reward(cur, actor_id: int | None, user_id: int, source_type: str, source_ref: str, reason: str) -> dict | None:
    """扣回已發的獎勵（例如回答被教師隱藏）。餘額不足時只扣到 0；沒發過或已扣回則不動作。"""
    row = cur.execute(
        """SELECT t.txn_id, t.amount, t.course_id FROM coin_transactions t
           WHERE t.user_id = %s AND t.source_type = %s AND t.source_ref = %s
             AND NOT EXISTS (SELECT 1 FROM coin_transactions r WHERE r.reverses_txn_id = t.txn_id)""",
        (user_id, source_type, source_ref),
    ).fetchone()
    if row is None:
        return None
    row = row if isinstance(row, dict) else dict(zip(("txn_id", "amount", "course_id"), row))
    balance = _lock_wallet(cur, user_id)
    amount = min(row["amount"], balance)
    if amount <= 0:
        return None
    if amount < row["amount"]:
        reason = f"{reason}（應扣 {row['amount']}，餘額不足，實扣 {amount}）"
    return _write(cur, user_id, -amount, "reward_reversal", f"reverse:{row['txn_id']}", balance,
                  course_id=row["course_id"], actor_id=actor_id, reason=reason, reverses=row["txn_id"])


def wallet_summary(user_id: int, conn) -> dict:
    with conn.cursor(row_factory=dict_row) as cur:
        row = cur.execute("SELECT balance, lifetime_earned FROM wallets WHERE user_id = %s", (user_id,)).fetchone()
    return row or {"balance": 0, "lifetime_earned": 0}


def jsonb(value):
    return Jsonb(value)
