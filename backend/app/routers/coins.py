"""貨幣系統 API（docs/currency-plan.md 第九節）：錢包、交易紀錄、商店、收藏、教師的獎勵規則／發放扣回／帳本／上架。"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .. import coins
from ..db import pool
from ..deps import CurrentUser, require_roles
from .courses import get_course_for_manage
from .feedback import sniff_image

router = APIRouter(prefix="/api", tags=["coins"])
Staff = Annotated[dict, Depends(require_roles("teacher", "admin"))]
Admin = Annotated[dict, Depends(require_roles("admin"))]
Student = Annotated[dict, Depends(require_roles("student"))]
ItemType = Literal["animation", "cg", "story", "furniture", "map", "outfit"]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
MAX_CG_BYTES = 2 * 1024 * 1024
IMAGE_TYPES = {"cg": "CG ", "furniture": "家具"}   # 可上傳圖片、上架前必須有圖片的類型
UPLOAD_TYPES = {*IMAGE_TYPES, "story"}              # 劇情商品可附一張 CG（選填），購買後才看得到
ITEM_COLUMNS = """i.item_id, i.item_type, i.asset_key, i.title, i.description, i.price, i.course_id, i.status,
                  (a.item_id IS NOT NULL) AS has_image, c.title AS course_title"""
ITEM_FROM = """shop_items i LEFT JOIN shop_item_assets a ON a.item_id = i.item_id
               LEFT JOIN courses c ON c.course_id = i.course_id"""


def fail(status: int, code: str, message: str):
    return HTTPException(status, {"code": code, "message": message})


def coin_error(error: coins.CoinError):
    return fail(error.status, error.code, error.message)


# ---------------------------------------------------------------- 學生：錢包與交易紀錄

@router.get("/wallet")
def my_wallet(user: CurrentUser):
    with pool.connection() as conn:
        return coins.wallet_summary(user["user_id"], conn)


@router.get("/wallet/transactions")
def my_transactions(user: CurrentUser, before: Annotated[int | None, Query(gt=0)] = None,
                    limit: Annotated[int, Query(ge=1, le=100)] = 30):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            """SELECT t.txn_id, t.amount, t.source_type, t.balance_after, t.reason, t.created_at,
                      c.title AS course_title, COALESCE(i.title, t.item_title) AS item_title, a.name AS actor_name
               FROM coin_transactions t
               LEFT JOIN courses c ON c.course_id = t.course_id
               LEFT JOIN shop_items i ON i.item_id = t.item_id
               LEFT JOIN users a ON a.user_id = t.actor_id
               WHERE t.user_id = %s AND (%s::bigint IS NULL OR t.txn_id < %s)
               ORDER BY t.txn_id DESC LIMIT %s""",
            (user["user_id"], before, before, limit),
        ).fetchall()
    for row in rows:
        row["label"] = txn_label(row)
    return {"transactions": rows, "next_before": rows[-1]["txn_id"] if len(rows) == limit else None}


# ---------------------------------------------------------------- 商店與收藏

def _visible_items_filter(user: dict) -> tuple[str, dict]:
    """學生看得到：全站商品＋自己修課（active、已發布課程）的課程商品；教師另外看得到自己課程的商品。"""
    return (
        """i.status = 'published' AND (i.course_id IS NULL
             OR EXISTS (SELECT 1 FROM enrollments e JOIN courses ec USING (course_id)
                        WHERE e.course_id = i.course_id AND e.student_id = %(u)s AND e.status = 'active'
                          AND ec.status = 'published')
             OR EXISTS (SELECT 1 FROM courses tc WHERE tc.course_id = i.course_id AND tc.teacher_id = %(u)s)
             OR %(admin)s)""",
        {"u": user["user_id"], "admin": user["role"] == "admin"},
    )


@router.get("/shop/items")
def shop_items(user: CurrentUser, type: ItemType | None = None):
    where, params = _visible_items_filter(user)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            f"""SELECT {ITEM_COLUMNS},
                       EXISTS (SELECT 1 FROM user_items ui WHERE ui.item_id = i.item_id AND ui.user_id = %(u)s) AS owned,
                       EXISTS (SELECT 1 FROM wishlist_items w WHERE w.item_id = i.item_id AND w.user_id = %(u)s) AS wished,
                       i.content ->> 'host' AS story_host
                FROM {ITEM_FROM}
                WHERE {where} AND (%(type)s::text IS NULL OR i.item_type = %(type)s)
                ORDER BY i.item_type, i.price, i.item_id""",
            {**params, "type": type},
        ).fetchall()
        wallet = coins.wallet_summary(user["user_id"], conn)
    return {"items": rows, "balance": wallet["balance"]}


@router.post("/shop/items/{item_id}/purchase")
def purchase_item(item_id: int, user: Student):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        try:
            result = coins.purchase(cur, user["user_id"], item_id)
        except coins.CoinError as error:
            conn.rollback()
            raise coin_error(error)
        cur.execute("DELETE FROM wishlist_items WHERE user_id = %s AND item_id = %s", (user["user_id"], item_id))
    return result


@router.post("/me/items/{item_id}/seen", status_code=204)
def story_seen(item_id: int, user: Student):
    """在校園地圖看完劇情：只記第一次的時間（之後錢包出現「回顧劇情」）。"""
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute("""UPDATE user_items ui SET story_seen_at = COALESCE(ui.story_seen_at, now())
                       FROM shop_items i
                       WHERE ui.item_id = i.item_id AND i.item_type = 'story'
                         AND ui.user_id = %s AND ui.item_id = %s""", (user["user_id"], item_id))
        if cur.rowcount == 0:
            raise fail(404, "item_not_found", "你沒有這段劇情")
    return Response(status_code=204)


# ---------------------------------------------------------------- 學生：我的收藏（願望清單）

@router.get("/me/wishlist")
def my_wishlist(user: Student):
    """收藏中、還沒買的商品；下架或已看不到的商品仍列出（available=false），讓學生自己移除。"""
    where, params = _visible_items_filter(user)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            f"""SELECT {ITEM_COLUMNS}, w.created_at AS wished_at, ({where}) AS available
                FROM wishlist_items w JOIN {ITEM_FROM} ON i.item_id = w.item_id
                WHERE w.user_id = %(u)s
                  AND NOT EXISTS (SELECT 1 FROM user_items ui WHERE ui.item_id = i.item_id AND ui.user_id = %(u)s)
                ORDER BY w.created_at DESC""",
            params,
        ).fetchall()
        balance = coins.wallet_summary(user["user_id"], conn)["balance"]
    return {"items": rows, "balance": balance}


@router.put("/shop/items/{item_id}/wish", status_code=204)
def add_wish(item_id: int, user: Student):
    where, params = _visible_items_filter(user)
    with pool.connection() as conn, conn.cursor() as cur:
        if not cur.execute(f"SELECT 1 FROM shop_items i WHERE i.item_id = %(id)s AND {where}",
                           {**params, "id": item_id}).fetchone():
            raise fail(404, "item_not_found", "找不到這件商品")
        cur.execute("""INSERT INTO wishlist_items (user_id, item_id) VALUES (%s, %s)
                       ON CONFLICT DO NOTHING""", (user["user_id"], item_id))
    return Response(status_code=204)


@router.delete("/shop/items/{item_id}/wish", status_code=204)
def remove_wish(item_id: int, user: Student):
    with pool.connection() as conn:
        conn.execute("DELETE FROM wishlist_items WHERE user_id = %s AND item_id = %s", (user["user_id"], item_id))
    return Response(status_code=204)


@router.get("/me/items")
def my_items(user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            f"""SELECT {ITEM_COLUMNS}, i.content, ui.acquired_at, ui.story_seen_at
                FROM user_items ui JOIN {ITEM_FROM} ON i.item_id = ui.item_id
                WHERE ui.user_id = %s ORDER BY ui.acquired_at DESC""",
            (user["user_id"],),
        ).fetchall()
    return {"items": rows}


def _can_manage_item(cur, item: dict, user: dict) -> bool:
    if user["role"] == "admin":
        return True
    if item["course_id"] is None or user["role"] != "teacher":
        return False
    return cur.execute("SELECT 1 FROM courses WHERE course_id = %s AND teacher_id = %s",
                       (item["course_id"], user["user_id"])).fetchone() is not None


@router.get("/shop/items/{item_id}/image")
def item_image(item_id: int, user: CurrentUser):
    """商品圖片（CG、家具）：已發布且看得到的商品可預覽（購買前先看）；管理者可看草稿；
    擁有者永遠看得到；家具擺在工作室裡，參觀的人也要看得到，所以有人擁有的家具圖片對登入者開放。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        item = cur.execute("SELECT item_id, item_type, course_id, status FROM shop_items WHERE item_id = %s",
                           (item_id,)).fetchone()
        if item is None:
            raise fail(404, "item_not_found", "找不到這件商品")
        if item["item_type"] == "story":     # 劇情 CG 是獨家內容：只有擁有者與管理者看得到，不開放購買前預覽
            owned = cur.execute("SELECT 1 FROM user_items WHERE item_id = %s AND user_id = %s",
                                (item_id, user["user_id"])).fetchone()
            if not owned and not _can_manage_item(cur, item, user):
                raise fail(404, "item_not_found", "找不到這件商品")
        where, params = _visible_items_filter(user)
        visible = cur.execute(f"SELECT 1 FROM shop_items i WHERE i.item_id = %(id)s AND {where}",
                              {**params, "id": item_id}).fetchone()
        if not visible and not _can_manage_item(cur, item, user):
            placed = cur.execute(
                """SELECT 1 FROM user_items ui JOIN shop_items i ON i.item_id = ui.item_id
                   WHERE ui.item_id = %s AND (ui.user_id = %s OR i.item_type = 'furniture') LIMIT 1""",
                (item_id, user["user_id"]),
            ).fetchone()
            if not placed:
                raise fail(404, "item_not_found", "找不到這件商品")
        asset = cur.execute("SELECT image, mime_type FROM shop_item_assets WHERE item_id = %s", (item_id,)).fetchone()
    if asset is None:
        raise fail(404, "image_not_found", "這件商品沒有圖片")
    return Response(bytes(asset["image"]), media_type=asset["mime_type"], headers={"Cache-Control": "private, max-age=300"})


