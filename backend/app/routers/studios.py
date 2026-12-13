"""Personal workspace, visit permissions and the common campus exhibition."""

from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..db import pool
from ..deps import require_roles
from .feedback import sniff_image

router = APIRouter(prefix="/api/campus", tags=["campus"])
Member = Annotated[dict, Depends(require_roles("student", "teacher"))]
Admin = Annotated[dict, Depends(require_roles("admin"))]
CommentBody = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Visibility = Literal["private", "course", "invited"]
Kind = Literal["desk", "chair", "plant", "shelf", "rug", "frame", "item"]   # item＝在商店買的家具
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Caption = Annotated[str, StringConstraints(strip_whitespace=True, max_length=800)]
MAX_ART_BYTES = 256 * 1024
MAX_ARTWORKS = 12
SLOTS = 4
TAIPEI = timezone(timedelta(hours=8))

# Membership is for visit permissions and the companion list. The physical campus is shared.
PEERS = """
    WITH members AS (
        SELECT c.course_id, c.teacher_id AS member_id FROM courses c WHERE c.status = 'published'
        UNION
        SELECT e.course_id, e.student_id FROM enrollments e
        JOIN courses c USING (course_id) WHERE e.status = 'active' AND c.status = 'published'
    ), peers AS (
        SELECT DISTINCT p.member_id FROM members me
        JOIN members p USING (course_id)
        WHERE me.member_id = %(me)s AND p.member_id <> %(me)s
    )
"""
ART_FIELDS = "a.artwork_id, a.title, a.caption, (a.image IS NOT NULL) AS has_image, a.room_public, a.exhibit"


def fail(code: int, key: str, message: str):
    return HTTPException(code, {"code": key, "message": message})


def missing():
    return fail(404, "studio_not_found", "此工作室或作品目前無法參觀")


class PlacedObject(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,48}$")]
    kind: Kind
    x: Annotated[float, Field(ge=0, le=100)]
    y: Annotated[float, Field(ge=0, le=100)]
    work: Annotated[int, Field(gt=0)] | None = None
    item: Annotated[int, Field(gt=0)] | None = None
    title: Annotated[str | None, Field(max_length=80, exclude=True)] = None   # 讀取時附上的商品名稱，儲存時不存

    @model_validator(mode="after")
    def within_zone(self):
        if (self.kind == "item") != (self.item is not None):
            raise ValueError("商店家具必須指定商品")
        if self.kind == "frame":
            valid = 18 <= self.x <= 59 and 20 <= self.y <= 35
        elif self.kind == "plant" and self.y >= 88:
            valid = (23 <= self.x <= 41 or 59 <= self.x <= 77) and self.y <= 93
        else:
            valid = 14 <= self.x <= 86 and 47 <= self.y <= 84
        if not valid or (self.kind != "frame" and self.work is not None):
            raise ValueError("物件必須放在對應的區域")
        return self


