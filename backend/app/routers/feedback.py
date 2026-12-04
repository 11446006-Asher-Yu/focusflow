"""問題回報（手冊 FR-23、UC-06 步驟 6 與 E6、UC-09 步驟 5、表 8-2-22／8-2-23）。

  - 學生與教師可提交（管理員不提交，負責處理）：分類、影響程度、描述（2000 字內），
    可附最多 3 張截圖（JPEG、PNG、WebP，每張 10 MiB 以內，檢查檔案實際內容而不是副檔名）
  - 回報與截圖在同一個交易內寫入；任何一張截圖不合格就整筆拒絕（E6）
  - 截圖只有回報者本人與管理員能讀取
  - 管理員依狀態瀏覽，更新處理狀態（待處理、處理中、已解決、已關閉）與備註
  - 每人每天最多 FEEDBACK_DAILY_LIMIT 筆（未拍板 candidate：手冊沒有規定，避免公開展示時被大量灌檔）
"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from ..config import settings
from ..db import pool
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="/api/feedback", tags=["feedback"])
admin_router = APIRouter(prefix="/api/admin/feedback", tags=["admin"])

Reporter = Annotated[dict, Depends(require_roles("student", "teacher"))]
Admin = Annotated[dict, Depends(require_roles("admin"))]

Category = Literal["login_account", "course_video", "ai_qa", "line_bot", "shorts", "ui_operation", "other"]
Severity = Literal["blocking", "partial", "minor"]
Status = Literal["open", "in_progress", "resolved", "closed"]

MAX_FILES = 3
MAX_FILE_BYTES = 10 * 1024 * 1024
DESCRIPTION_MAX = 2000
CONTEXT_MAX = 200

FEEDBACK_COLUMNS = """f.feedback_id, f.reporter_role, f.category, f.severity, f.description, f.page_context,
                      f.course_video_name, f.status, f.admin_note, f.created_at, f.updated_at"""
# 附件清單只取中繼資料，不載入影像本體
ATTACHMENTS_JSON = """COALESCE((SELECT jsonb_agg(jsonb_build_object(
                          'attachment_id', a.attachment_id, 'mime_type', a.mime_type,
                          'size_bytes', a.size_bytes, 'original_name', a.original_name) ORDER BY a.attachment_id)
                        FROM feedback_attachments a WHERE a.feedback_id = f.feedback_id), '[]'::jsonb) AS attachments"""


def _err(code: int, key: str, message: str, **extra) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message, **extra})


def sniff_image(head: bytes) -> str | None:
    """依檔案開頭的位元組判斷實際格式（不相信副檔名與瀏覽器送來的 Content-Type）。"""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def _read_images(files: list[UploadFile]) -> list[dict]:
    files = [f for f in files if f.filename]          # 表單沒選檔案時瀏覽器會送一個空欄位
    if len(files) > MAX_FILES:
        raise _err(400, "too_many_files", f"最多只能附 {MAX_FILES} 張截圖")
    images = []
    for f in files:
        name = (f.filename or "")[:255]
        data = f.file.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            raise _err(413, "file_too_large", f"「{name}」超過 10 MiB", filename=name)
        if not data:
            raise _err(400, "empty_file", f"「{name}」是空檔案", filename=name)
        mime = sniff_image(data[:16])
        if mime is None:
            raise _err(400, "not_image", f"「{name}」不是 JPEG、PNG 或 WebP 圖片", filename=name)
        images.append({"data": data, "mime": mime, "size": len(data), "name": name})
    return images


# ---------------------------------------------------------------- 提交與查看自己的回報

@router.post("", status_code=status.HTTP_201_CREATED)
def create_feedback(request: Request, user: Reporter,
                    category: Annotated[Category, Form()],
                    severity: Annotated[Severity, Form()],
                    description: Annotated[str, Form(max_length=DESCRIPTION_MAX * 4)],
                    page_context: Annotated[str, Form(max_length=2000)] = "",
                    course_video_name: Annotated[str, Form(max_length=2000)] = "",
                    files: Annotated[list[UploadFile] | None, File()] = None):
    # 先用 Content-Length 擋掉明顯過大的請求，不必讀完整個本體
    if int(request.headers.get("content-length") or 0) > MAX_FILES * MAX_FILE_BYTES + 256 * 1024:
        raise _err(413, "file_too_large", "截圖總大小超過上限（最多 3 張、每張 10 MiB）")

    description = description.strip()
    if not description:
        raise _err(400, "description_required", "請描述遇到的問題")
    if len(description) > DESCRIPTION_MAX:
        raise _err(400, "description_too_long", f"問題描述最多 {DESCRIPTION_MAX} 字")
    course_video_name = course_video_name.strip()
    if len(course_video_name) > CONTEXT_MAX:
        raise _err(400, "name_too_long", f"課程或影片名稱最多 {CONTEXT_MAX} 字")
    page_context = page_context.strip()[:CONTEXT_MAX]          # 系統自動帶入的欄位直接截斷（同手冊）

    images = _read_images(files or [])

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        # 同一位使用者的提交排隊進行，避免同時送出時超過每日上限
        cur.execute("SELECT 1 FROM users WHERE user_id = %s FOR UPDATE", (user["user_id"],))
        cur.execute(
            """SELECT count(*) AS n FROM feedbacks
               WHERE user_id = %s AND (created_at AT TIME ZONE 'Asia/Taipei')::date
                                       = (now() AT TIME ZONE 'Asia/Taipei')::date""",
            (user["user_id"],),
        )
        if cur.fetchone()["n"] >= settings.feedback_daily_limit:
            raise _err(429, "feedback_limit",
                       f"每人每天最多回報 {settings.feedback_daily_limit} 次，請明天再試")
        cur.execute(
            """INSERT INTO feedbacks (user_id, reporter_role, category, severity, description,
                                      page_context, course_video_name)
               VALUES (%s, %s, %s, %s, %s, NULLIF(%s, ''), NULLIF(%s, ''))
               RETURNING feedback_id""",
            (user["user_id"], user["role"], category, severity, description, page_context, course_video_name),
        )
        fid = cur.fetchone()["feedback_id"]
        for img in images:
            cur.execute(
                """INSERT INTO feedback_attachments (feedback_id, data, mime_type, size_bytes, original_name)
                   VALUES (%s, %s, %s, %s, %s)""",
                (fid, img["data"], img["mime"], img["size"], img["name"]),
            )
        cur.execute(f"SELECT {FEEDBACK_COLUMNS}, {ATTACHMENTS_JSON} FROM feedbacks f WHERE f.feedback_id = %s",
                    (fid,))
        return {"feedback": cur.fetchone()}


@router.get("")
def my_feedback(user: CurrentUser, limit: Annotated[int, Query(ge=1, le=50)] = 20):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {FEEDBACK_COLUMNS}, {ATTACHMENTS_JSON} FROM feedbacks f
                WHERE f.user_id = %s ORDER BY f.feedback_id DESC LIMIT %s""",
            (user["user_id"], limit),
        )
        rows = cur.fetchall()
    return {"feedback": rows, "daily_limit": settings.feedback_daily_limit}


