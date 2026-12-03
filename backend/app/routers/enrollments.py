"""修課名單（手冊 FR-06、FR-07、表 6-1-6、UC-02 例外 E1～E5、使用手冊 §12-4）。

  - 只有課程擁有者（教師）或管理員能管理；學生不能自行選課，也沒有邀請碼或審核流程（FR-07）
  - 單筆加入：輸入完整 Email，必須是已存在、啟用中的學生帳號
  - CSV 匯入：欄位「姓名,Email,學號」，UTF-8，最多 200 筆；格式錯誤或超過上限整份拒絕。
    沒有帳號的學生會自動建立，初始密碼為學號；已有帳號者不修改密碼與角色
  - 撤銷：保留紀錄（status = revoked），同時取消該學生 LINE 上對這門課的選擇
  - 重新加入已撤銷的學生：同一筆紀錄改回 active，觀看紀錄與提問紀錄都保留
"""
import csv
import io
from typing import Annotated

from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from ..db import pool
from ..deps import require_roles
from ..security import PASSWORD_MAX_BYTES, hash_password
from .courses import get_course_for_manage

router = APIRouter(prefix="/api/courses", tags=["enrollments"])

Manager = Annotated[dict, Depends(require_roles("teacher", "admin"))]

MAX_ROWS = 200
MAX_CSV_BYTES = 1024 * 1024
MIN_STUDENT_NO = 8            # 學號當初始密碼，長度須符合密碼規則（至少 8 字元）
HEADER = ["姓名", "Email", "學號"]

ENROLLMENT_COLUMNS = """e.student_id, u.name, u.email, u.is_active, e.status, e.enrolled_at, e.revoked_at,
                        COALESCE(p.completed_videos, 0) AS completed_videos,
                        COALESCE(p.total_videos, 0)     AS total_videos"""


def _error(status_code: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status_code, {"code": code, "message": message, **extra})