class Layout(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wall: Literal["cream", "sage", "rose"] = "cream"
    floor: Literal["oak", "walnut", "birch"] = "oak"
    objects: list[PlacedObject] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def unique_objects(self):
        if len({obj.id for obj in self.objects}) != len(self.objects):
            raise ValueError("房間物件編號必須唯一")
        return self


class SaveStudio(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: Annotated[int, Field(ge=0)]
    layout: Layout
    visibility: Visibility
    invitees: list[Annotated[int, Field(gt=0)]] = Field(default_factory=list, max_length=50)


class ShareArt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    room_public: bool
    exhibit: bool


class CampusPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: Annotated[float, Field(ge=0, le=100)]
    y: Annotated[float, Field(ge=0, le=100)]
    facing: Literal["up", "down", "left", "right"]
    walking: bool


def initialize(cur, owner):
    cur.execute("INSERT INTO studio_rooms (owner_id) VALUES (%s) ON CONFLICT DO NOTHING", (owner,))


def read_room(cur, owner: int):
    cur.execute(
        """SELECT r.owner_id, r.layout, r.visibility, r.invitees, r.revision, u.name, u.character->'animation' AS animation
           FROM studio_rooms r JOIN users u ON u.user_id = r.owner_id
           WHERE r.owner_id = %s AND u.is_active AND u.role IN ('student', 'teacher')""",
        (owner,),
    )
    return cur.fetchone()


def room_allowed(cur, room, viewer):
    if room is None:
        return False
    if room["owner_id"] == viewer:
        return True
    if room["visibility"] == "invited":
        return viewer in room["invitees"]
    if room["visibility"] != "course":
        return False
    cur.execute(PEERS + "SELECT 1 FROM peers WHERE member_id = %(owner)s", {"me": viewer, "owner": room["owner_id"]})
    return cur.fetchone() is not None


def artwork_list(cur, owner, own):
    cur.execute(
        f"""SELECT {ART_FIELDS} FROM studio_artwork a
            WHERE a.owner_id = %s AND (%s OR a.room_public) ORDER BY a.artwork_id""",
        (owner, own),
    )
    return cur.fetchall()


def owned_furniture(cur, owner) -> dict[int, str]:
    cur.execute("""SELECT i.item_id, i.title FROM user_items ui JOIN shop_items i ON i.item_id = ui.item_id
                   WHERE ui.user_id = %s AND i.item_type = 'furniture'""", (owner,))
    return {row["item_id"]: row["title"] for row in cur.fetchall()}


def studio_response(cur, room, own):
    arts = artwork_list(cur, room["owner_id"], own)
    layout = room["layout"]
    furniture = owned_furniture(cur, room["owner_id"])
    # 退款或刪除的家具不顯示；有擁有的附上名稱給前端當替代文字
    layout = {**layout, "objects": [
        {**obj, "title": furniture[obj["item"]]} if obj.get("item") else obj
        for obj in layout["objects"] if not obj.get("item") or obj["item"] in furniture
    ]}
    if not own:
        public_ids = {a["artwork_id"] for a in arts}
        layout = {**layout, "objects": [
            item for item in layout["objects"] if not item.get("work") or item["work"] in public_ids
        ]}
        return {"room": {
            "owner_id": room["owner_id"], "name": room["name"], "layout": layout, "animation": room["animation"],
        }, "artwork": arts, "editable": False}
    return {"room": {**room, "layout": layout}, "artwork": arts, "editable": True}


@router.get("/studios/me")
def my_studio(user: Member):
    owner = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        initialize(cur, owner)
        return studio_response(cur, read_room(cur, owner), True)


@router.put("/studios/me")
def save_studio(body: SaveStudio, user: Member):
    owner = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        initialize(cur, owner)
        invitees = sorted(set(body.invitees))
        if invitees:
            cur.execute(
                """SELECT user_id FROM users WHERE user_id = ANY(%s) AND is_active
                   AND role IN ('student','teacher') AND user_id <> %s""", (invitees, owner),
            )
            if len(cur.fetchall()) != len(invitees):
                raise fail(422, "invalid_invitees", "邀請名單有無效帳號")
            # An existing invite can be retained after a class ends. New invites must be known classmates.
            current = read_room(cur, owner)
            new_invites = set(invitees) - set(current["invitees"])
            if new_invites:
                cur.execute(PEERS + "SELECT member_id FROM peers WHERE member_id = ANY(%(ids)s)",
                            {"me": owner, "ids": list(new_invites)})
                if len(cur.fetchall()) != len(new_invites):
                    raise fail(422, "invalid_invitees", "只能新邀請同課教師或同學")
        work_ids = {obj.work for obj in body.layout.objects if obj.work}
        if work_ids:
            cur.execute("SELECT artwork_id FROM studio_artwork WHERE owner_id = %s AND artwork_id = ANY(%s)",
                        (owner, list(work_ids)))
            if len(cur.fetchall()) != len(work_ids):
                raise fail(422, "invalid_artwork", "請選擇自己的作品")
        # 只能擺自己擁有的商店家具；已退款的直接略過（避免舊畫面儲存時失敗）
        furniture = owned_furniture(cur, owner)
        body.layout.objects = [obj for obj in body.layout.objects if obj.item is None or obj.item in furniture]
        cur.execute(
            """UPDATE studio_rooms SET layout = %s, visibility = %s, invitees = %s, revision = revision + 1
               WHERE owner_id = %s AND revision = %s RETURNING revision""",
            (Jsonb(body.layout.model_dump()), body.visibility, invitees, owner, body.revision),
        )
        if cur.fetchone() is None:
            raise fail(409, "studio_changed", "工作室已在另一個視窗更新，請重新載入後再儲存")
        return studio_response(cur, read_room(cur, owner), True)


@router.get("/studios/{owner_id}")
def visit_studio(owner_id: int, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        viewer = user["user_id"]
        room = read_room(cur, owner_id)
        if not room_allowed(cur, room, viewer):
            raise missing()
        return studio_response(cur, room, viewer == owner_id)


@router.post("/artwork", status_code=201)
def add_artwork(user: Member, title: Annotated[Title, Form()], caption: Annotated[Caption, Form()] = "",
                file: Annotated[UploadFile | None, File()] = None):
    image = file.file.read(MAX_ART_BYTES + 1) if file and file.filename else None
    mime = sniff_image(image) if image else None
    if image is not None and len(image) > MAX_ART_BYTES:
        raise fail(413, "artwork_large", "作品圖片上限為 256 KB")
    if image is not None and not mime:
        raise fail(422, "artwork_type", "作品圖片須為 JPEG、PNG 或 WebP")
    owner = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        initialize(cur, owner)
        cur.execute("SELECT owner_id FROM studio_rooms WHERE owner_id = %s FOR UPDATE", (owner,))
        cur.execute("SELECT count(*) AS total FROM studio_artwork WHERE owner_id = %s", (owner,))
        if cur.fetchone()["total"] >= MAX_ARTWORKS:
            raise fail(422, "artwork_limit", "每間工作室最多保留 12 件作品")
        cur.execute(
            f"""INSERT INTO studio_artwork AS a (owner_id, title, caption, image, mime_type)
                VALUES (%s, %s, %s, %s, %s) RETURNING {ART_FIELDS}""",
            (owner, title, caption, image, mime),
        )
        return {"artwork": cur.fetchone()}


@router.patch("/artwork/{work_id}")
def share_artwork(work_id: int, body: ShareArt, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""UPDATE studio_artwork AS a SET room_public = %s, exhibit = %s
                WHERE a.artwork_id = %s AND a.owner_id = %s RETURNING {ART_FIELDS}""",
            (body.room_public, body.exhibit, work_id, user["user_id"]),
        )
        work = cur.fetchone()
        if not work:
            raise missing()
        return {"artwork": work}


@router.delete("/artwork/{work_id}")
def delete_artwork(work_id: int, user: Member):
    """刪除自己的作品；掛在牆上的畫框保留、變成空畫框，校園展覽也會跟著拿掉。"""
    owner = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("DELETE FROM studio_artwork WHERE artwork_id = %s AND owner_id = %s RETURNING artwork_id",
                    (work_id, owner))
        if cur.fetchone() is None:
            raise missing()
        cur.execute(
            """UPDATE studio_rooms SET layout = jsonb_set(layout, '{objects}', (
                   SELECT COALESCE(jsonb_agg(CASE WHEN (o->>'work')::bigint = %(work)s
                                                  THEN jsonb_set(o, '{work}', 'null') ELSE o END), '[]'::jsonb)
                   FROM jsonb_array_elements(layout->'objects') o))
               WHERE owner_id = %(owner)s
                 AND layout->'objects' @> jsonb_build_array(jsonb_build_object('work', %(work)s))""",
            {"work": work_id, "owner": owner},
        )
        return {"artwork_id": work_id, "deleted": True}


@router.get("/artwork/{work_id}/image")
def artwork_image(work_id: int, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT a.owner_id, a.image, a.mime_type, a.room_public, a.exhibit
               FROM studio_artwork a JOIN users u ON u.user_id = a.owner_id
               WHERE a.artwork_id = %s AND u.is_active AND a.image IS NOT NULL""", (work_id,),
        )
        work = cur.fetchone()
        if work is None:
            raise missing()
        viewer = user["user_id"]
        if viewer != work["owner_id"] and not work["exhibit"]:
            if not work["room_public"] or not room_allowed(cur, read_room(cur, work["owner_id"]), viewer):
                raise missing()
        return Response(bytes(work["image"]), media_type=work["mime_type"],
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


def exhibition_week(today):
    return today - timedelta(days=today.weekday())


@router.get("/exhibition")
def exhibition(user: Member):
    monday = exhibition_week(datetime.now(TAIPEI).date())
    ordinal = (monday - date(2026, 1, 5)).days // 7
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""WITH rotation AS (
                SELECT {ART_FIELDS}, u.name AS artist, u.user_id AS owner_id,
                       ROW_NUMBER() OVER (ORDER BY a.artwork_id) - 1 AS slot,
                       count(*) OVER () AS total
                FROM studio_artwork a JOIN users u ON u.user_id = a.owner_id
                WHERE a.exhibit AND u.is_active
            )
            SELECT r.artwork_id, r.title, r.caption, r.has_image, r.artist, r.owner_id,
                   (SELECT count(*) FROM artwork_likes l WHERE l.artwork_id = r.artwork_id) AS like_count,
                   EXISTS (SELECT 1 FROM artwork_likes l WHERE l.artwork_id = r.artwork_id AND l.user_id = %(me)s) AS liked,
                   (SELECT count(*) FROM artwork_comments c
                     WHERE c.artwork_id = r.artwork_id AND c.hidden_at IS NULL) AS comment_count
            FROM rotation r
            ORDER BY CASE WHEN total <= %(slots)s THEN slot
                         ELSE mod(slot - mod(%(week)s::bigint * %(slots)s, total) + total * 2, total) END
            LIMIT %(slots)s""",
            {"week": ordinal, "slots": SLOTS, "me": user["user_id"]},
        )
        return {"week": monday, "artwork": cur.fetchall()}


# ---------------------------------------------------------------- 本週展覽：按讚與留言（v0.20）

def exhibited(cur, work_id: int) -> dict:
    """參加展覽中的作品（作者帳號啟用中）；其他情況一律 404。"""
    cur.execute("""SELECT a.artwork_id, a.title, a.owner_id FROM studio_artwork a JOIN users u ON u.user_id = a.owner_id
                   WHERE a.artwork_id = %s AND a.exhibit AND u.is_active""", (work_id,))
    work = cur.fetchone()
    if work is None:
        raise missing()
    return work


def like_state(cur, work_id: int, viewer: int) -> dict:
    cur.execute("""SELECT count(*) AS like_count, bool_or(user_id = %s) AS liked
                   FROM artwork_likes WHERE artwork_id = %s""", (viewer, work_id))
    row = cur.fetchone()
    return {"artwork_id": work_id, "like_count": row["like_count"], "liked": bool(row["liked"])}


@router.post("/artwork/{work_id}/like")
def like_artwork(work_id: int, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        exhibited(cur, work_id)
        cur.execute("INSERT INTO artwork_likes (artwork_id, user_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                    (work_id, user["user_id"]))
        return like_state(cur, work_id, user["user_id"])


@router.delete("/artwork/{work_id}/like")
def unlike_artwork(work_id: int, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        exhibited(cur, work_id)
        cur.execute("DELETE FROM artwork_likes WHERE artwork_id = %s AND user_id = %s", (work_id, user["user_id"]))
        return like_state(cur, work_id, user["user_id"])


COMMENT_FIELDS = """c.comment_id, c.artwork_id, c.body, c.created_at, c.author_id, u.name AS author,
                    (c.author_id = %(me)s OR a.owner_id = %(me)s) AS can_delete"""


@router.get("/artwork/{work_id}/comments")
def artwork_comments(work_id: int, user: Member):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        exhibited(cur, work_id)
        cur.execute(
            f"""SELECT {COMMENT_FIELDS}
                FROM artwork_comments c JOIN users u ON u.user_id = c.author_id
                JOIN studio_artwork a ON a.artwork_id = c.artwork_id
                WHERE c.artwork_id = %(work)s AND c.hidden_at IS NULL
                ORDER BY c.created_at, c.comment_id LIMIT 200""",
            {"work": work_id, "me": user["user_id"]},
        )
        return {"comments": cur.fetchall()}


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: CommentBody


@router.post("/artwork/{work_id}/comments", status_code=201)
def add_comment(work_id: int, body: CommentIn, user: Member):
    me = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        work = exhibited(cur, work_id)
        cur.execute("""INSERT INTO artwork_comments (artwork_id, author_id, body) VALUES (%s, %s, %s)
                       RETURNING comment_id""", (work_id, me, body.body))
        comment_id = cur.fetchone()["comment_id"]
        if work["owner_id"] != me:
            cur.execute(
                """INSERT INTO notifications (recipient_id, type, title, content, created_by, dedupe_key)
                   VALUES (%s, 'exhibit', %s, %s, %s, %s)""",
                (work["owner_id"], f"你的作品「{work['title'][:60]}」有新留言", f"{user['name']}：{body.body}", me,
                 f"artwork_comment:{comment_id}"),
            )
        cur.execute(
            f"""SELECT {COMMENT_FIELDS} FROM artwork_comments c JOIN users u ON u.user_id = c.author_id
                JOIN studio_artwork a ON a.artwork_id = c.artwork_id WHERE c.comment_id = %(id)s""",
            {"id": comment_id, "me": me},
        )
        return {"comment": cur.fetchone()}


@router.delete("/artwork/comments/{comment_id}")
def delete_comment(comment_id: int, user: Member):
    """留言者本人或作品擁有者可以刪除。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """DELETE FROM artwork_comments c USING studio_artwork a
               WHERE c.comment_id = %(id)s AND a.artwork_id = c.artwork_id
                 AND (c.author_id = %(me)s OR a.owner_id = %(me)s)
               RETURNING c.comment_id""",
            {"id": comment_id, "me": user["user_id"]},
        )
        if cur.fetchone() is None:
            raise missing()
        return {"comment_id": comment_id, "deleted": True}


@router.get("/admin/comments")
def admin_comments(user: Admin, hidden: bool = False):
    """管理員：最近的展覽留言（hidden=true 只看已隱藏的）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT c.comment_id, c.artwork_id, c.body, c.created_at, c.hidden_at, a.title AS artwork_title,
                      u.name AS author, o.name AS owner, h.name AS hidden_by
               FROM artwork_comments c JOIN users u ON u.user_id = c.author_id
               JOIN studio_artwork a ON a.artwork_id = c.artwork_id
               JOIN users o ON o.user_id = a.owner_id
               LEFT JOIN users h ON h.user_id = c.hidden_by
               WHERE (c.hidden_at IS NOT NULL) = %s
               ORDER BY c.created_at DESC, c.comment_id DESC LIMIT 100""",
            (hidden,),
        )
        return {"comments": cur.fetchall()}


class HideIn(BaseModel):
    hidden: bool


@router.post("/admin/comments/{comment_id}/hide")
def admin_hide_comment(comment_id: int, body: HideIn, user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE artwork_comments SET hidden_at = CASE WHEN %(h)s THEN now() END,
                                             hidden_by = CASE WHEN %(h)s THEN %(me)s::bigint END
               WHERE comment_id = %(id)s RETURNING comment_id, hidden_at""",
            {"h": body.hidden, "me": user["user_id"], "id": comment_id},
        )
        row = cur.fetchone()
        if row is None:
            raise missing()
        return row


@router.get("/neighbors")
def neighbors(user: Member):
    viewer = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            PEERS + """SELECT u.user_id, u.name, u.role,
                         COALESCE(r.visibility = 'course' OR (r.visibility = 'invited' AND %(me)s = ANY(r.invitees)), FALSE) AS can_visit,
                         COALESCE(p.seen_at > NOW() - INTERVAL '15 seconds', FALSE) AS online
                       FROM peers JOIN users u ON u.user_id = peers.member_id
                       LEFT JOIN studio_rooms r ON r.owner_id = u.user_id
                       LEFT JOIN campus_presence p ON p.user_id = u.user_id
                       WHERE u.is_active ORDER BY u.name, u.user_id LIMIT 100""",
            {"me": viewer},
        )
        return {"neighbors": cur.fetchall()}


@router.put("/presence")
def heartbeat(body: CampusPosition, user: Member):
    viewer = user["user_id"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """INSERT INTO campus_presence (user_id,x,y,facing,walking) VALUES (%s,%s,%s,%s,%s)
               ON CONFLICT (user_id) DO UPDATE SET x=EXCLUDED.x,y=EXCLUDED.y,facing=EXCLUDED.facing,
               walking=EXCLUDED.walking,seen_at=NOW()""",
            (viewer, body.x, body.y, body.facing, body.walking),
        )
        cur.execute(
            PEERS + """SELECT p.user_id, p.x, p.y, p.facing, p.walking, u.name, u.role,
                              u.character->'animation' AS animation
                       FROM peers JOIN campus_presence p ON p.user_id=peers.member_id
                       JOIN users u ON u.user_id=p.user_id
                       WHERE p.seen_at > NOW() - INTERVAL '12 seconds' AND u.is_active
                       ORDER BY p.seen_at DESC LIMIT 16""", {"me": viewer},
        )
        return {"people": cur.fetchall()}