@router.get("/attachments/{attachment_id}")
def get_attachment(attachment_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT a.data, a.mime_type, f.user_id FROM feedback_attachments a
               JOIN feedbacks f ON f.feedback_id = a.feedback_id WHERE a.attachment_id = %s""",
            (attachment_id,),
        )
        row = cur.fetchone()
    # 不是本人也不是管理員：與不存在回同一個錯誤，不透露附件是否存在
    if row is None or (row["user_id"] != user["user_id"] and user["role"] != "admin"):
        raise _err(404, "attachment_not_found", "找不到這張截圖")
    return Response(
        content=bytes(row["data"]), media_type=row["mime_type"],
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
                 "Content-Disposition": "inline"},
    )


# ---------------------------------------------------------------- 管理員處理

ADMIN_LIST_COLUMNS = f"""{FEEDBACK_COLUMNS}, u.name AS reporter_name, u.email AS reporter_email,
                         h.name AS handled_by_name,
                         (SELECT count(*) FROM feedback_attachments a WHERE a.feedback_id = f.feedback_id)
                             AS attachment_count"""


@admin_router.get("")
def admin_list_feedback(user: Admin,
                        status_: Annotated[Status | Literal[""], Query(alias="status")] = "",
                        category: Category | Literal[""] = "",
                        cursor: Annotated[int | None, Query(gt=0)] = None,
                        limit: Annotated[int, Query(ge=1, le=100)] = 30):
    """cursor 是上一頁最後一筆的 feedback_id（新到舊）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {ADMIN_LIST_COLUMNS}
                FROM feedbacks f
                JOIN users u ON u.user_id = f.user_id
                LEFT JOIN users h ON h.user_id = f.handled_by
                WHERE (%(s)s = '' OR f.status = %(s)s)
                  AND (%(c)s = '' OR f.category = %(c)s)
                  AND (%(cur)s::bigint IS NULL OR f.feedback_id < %(cur)s)
                ORDER BY f.feedback_id DESC LIMIT %(n)s""",
            {"s": status_, "c": category, "cur": cursor, "n": limit + 1},
        )
        rows = cur.fetchall()
        cur.execute("SELECT status, count(*) AS n FROM feedbacks GROUP BY status")
        counts = {r["status"]: r["n"] for r in cur.fetchall()}
    more = len(rows) > limit
    rows = rows[:limit]
    return {"feedback": rows, "counts": counts, "next_cursor": rows[-1]["feedback_id"] if more else None}


def _admin_detail(cur, feedback_id: int) -> dict:
    cur.execute(
        f"""SELECT {ADMIN_LIST_COLUMNS}, {ATTACHMENTS_JSON}
            FROM feedbacks f
            JOIN users u ON u.user_id = f.user_id
            LEFT JOIN users h ON h.user_id = f.handled_by
            WHERE f.feedback_id = %s""",
        (feedback_id,),
    )
    row = cur.fetchone()
    if row is None:
        raise _err(404, "feedback_not_found", "找不到這筆回報")
    return row


@admin_router.get("/{feedback_id}")
def admin_get_feedback(feedback_id: int, user: Admin):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"feedback": _admin_detail(cur, feedback_id)}


class FeedbackPatch(BaseModel):
    status: Status | None = None
    admin_note: str | None = Field(default=None, max_length=DESCRIPTION_MAX)

    @field_validator("admin_note")
    @classmethod
    def strip_note(cls, v):
        return v.strip() if v is not None else v


@admin_router.patch("/{feedback_id}")
def admin_update_feedback(feedback_id: int, body: FeedbackPatch, user: Admin):
    changes = body.model_dump(exclude_unset=True)
    changes = {k: v for k, v in changes.items() if not (k == "status" and v is None)}
    if not changes:
        raise _err(400, "nothing_to_update", "沒有要更新的欄位")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE feedbacks SET
                   status     = COALESCE(%(status)s, status),
                   admin_note = CASE WHEN %(set_note)s THEN NULLIF(%(note)s, '') ELSE admin_note END,
                   handled_by = %(admin)s,
                   updated_at = now()
               WHERE feedback_id = %(id)s""",
            {"status": changes.get("status"), "set_note": "admin_note" in changes,
             "note": changes.get("admin_note") or "", "admin": user["user_id"], "id": feedback_id},
        )
        if cur.rowcount == 0:
            raise _err(404, "feedback_not_found", "找不到這筆回報")
        return {"feedback": _admin_detail(cur, feedback_id)}