def normalize_email(raw: str) -> str | None:
    try:
        return validate_email(raw.strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError:
        return None


def _enroll(cur, course_id: int, student_id: int, by: int) -> str:
    """加入或恢復修課。回傳 added（新加入）、restored（從撤銷恢復）或 already（本來就在名單上）。"""
    cur.execute(
        """INSERT INTO enrollments AS e (course_id, student_id, assigned_by)
           VALUES (%s, %s, %s)
           ON CONFLICT (course_id, student_id) DO UPDATE
             SET status = 'active', revoked_at = NULL, revoked_by = NULL,
                 assigned_by = EXCLUDED.assigned_by, enrolled_at = now()
             WHERE e.status = 'revoked'
           RETURNING (xmax = 0) AS inserted""",
        (course_id, student_id, by),
    )
    row = cur.fetchone()
    if row is None:
        return "already"
    return "added" if row["inserted"] else "restored"


# ---------------------------------------------------------------- 名單

@router.get("/{course_id}/enrollments")
def list_enrollments(course_id: int, user: Manager):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(
            f"""SELECT {ENROLLMENT_COLUMNS}
                FROM enrollments e
                JOIN users u ON u.user_id = e.student_id
                LEFT JOIN v_course_progress p ON p.course_id = e.course_id AND p.student_id = e.student_id
                WHERE e.course_id = %s
                ORDER BY e.status, u.name, u.email""",
            (course_id,),
        )
        rows = cur.fetchall()
    return {
        "enrollments": rows,
        "active_count": sum(1 for r in rows if r["status"] == "active"),
    }


# ---------------------------------------------------------------- 單筆加入

class EnrollIn(BaseModel):
    email: str = Field(min_length=1, max_length=255)


@router.post("/{course_id}/enrollments")
def add_enrollment(course_id: int, body: EnrollIn, user: Manager):
    email = normalize_email(body.email)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        student = None
        if email:
            cur.execute("SELECT user_id, name, email, role, is_active FROM users WHERE email = %s", (email,))
            student = cur.fetchone()
        # 帳號不存在、不是學生、已停用：都回同一個錯誤（E2）
        if student is None or student["role"] != "student" or not student["is_active"]:
            raise _error(404, "student_not_found", "找不到這個學生帳號，請確認 Email 是否正確，或改用 CSV 匯入建立帳號")
        result = _enroll(cur, course_id, student["user_id"], user["user_id"])
    messages = {
        "added": f"已將 {student['name']} 加入課程",
        "restored": f"已將 {student['name']} 重新加入課程",
        "already": f"{student['name']} 已經在修課名單上",
    }
    return {"result": result, "message": messages[result],
            "student": {k: student[k] for k in ("user_id", "name", "email")}}


# ---------------------------------------------------------------- CSV 匯入

def _parse_csv(raw: bytes) -> list[dict]:
    """解析整份檔案；格式錯誤時丟 400，整份不匯入（E4、E5）。"""
    if len(raw) > MAX_CSV_BYTES:
        raise _error(400, "csv_too_large", "檔案太大（上限 1 MB）")
    try:
        text = raw.decode("utf-8-sig")          # 也接受 Excel 存出的 UTF-8 BOM
    except UnicodeDecodeError:
        raise _error(400, "csv_encoding", "檔案不是 UTF-8 編碼，請在 Excel 另存為「CSV UTF-8」") from None

    rows = list(csv.reader(io.StringIO(text)))
    while rows and not any(c.strip() for c in rows[-1]):
        rows.pop()                              # 忽略檔尾空行
    if not rows or [c.strip() for c in rows[0][:3]] != HEADER:
        raise _error(400, "csv_header", "第一列必須是欄位名稱：姓名,Email,學號")

    body = [r for r in rows[1:] if any(c.strip() for c in r)]
    if not body:
        raise _error(400, "csv_empty", "檔案中沒有學生資料")
    if len(body) > MAX_ROWS:
        raise _error(400, "csv_too_many", f"一次最多匯入 {MAX_ROWS} 筆，這份有 {len(body)} 筆，請分批匯入")

    parsed = []
    for i, r in enumerate(rows[1:], start=2):   # 列號從 2 開始（第 1 列是標題），方便老師對照 Excel
        if not any(c.strip() for c in r):
            continue
        r = (r + ["", "", ""])[:3]
        parsed.append({"line": i, "name": r[0].strip(), "email_raw": r[1].strip(), "student_no": r[2].strip()})
    return parsed


@router.post("/{course_id}/enrollments/import")
def import_enrollments(course_id: int, user: Manager, file: UploadFile = File(...)):
    rows = _parse_csv(file.file.read())

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)

    # 1. 逐列檢查格式與檔案內重複
    skipped, valid, seen = [], [], set()
    for r in rows:
        email = normalize_email(r["email_raw"]) if r["email_raw"] else None
        reason = None
        if not r["name"]:
            reason = "姓名空白"
        elif len(r["name"]) > 100:
            reason = "姓名太長（最多 100 字）"
        elif email is None:
            reason = "Email 格式錯誤"
        elif email in seen:
            reason = "與前面的列重複"
        if reason:
            skipped.append({"line": r["line"], "email": r["email_raw"], "reason": reason})
            continue
        seen.add(email)
        valid.append({**r, "email": email})

    # 2. 查出已有的帳號；需要新建的帳號先在交易外算好密碼雜湊（scrypt 較慢，避免長時間占用連線）
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT user_id, email, role, is_active FROM users WHERE email = ANY(%s)",
                    ([v["email"] for v in valid],))
        existing = {u["email"]: u for u in cur.fetchall()}

    for v in valid:
        if v["email"] in existing:
            continue
        no = v["student_no"]
        if len(no) < MIN_STUDENT_NO or len(no.encode("utf-8")) > PASSWORD_MAX_BYTES:
            v["skip"] = f"沒有帳號，且學號不足 {MIN_STUDENT_NO} 碼，無法當作初始密碼"
            continue
        v["password_hash"] = hash_password(no)

    # 3. 一個交易內建立帳號並加入課程
    created, added, restored, already = [], [], [], []
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        for v in valid:
            if "skip" in v:
                skipped.append({"line": v["line"], "email": v["email"], "reason": v["skip"]})
                continue
            account = existing.get(v["email"])
            if account is None:
                cur.execute(
                    """INSERT INTO users (name, email, password_hash, role, must_change_password)
                       VALUES (%s, %s, %s, 'student', TRUE)
                       ON CONFLICT (email) DO NOTHING
                       RETURNING user_id, email, role, is_active""",
                    (v["name"], v["email"], v["password_hash"]),
                )
                account = cur.fetchone()
                if account is None:             # 剛好在匯入期間有人用這個 Email 註冊：沿用既有帳號
                    cur.execute("SELECT user_id, email, role, is_active FROM users WHERE email = %s", (v["email"],))
                    account = cur.fetchone()
                else:
                    created.append({"line": v["line"], "name": v["name"], "email": v["email"]})
            if account["role"] != "student":
                skipped.append({"line": v["line"], "email": v["email"], "reason": "這個 Email 是教師或管理員帳號"})
                continue
            if not account["is_active"]:
                skipped.append({"line": v["line"], "email": v["email"], "reason": "帳號已停用"})
                continue
            result = _enroll(cur, course_id, account["user_id"], user["user_id"])
            item = {"line": v["line"], "name": v["name"], "email": v["email"]}
            {"added": added, "restored": restored, "already": already}[result].append(item)

    skipped.sort(key=lambda s: s["line"])
    return {
        "total": len(rows),
        "created": created,          # 新建立的學生帳號（初始密碼為學號）
        "added": added,              # 新加入課程
        "restored": restored,        # 原本被撤銷，重新加入
        "already": already,          # 本來就在名單上
        "skipped": skipped,          # 未處理的列與原因
    }


# ---------------------------------------------------------------- 撤銷

@router.delete("/{course_id}/enrollments/{student_id}")
def revoke_enrollment(course_id: int, student_id: int, user: Manager):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(
            """UPDATE enrollments SET status = 'revoked', revoked_at = now(), revoked_by = %s
               WHERE course_id = %s AND student_id = %s AND status = 'active'""",
            (user["user_id"], course_id, student_id),
        )
        if cur.rowcount == 0:
            raise _error(404, "enrollment_not_found", "這位學生不在修課名單上")
        # LINE 上正在使用這門課的話一併取消，下次提問要重新選課
        cur.execute(
            """UPDATE line_accounts SET active_course_id = NULL, chat_state = 'idle', context_since = now()
               WHERE user_id = %s AND active_course_id = %s""",
            (student_id, course_id),
        )
    return {"ok": True}
