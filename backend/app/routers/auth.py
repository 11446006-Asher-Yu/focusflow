"""註冊、登入、個人資料與修改密碼（手冊 UC-01、UC-06、FR-01、FR-02、FR-04）。

登入判斷順序依手冊圖 5-3-1：
  1. 該 Email 是否在鎖定期間（E2）—— 鎖定時不比對密碼
  2. Email 與密碼是否正確（E3）—— 唯一會累計失敗次數的判斷；Email 不存在也計
  3. 帳號是否停用（E4）、角色是否與所選相符（E5）—— 密碼正確後才判斷，不計入鎖定
  4. 全部通過才簽發登入憑證，並記錄登入事件
"""
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, status
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

from ..config import settings
from ..db import pool
from ..deps import PASSWORD_VERSION, USER_SESSION_COLUMNS, CurrentUser
from ..security import PASSWORD_MAX_BYTES, create_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

Role = Literal["student", "teacher", "admin"]


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _error(status_code: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status_code, {"code": code, "message": message, **extra})


def _token_response(user: dict, pv: int = 0) -> dict:
    return {
        "access_token": create_token(user["user_id"], user["role"], pv),
        "token_type": "bearer",
        "user": user,
    }


# ---------------------------------------------------------------- 註冊

class RegisterIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    email: EmailStr
    password: str = Field(min_length=8)
    role: str = "student"

    @field_validator("password")
    @classmethod
    def password_bytes(cls, v: str) -> str:
        if len(v.encode("utf-8")) > PASSWORD_MAX_BYTES:
            raise ValueError("密碼太長（最多 256 個位元組）")
        return v


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(body: RegisterIn):
    if body.role != "student":
        raise _error(400, "role_not_allowed", "只有學生可以自行註冊，教師與管理員帳號由管理員建立")

    email = normalize_email(body.email)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""INSERT INTO users (name, email, password_hash, role)
                VALUES (%s, %s, %s, 'student')
                ON CONFLICT (email) DO NOTHING
                RETURNING {USER_SESSION_COLUMNS}""",
            (body.name, email, hash_password(body.password)),
        )
        user = cur.fetchone()
        if user is None:
            raise _error(409, "email_taken", "這個 Email 已經註冊過")
        cur.execute(
            "INSERT INTO usage_logs (user_id, event, metadata) VALUES (%s, 'login', %s)",
            (user["user_id"], Jsonb({"via": "register"})),
        )
        if settings.demo_course_id:
            # 展示模式：自動加入展示課程（由課程教師名義指派）；課程不存在或未發布就略過
            cur.execute(
                """INSERT INTO enrollments (course_id, student_id, assigned_by)
                   SELECT course_id, %s, teacher_id FROM courses
                   WHERE course_id = %s AND status = 'published'
                   ON CONFLICT (course_id, student_id) DO NOTHING""",
                (user["user_id"], settings.demo_course_id),
            )
    return _token_response(user)


# ---------------------------------------------------------------- 登入

class LoginIn(BaseModel):
    email: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=1024)
    role: Role


def _record_failure(cur, email: str) -> dict:
    """累計一次失敗；超出時間窗或上次已鎖定過就重新計算。達門檻時寫入 locked_until。"""
    cur.execute(
        """INSERT INTO login_attempts AS a (email, failed_count, window_start)
           VALUES (%(email)s, 1, now())
           ON CONFLICT (email) DO UPDATE SET
             failed_count = CASE
                 WHEN a.window_start < now() - make_interval(mins => %(window)s) OR a.locked_until IS NOT NULL
                 THEN 1 ELSE a.failed_count + 1 END,
             window_start = CASE
                 WHEN a.window_start < now() - make_interval(mins => %(window)s) OR a.locked_until IS NOT NULL
                 THEN now() ELSE a.window_start END,
             locked_until = NULL
           RETURNING failed_count""",
        {"email": email, "window": settings.login_window_minutes},
    )
    count = cur.fetchone()["failed_count"]
    if count >= settings.login_max_failures:
        cur.execute(
            "UPDATE login_attempts SET locked_until = now() + make_interval(mins => %s) WHERE email = %s",
            (settings.login_lock_minutes, email),
        )
    return {"count": count, "remaining": max(settings.login_max_failures - count, 0)}


@router.post("/login")
def login(body: LoginIn):
    email = normalize_email(body.email)

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        # 1. 鎖定期間：不比對密碼
        cur.execute(
            """SELECT CEIL(EXTRACT(EPOCH FROM (locked_until - now())) / 60)::int AS minutes_left
               FROM login_attempts WHERE email = %s AND locked_until > now()""",
            (email,),
        )
        locked = cur.fetchone()
        if locked:
            raise _error(423, "locked", f"登入失敗次數過多，請於 {locked['minutes_left']} 分鐘後再試",
                         retry_after_minutes=locked["minutes_left"])

        # 2. Email 與密碼
        cur.execute(f"SELECT {USER_SESSION_COLUMNS}, {PASSWORD_VERSION}, password_hash FROM users WHERE email = %s",
                    (email,))
        row = cur.fetchone()
        if not verify_password(body.password, row["password_hash"] if row else None):
            result = _record_failure(cur, email)
            conn.commit()  # 失敗次數一定要存下來，下面丟例外也不能回滾
            if result["remaining"] == 0:
                raise _error(423, "locked", f"登入失敗次數過多，請於 {settings.login_lock_minutes} 分鐘後再試",
                             retry_after_minutes=settings.login_lock_minutes)
            raise _error(401, "invalid_credentials", f"Email 或密碼錯誤，還可以再試 {result['remaining']} 次",
                         remaining=result["remaining"])

        user = {k: v for k, v in row.items() if k not in ("password_hash", "pv")}
        cur.execute("DELETE FROM login_attempts WHERE email = %s", (email,))
        conn.commit()

        # 3. 停用、角色（不計入鎖定）
        if not user["is_active"]:
            raise _error(403, "inactive", "帳號已停用，請聯絡管理員")
        if user["role"] != body.role:
            if body.role == "admin":
                raise _error(403, "role_mismatch", "此入口僅供管理員使用")
            raise _error(403, "role_mismatch", "帳號身分與所選身分不符")

        # 4. 簽發憑證並記錄登入
        cur.execute(
            "INSERT INTO usage_logs (user_id, event, metadata) VALUES (%s, 'login', %s)",
            (user["user_id"], Jsonb({"role": user["role"]})),
        )
    return _token_response(user, row["pv"])


# ---------------------------------------------------------------- 目前登入者

@router.get("/me")
def me(user: CurrentUser):
    return {"user": user}


# ---------------------------------------------------------------- 個人資料與修改密碼（手冊 UC-06、表 6-1-15）
#   只改姓名不需要密碼；改 Email 或密碼涉及帳號控制權，必須輸入目前密碼（E3）。
#   目前密碼輸錯會計入登入失敗次數，避免別人拿到已登入的畫面後反覆猜密碼。

def _check_current_password(cur, conn, user: dict, password: str) -> None:
    cur.execute(
        """SELECT CEIL(EXTRACT(EPOCH FROM (locked_until - now())) / 60)::int AS minutes_left
           FROM login_attempts WHERE email = %s AND locked_until > now()""",
        (user["email"],),
    )
    locked = cur.fetchone()
    if locked:
        raise _error(423, "locked", f"密碼錯誤次數過多，請於 {locked['minutes_left']} 分鐘後再試",
                     retry_after_minutes=locked["minutes_left"])
    cur.execute("SELECT password_hash FROM users WHERE user_id = %s", (user["user_id"],))
    if not verify_password(password, cur.fetchone()["password_hash"]):
        result = _record_failure(cur, user["email"])
        conn.commit()
        if result["remaining"] == 0:
            raise _error(423, "locked", f"密碼錯誤次數過多，請於 {settings.login_lock_minutes} 分鐘後再試",
                         retry_after_minutes=settings.login_lock_minutes)
        raise _error(400, "current_password_incorrect", f"目前密碼錯誤，還可以再試 {result['remaining']} 次",
                     remaining=result["remaining"])
    cur.execute("DELETE FROM login_attempts WHERE email = %s", (user["email"],))


class ProfileIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)] | None = None
    email: EmailStr | None = None
    current_password: str | None = Field(default=None, max_length=1024)


@router.patch("/me")
def update_me(body: ProfileIn, user: CurrentUser):
    name = body.name if body.name is not None else user["name"]
    email = normalize_email(body.email) if body.email is not None else user["email"]

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        if email != user["email"]:
            if not body.current_password:
                raise _error(400, "current_password_required", "變更 Email 需要輸入目前密碼")
            _check_current_password(cur, conn, user, body.current_password)
        try:
            cur.execute(
                f"""UPDATE users SET name = %s, email = %s, updated_at = now()
                    WHERE user_id = %s RETURNING {USER_SESSION_COLUMNS}""",
                (name, email, user["user_id"]),
            )
        except UniqueViolation:
            conn.rollback()
            raise _error(409, "email_taken", "這個 Email 已經被其他帳號使用") from None
        return {"user": cur.fetchone()}


class AnimationAppearance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    style: Literal["classic", "academy"] = "classic"
    hat: bool = False
    glasses: bool = False
    coat: Literal["indigo", "moss", "plum"] = "indigo"
    hair: Literal["auburn", "cocoa"] = "auburn"


class CharacterAppearance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hair: Literal["crop", "swept", "waves", "tied", "bob", "fringe", "curl", "pony", "bun", "braid", "spiky", "long"]
    hair_color: Literal["ink", "coffee", "amber", "sand", "silver", "violet", "rose", "teal", "navy", "cream"] | None = None
    skin: Literal["porcelain", "light", "warm", "golden", "tan", "copper", "deep", "rich"]
    face: Literal["oval", "round", "heart", "square", "long"] | None = None
    eyes: Literal["bright", "soft", "wide", "sleepy", "wink", "smile", "sharp"] | None = None
    iris: Literal["ink", "brown", "green", "blue", "amber", "violet"] | None = None
    brows: Literal["plain", "arch", "bold", "straight", "soft"] | None = None
    mouth: Literal["smile", "neutral", "grin", "pout", "surprise", "cat"] | None = None
    makeup: Literal["none", "blush", "freckles", "star", "heart", "rose"] | None = None
    top: Literal["tee", "hoodie", "cardigan", "jacket", "blazer", "shirt", "overalls", "sweater", "vest", "tunic"] | None = None
    outfit: Literal["clay", "pine", "indigo", "plum", "cream", "berry", "ocean", "ash", "gold", "mint", "petal", "denim"]
    bottom: Literal["trousers", "jeans", "shorts", "skirt", "pleated", "cargo", "flared"] | None = None
    bottom_color: Literal["navy", "denim", "khaki", "dark", "cream", "clay", "plum", "moss"] | None = None
    shoes: Literal["sneakers", "boots", "loafers", "sandals", "high", "mary"] | None = None
    shoe_color: Literal["cocoa", "cream", "rust", "black", "blue", "olive"] | None = None
    headwear: Literal["none", "beret", "beanie", "cap", "ribbon", "flower", "crown", "bucket"] | None = None
    facewear: Literal["none", "round", "square", "sun", "monocle", "mask"] | None = None
    accessory: Literal["none", "pin", "scarf", "bowtie", "tie", "pendant", "earring", "satchel", "backpack", "badge", "glasses"]
    background: Literal["honey", "sage", "sky", "rose", "lilac", "warm"] | None = None
    animation: AnimationAppearance | None = None


class SavedLook(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
    appearance: CharacterAppearance


class CharacterIn(CharacterAppearance):
    looks: list[SavedLook | None] | None = Field(default=None, min_length=3, max_length=3)


@router.put("/me/character")
def save_character(body: CharacterIn, user: CurrentUser):
    if user["role"] not in {"student", "teacher"}:
        raise _error(403, "forbidden", "只有教師與學生可以自訂人物")

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""UPDATE users SET character = COALESCE(character, '{{}}'::jsonb) || %s, updated_at = now()
                WHERE user_id = %s RETURNING {USER_SESSION_COLUMNS}""",
            (Jsonb(body.model_dump(exclude_none=True)), user["user_id"]),
        )
        updated = cur.fetchone()
        if updated is None:
            raise _error(404, "user_not_found", "找不到帳號")
    return {"user": updated}


class PasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=8)

    @field_validator("new_password")
    @classmethod
    def password_bytes(cls, v: str) -> str:
        if len(v.encode("utf-8")) > PASSWORD_MAX_BYTES:
            raise ValueError("密碼太長（最多 256 個位元組）")
        return v


@router.post("/password")
def change_password(body: PasswordIn, user: CurrentUser):
    """改密碼後，其他裝置上的登入一律失效；這次的請求回傳新的登入憑證，讓目前畫面不必重新登入。"""
    if body.new_password == body.current_password:
        raise _error(400, "password_same", "新密碼不能與目前密碼相同")
    new_hash = hash_password(body.new_password)       # scrypt 較慢，先在交易外算好
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _check_current_password(cur, conn, user, body.current_password)
        cur.execute(
            f"""UPDATE users SET password_hash = %s, password_changed_at = now(),
                                 must_change_password = FALSE, updated_at = now()
                WHERE user_id = %s RETURNING {USER_SESSION_COLUMNS}, {PASSWORD_VERSION}""",
            (new_hash, user["user_id"]),
        )
        updated = cur.fetchone()
    pv = updated.pop("pv")
    return _token_response(updated, pv)