# ---------------------------------------------------------------- 管理商品（教師：課程限定；管理員：全站）

class StoryLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    speaker: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    cg: bool = False      # 讀到這句之前先展開劇情 CG（劇情商品有上傳圖片時）


StoryHost = Literal["junior", "teacher", "librarian"]       # 在校園地圖觸發劇情的角色（小傅／老師／阿棠）
StoryMood = Literal["night", "sunset", "rain", "afternoon"]  # 劇情氛圍：對話框背景色調、配樂與環境音
# 結尾心得：劇情播完後黑畫面上的主角心聲（對角色的新印象、學到的事），一行一句
ReflectionLine = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Reflection = Annotated[list[ReflectionLine], Field(max_length=8)]


def story_content(lines: list[StoryLine], host: str | None, mood: str | None, old: dict | None = None,
                  reflection: list[str] | None = None) -> dict:
    old = old or {}
    content = {"lines": [line.model_dump(exclude_defaults=True) for line in lines],
               "host": host or old.get("host") or "junior", "mood": mood or old.get("mood") or "afternoon"}
    kept = old.get("reflection") if reflection is None else reflection   # None＝沿用；空清單＝清掉
    if kept:
        content["reflection"] = list(kept)
    return content


class ItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_type: ItemType
    asset_key: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,60}$")]
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    price: Annotated[int, Field(gt=0, le=100000)]
    course_id: int | None = None
    story: Annotated[list[StoryLine], Field(max_length=60)] | None = None
    story_host: StoryHost | None = None
    story_mood: StoryMood | None = None
    story_reflection: Reflection | None = None


class ItemUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    price: Annotated[int, Field(gt=0, le=100000)] | None = None
    story: Annotated[list[StoryLine], Field(min_length=1, max_length=60)] | None = None
    story_host: StoryHost | None = None
    story_mood: StoryMood | None = None
    story_reflection: Reflection | None = None


class StatusIn(BaseModel):
    status: Literal["draft", "published", "retired"]


def _load_item(cur, item_id: int, user: dict) -> dict:
    item = cur.execute("SELECT * FROM shop_items WHERE item_id = %s FOR UPDATE", (item_id,)).fetchone()
    if item is None or not _can_manage_item(cur, item, user):
        raise fail(404, "item_not_found", "找不到這件商品")
    return item


@router.get("/shop/manage/items")
def manage_items(user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            f"""SELECT {ITEM_COLUMNS}, i.content,
                       (SELECT count(*) FROM user_items ui WHERE ui.item_id = i.item_id) AS owners
                FROM {ITEM_FROM}
                WHERE %(admin)s OR c.teacher_id = %(u)s
                ORDER BY i.updated_at DESC""",
            {"admin": user["role"] == "admin", "u": user["user_id"]},
        ).fetchall()
    return {"items": rows}


@router.post("/shop/items", status_code=201)
def create_item(body: ItemIn, user: Staff):
    if body.item_type == "story" and not body.story:
        raise fail(400, "story_required", "劇情商品需要至少一句對話")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if body.course_id is None:
            if user["role"] != "admin":
                raise fail(403, "forbidden", "全站商品只有管理員能上架；教師請選擇自己的課程")
        else:
            get_course_for_manage(cur, body.course_id, user)
        content = (story_content(body.story, body.story_host, body.story_mood, reflection=body.story_reflection)
                   if body.story else None)
        row = cur.execute(
            """INSERT INTO shop_items (item_type, asset_key, title, description, price, course_id, content, created_by)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (item_type, asset_key) DO NOTHING RETURNING item_id""",
            (body.item_type, body.asset_key, body.title, body.description, body.price, body.course_id,
             Jsonb(content) if content else None, user["user_id"]),
        ).fetchone()
        if row is None:
            raise fail(409, "asset_exists", "這個素材代碼已經上架過，請換一個代碼")
    return {"item_id": row["item_id"], "status": "draft"}


@router.put("/shop/items/{item_id}")
def update_item(item_id: int, body: ItemUpdate, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        item = _load_item(cur, item_id, user)
        story_change = (body.story is not None or body.story_host or body.story_mood
                        or body.story_reflection is not None)
        if story_change and item["item_type"] != "story":
            raise fail(400, "not_story", "只有劇情商品有對話內容")
        content = None
        if item["item_type"] == "story" and story_change:
            old = item["content"] or {}
            lines = body.story or [StoryLine(**line) for line in old.get("lines", [])]
            content = story_content(lines, body.story_host, body.story_mood, old, body.story_reflection)
        cur.execute(
            """UPDATE shop_items SET title = COALESCE(%s, title), description = COALESCE(%s, description),
                      price = COALESCE(%s, price), content = COALESCE(%s, content), updated_at = now()
               WHERE item_id = %s""",
            (body.title, body.description, body.price,
             Jsonb(content) if content else None, item_id),
        )
    return {"item_id": item_id}


@router.post("/shop/items/{item_id}/status")
def set_item_status(item_id: int, body: StatusIn, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        item = _load_item(cur, item_id, user)
        if body.status == "published":
            if item["item_type"] in IMAGE_TYPES and not cur.execute(
                    "SELECT 1 FROM shop_item_assets WHERE item_id = %s", (item_id,)).fetchone():
                raise fail(409, "image_required", f"{IMAGE_TYPES[item['item_type']]}商品要先上傳圖片才能上架")
            if item["item_type"] == "story" and not (item["content"] or {}).get("lines"):
                raise fail(409, "story_required", "劇情商品需要至少一句對話才能上架")
        cur.execute("UPDATE shop_items SET status = %s, updated_at = now() WHERE item_id = %s", (body.status, item_id))
        if body.status == "published" and item["status"] != "published":
            notify_new_item(cur, item, user["user_id"])
    return {"item_id": item_id, "status": body.status}


def notify_new_item(cur, item: dict, actor_id: int) -> None:
    """商品第一次上架時通知看得到它的學生：全站商品＝所有啟用中的學生；課程商品＝已發布課程的有效修課學生。
    dedupe_key 只帶商品編號：下架後再上架不重複通知。"""
    scope = (
        "TRUE" if item["course_id"] is None else
        """EXISTS (SELECT 1 FROM enrollments e JOIN courses ec USING (course_id)
                   WHERE e.course_id = %(cid)s AND e.student_id = u.user_id AND e.status = 'active'
                     AND ec.status = 'published')"""
    )
    kind = {"furniture": "家具", "outfit": "服裝", "animation": "角色動畫", "cg": "角色 CG",
            "story": "角色劇情", "map": "新地圖"}[item["item_type"]]
    cur.execute(
        f"""INSERT INTO notifications (recipient_id, type, title, content, course_id, created_by, dedupe_key)
            SELECT u.user_id, 'shop', left(%(title)s, 120), left(%(content)s, 2000), %(cid)s, %(actor)s, %(key)s
            FROM users u WHERE u.role = 'student' AND u.is_active AND {scope}
            ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING""",
        {"title": f"商店上架新{kind}：{item['title']}",
         "content": f"「{item['title']}」{item['price']} 學分幣。" + (item["description"] or ""),
         "cid": item["course_id"], "actor": actor_id, "key": f"shop_item:{item['item_id']}"},
    )


@router.post("/shop/items/{item_id}/image")
def upload_item_image(item_id: int, user: Staff, file: UploadFile = File(...)):
    data = file.file.read(MAX_CG_BYTES + 1)
    if len(data) > MAX_CG_BYTES:
        raise fail(413, "image_too_large", "圖片最大 2 MB")
    mime = sniff_image(data[:16])
    if mime is None:
        raise fail(400, "image_type", "只接受 JPEG、PNG、WebP 圖片")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        item = _load_item(cur, item_id, user)
        if item["item_type"] not in UPLOAD_TYPES:
            raise fail(400, "image_not_allowed", "只有 CG、家具與劇情商品可以上傳圖片")
        cur.execute("""INSERT INTO shop_item_assets (item_id, image, mime_type) VALUES (%s, %s, %s)
                       ON CONFLICT (item_id) DO UPDATE SET image = EXCLUDED.image, mime_type = EXCLUDED.mime_type""",
                    (item_id, data, mime))
        cur.execute("UPDATE shop_items SET updated_at = now() WHERE item_id = %s", (item_id,))
    return {"item_id": item_id, "has_image": True}


@router.delete("/shop/items/{item_id}")
def delete_item(item_id: int, user: Staff):
    """刪除商品。已有學生買過時先自動退款（帳本寫反向紀錄、保留商品名稱），並從工作室移除。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        item = _load_item(cur, item_id, user)
        refunded = coins.delete_item(cur, user["user_id"], item_id, item["title"])
    return {"item_id": item_id, "deleted": True, "refunded": refunded}


class RefundIn(BaseModel):
    reason: Reason


@router.post("/shop/transactions/{txn_id}/refund")
def refund_purchase(txn_id: int, body: RefundIn, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        row = cur.execute("""SELECT i.item_id, i.course_id FROM coin_transactions t JOIN shop_items i ON i.item_id = t.item_id
                             WHERE t.txn_id = %s AND t.source_type = 'purchase'""", (txn_id,)).fetchone()
        if row is None or not _can_manage_item(cur, row, user):
            raise fail(404, "transaction_not_found", "找不到這筆購買紀錄")
        try:
            txn = coins.refund(cur, user["user_id"], txn_id, body.reason)
        except coins.CoinError as error:
            conn.rollback()
            raise coin_error(error)
    return txn


# ---------------------------------------------------------------- 獎勵規則

class RuleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    amount: Annotated[int, Field(ge=0, le=10000)]
    daily_cap: Annotated[int, Field(gt=0, le=100000)] | None = None
    enabled: bool = True
    min_watch_ratio: Annotated[float, Field(ge=0, le=1)] | None = None        # 只用於 video_complete
    tiers: Annotated[list[tuple[Annotated[int, Field(ge=0, le=100)], Annotated[int, Field(ge=0, le=10000)]]],
                     Field(min_length=1, max_length=6)] | None = None          # 只用於 teach


def _rules(cur, course_id: int | None) -> list[dict]:
    overrides = {row["source_type"] for row in cur.execute(
        "SELECT source_type FROM reward_rules WHERE course_id IS NOT DISTINCT FROM %s", (course_id,)).fetchall()}
    return [{"source_type": source, "label": coins.REWARD_LABELS[source], "overridden": source in overrides,
             **coins.effective_rule(cur, source, course_id)} for source in coins.REWARD_SOURCES]


def _save_rule(cur, course_id: int | None, source: str, body: RuleIn, user: dict):
    params = {}
    if body.min_watch_ratio is not None and source == "video_complete":
        params["min_watch_ratio"] = body.min_watch_ratio
    if body.tiers is not None and source == "teach":
        params["tiers"] = sorted([list(t) for t in body.tiers], reverse=True)
    cur.execute(
        """INSERT INTO reward_rules (course_id, source_type, amount, daily_cap, params, enabled, updated_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (course_id, source_type) DO UPDATE SET amount = EXCLUDED.amount, daily_cap = EXCLUDED.daily_cap,
                 params = EXCLUDED.params, enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()""",
        (course_id, source, body.amount, body.daily_cap, Jsonb(params), body.enabled, user["user_id"]),
    )


Source = Literal["video_complete", "ask", "teach", "teach_assignment_bonus", "peer_accepted", "peer_recommended"]


@router.get("/courses/{course_id}/reward-rules")
def course_rules(course_id: int, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        return {"rules": _rules(cur, course_id)}


@router.put("/courses/{course_id}/reward-rules/{source}")
def save_course_rule(course_id: int, source: Source, body: RuleIn, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        _save_rule(cur, course_id, source, body, user)
        return {"rules": _rules(cur, course_id)}


@router.delete("/courses/{course_id}/reward-rules/{source}")
def reset_course_rule(course_id: int, source: Source, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("DELETE FROM reward_rules WHERE course_id = %s AND source_type = %s", (course_id, source))
        return {"rules": _rules(cur, course_id)}


@router.get("/reward-rules")
def global_rules(user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"rules": _rules(cur, None)}


@router.put("/reward-rules/{source}")
def save_global_rule(source: Source, body: RuleIn, user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _save_rule(cur, None, source, body, user)
        return {"rules": _rules(cur, None)}


# ---------------------------------------------------------------- 教師：學生餘額、發放扣回、帳本

class AdjustIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: int
    amount: Annotated[int, Field(ge=-coins.MAX_TEACHER_GRANT, le=coins.MAX_TEACHER_GRANT)]
    reason: Reason
    request_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{8,64}$")]


@router.get("/courses/{course_id}/coins/students")
def course_coin_students(course_id: int, user: Staff):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        rows = cur.execute(
            """SELECT u.user_id, u.name, COALESCE(w.balance, 0) AS balance,
                      COALESCE((SELECT SUM(t.amount) FROM coin_transactions t
                                WHERE t.user_id = u.user_id AND t.course_id = %(c)s AND t.amount > 0
                                  AND t.source_type = ANY(%(earn)s)), 0) AS course_earned
               FROM enrollments e JOIN users u ON u.user_id = e.student_id
               LEFT JOIN wallets w ON w.user_id = u.user_id
               WHERE e.course_id = %(c)s AND e.status = 'active'
               ORDER BY u.name, u.user_id""",
            {"c": course_id, "earn": list(coins.REWARD_SOURCES) + ["teacher_grant"]},
        ).fetchall()
    return {"students": rows}


@router.post("/courses/{course_id}/coins/adjust")
def adjust_coins(course_id: int, body: AdjustIn, user: Staff):
    if body.amount == 0:
        raise fail(400, "invalid_amount", "請輸入發放或扣回的數量")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_manage(cur, course_id, user)
        enrolled = cur.execute(
            """SELECT 1 FROM enrollments e JOIN users u ON u.user_id = e.student_id
               WHERE e.course_id = %s AND e.student_id = %s AND e.status = 'active' AND u.role = 'student'""",
            (course_id, body.student_id),
        ).fetchone()
        if not enrolled:
            raise fail(404, "student_not_found", "這位學生不在這門課")
        try:
            txn = coins.teacher_adjust(cur, user["user_id"], body.student_id, course_id, body.amount, body.reason, body.request_id)
        except coins.CoinError as error:
            conn.rollback()
            raise coin_error(error)
        if not txn.get("duplicate"):
            verb = "發放" if txn["amount"] > 0 else "扣回"
            cur.execute(
                """INSERT INTO notifications (recipient_id, type, title, content, course_id, created_by, dedupe_key)
                   VALUES (%s, 'coins', %s, %s, %s, %s, %s)""",
                (body.student_id, f"老師{verb}了 {abs(txn['amount'])} 學分幣",
                 f"{course['title']}：{body.reason}", course_id, user["user_id"], f"coins:{txn['txn_id']}"),
            )
    return txn


@router.get("/courses/{course_id}/coins/transactions")
def course_transactions(course_id: int, user: Staff, student_id: int | None = None,
                        before: Annotated[int | None, Query(gt=0)] = None,
                        limit: Annotated[int, Query(ge=1, le=200)] = 50):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        rows = cur.execute(
            """SELECT t.txn_id, t.user_id, u.name AS student_name, t.amount, t.source_type, t.balance_after,
                      t.reason, t.created_at, COALESCE(i.title, t.item_title) AS item_title, a.name AS actor_name,
                      EXISTS (SELECT 1 FROM coin_transactions r WHERE r.reverses_txn_id = t.txn_id) AS reversed
               FROM coin_transactions t JOIN users u ON u.user_id = t.user_id
               LEFT JOIN shop_items i ON i.item_id = t.item_id
               LEFT JOIN users a ON a.user_id = t.actor_id
               WHERE t.course_id = %s AND (%s::bigint IS NULL OR t.user_id = %s)
                 AND (%s::bigint IS NULL OR t.txn_id < %s)
               ORDER BY t.txn_id DESC LIMIT %s""",
            (course_id, student_id, student_id, before, before, limit),
        ).fetchall()
    for row in rows:
        row["label"] = coins.REWARD_LABELS[row["source_type"]]
    return {"transactions": rows, "next_before": rows[-1]["txn_id"] if len(rows) == limit else None}


# ---------------------------------------------------------------- 管理員：全站學分幣總覽

SOURCE_TYPES = tuple(coins.REWARD_LABELS)


def txn_label(row) -> str:
    """管理員在課程外發放、扣回時（沒有課程）顯示「管理員」而不是「老師」。"""
    label = coins.REWARD_LABELS[row["source_type"]]
    if row["source_type"] in ("teacher_grant", "teacher_revoke") and not row.get("course_title"):
        label = label.replace("老師", "管理員")
    return label


@router.get("/admin/coins/overview")
def admin_overview(user: Admin):
    """全站總量、各來源統計、帳目核對（v_wallet_audit 應為空）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        by_source = cur.execute(
            """SELECT source_type, count(*) AS count, COALESCE(SUM(amount), 0) AS total
               FROM coin_transactions GROUP BY source_type ORDER BY source_type""").fetchall()
        wallets = cur.execute(
            """SELECT count(*) AS wallets, COALESCE(SUM(balance), 0) AS circulating,
                      COALESCE(SUM(lifetime_earned), 0) AS lifetime_earned FROM wallets""").fetchone()
        ledger_total = cur.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM coin_transactions").fetchone()["n"]
        audit = cur.execute(
            """SELECT v.user_id, u.name, v.balance, v.ledger_total FROM v_wallet_audit v
               JOIN users u ON u.user_id = v.user_id ORDER BY v.user_id""").fetchall()
    sums = {row["source_type"]: int(row["total"]) for row in by_source}
    for row in by_source:
        row["label"] = coins.REWARD_LABELS[row["source_type"]]
    return {
        "totals": {
            "rewards": sum(sums.get(s, 0) for s in coins.REWARD_SOURCES),
            "granted": sums.get("teacher_grant", 0),
            "revoked": -(sums.get("teacher_revoke", 0) + sums.get("reward_reversal", 0)),
            "spent": -sums.get("purchase", 0),
            "refunded": sums.get("refund", 0),
            "circulating": int(wallets["circulating"]),
            "ledger_total": int(ledger_total),
            "wallets": wallets["wallets"],
        },
        "by_source": by_source,
        "audit": audit,
    }


@router.get("/admin/coins/wallets")
def admin_wallets(user: Admin, q: Annotated[str | None, Query(max_length=80)] = None):
    """所有學生的錢包（沒有錢包的學生餘額為 0）。q 依姓名或 Email 搜尋。"""
    pattern = f"%{q.strip()}%" if q and q.strip() else None
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            """SELECT u.user_id, u.name, u.email, u.is_active, COALESCE(w.balance, 0) AS balance,
                      COALESCE(w.lifetime_earned, 0) AS lifetime_earned,
                      (SELECT max(t.created_at) FROM coin_transactions t WHERE t.user_id = u.user_id) AS last_activity
               FROM users u LEFT JOIN wallets w ON w.user_id = u.user_id
               WHERE u.role = 'student' AND (%(p)s::text IS NULL OR u.name ILIKE %(p)s OR u.email ILIKE %(p)s)
               ORDER BY COALESCE(w.balance, 0) DESC, u.name, u.user_id LIMIT 200""",
            {"p": pattern},
        ).fetchall()
    return {"students": rows}


@router.post("/admin/coins/adjust")
def admin_adjust(body: AdjustIn, user: Admin):
    """管理員發放或扣回（不屬於任何課程，course_id 為 NULL）。"""
    if body.amount == 0:
        raise fail(400, "invalid_amount", "請輸入發放或扣回的數量")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if not cur.execute("SELECT 1 FROM users WHERE user_id = %s AND role = 'student'", (body.student_id,)).fetchone():
            raise fail(404, "student_not_found", "找不到這位學生")
        try:
            txn = coins.teacher_adjust(cur, user["user_id"], body.student_id, None, body.amount, body.reason, body.request_id)
        except coins.CoinError as error:
            conn.rollback()
            raise coin_error(error)
        if not txn.get("duplicate"):
            verb = "發放" if txn["amount"] > 0 else "扣回"
            cur.execute(
                """INSERT INTO notifications (recipient_id, type, title, content, created_by, dedupe_key)
                   VALUES (%s, 'coins', %s, %s, %s, %s)""",
                (body.student_id, f"管理員{verb}了 {abs(txn['amount'])} 學分幣", body.reason, user["user_id"],
                 f"coins:{txn['txn_id']}"),
            )
    return txn


@router.get("/admin/coins/transactions")
def admin_transactions(user: Admin, student_id: Annotated[int | None, Query(gt=0)] = None,
                       source_type: Annotated[str | None, Query(max_length=24)] = None,
                       date_from: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
                       date_to: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
                       before: Annotated[int | None, Query(gt=0)] = None,
                       limit: Annotated[int, Query(ge=1, le=200)] = 50):
    """全站帳本（跨課程）。日期以台北時間計，date_to 含當天。"""
    if source_type is not None and source_type not in SOURCE_TYPES:
        raise fail(400, "invalid_source", "沒有這個類型")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        rows = cur.execute(
            """SELECT t.txn_id, t.user_id, u.name AS student_name, t.amount, t.source_type, t.balance_after,
                      t.reason, t.created_at, c.title AS course_title, COALESCE(i.title, t.item_title) AS item_title,
                      a.name AS actor_name,
                      EXISTS (SELECT 1 FROM coin_transactions r WHERE r.reverses_txn_id = t.txn_id) AS reversed
               FROM coin_transactions t JOIN users u ON u.user_id = t.user_id
               LEFT JOIN courses c ON c.course_id = t.course_id
               LEFT JOIN shop_items i ON i.item_id = t.item_id
               LEFT JOIN users a ON a.user_id = t.actor_id
               WHERE (%(s)s::bigint IS NULL OR t.user_id = %(s)s)
                 AND (%(type)s::text IS NULL OR t.source_type = %(type)s)
                 AND (%(from)s::date IS NULL OR t.created_at >= (%(from)s::date)::timestamp AT TIME ZONE 'Asia/Taipei')
                 AND (%(to)s::date IS NULL OR t.created_at < (%(to)s::date + 1)::timestamp AT TIME ZONE 'Asia/Taipei')
                 AND (%(before)s::bigint IS NULL OR t.txn_id < %(before)s)
               ORDER BY t.txn_id DESC LIMIT %(limit)s""",
            {"s": student_id, "type": source_type, "from": date_from, "to": date_to, "before": before, "limit": limit},
        ).fetchall()
    for row in rows:
        row["label"] = txn_label(row)
    return {"transactions": rows, "next_before": rows[-1]["txn_id"] if len(rows) == limit else None}
