"""多影片批次上傳（手冊 FR-09、圖 6-1-5、圖 7-4-2）。

手冊是一個請求送出 1～10 個檔案；主機 nginx 限制單一請求 520 MB，因此改成兩步：
  1. POST /api/courses/{id}/video-batches：送出檔名清單，建立批次與每個檔案一列 pending
  2. POST /api/video-batches/{id}/items/{n}：逐檔上傳；不合格的檔案記為 failed 後繼續下一檔，已成功的不回滾
批次狀態不另存，每次查詢由各項目的上傳結果與影片處理狀態推導（手冊：避免兩份狀態互相矛盾）：
  creating（還有檔案沒上傳）→ processing（還有影片在處理）→ completed／partial／failed
"""
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from ..db import pool
from .courses import get_course_for_manage
from .videos import (NOTIFY_CHANNEL, SPEECH_LANGUAGES, ManageUser, _err, check_content_length,
                     store_upload)

router = APIRouter(prefix="/api", tags=["video-batches"])

MAX_FILES = 10
STALE_HOURS = 2          # 超過這個時間仍未上傳的項目，視為「上傳未完成」（未拍板 candidate）

# 項目狀態由查詢推導：waiting 等待上傳、processing 處理中、completed、failed、removed（影片之後被刪除）
ITEM_STATE_SQL = f"""
    CASE
      WHEN i.upload_status = 'pending' AND b.created_at < now() - interval '{STALE_HOURS} hours' THEN 'failed'
      WHEN i.upload_status = 'pending' THEN 'waiting'
      WHEN i.upload_status = 'failed'  THEN 'failed'
      WHEN v.video_id IS NULL          THEN 'removed'
      WHEN v.status IN ('queued', 'processing') THEN 'processing'
      WHEN v.status = 'completed'      THEN 'completed'
      ELSE 'failed'
    END"""


def batch_status(states: list[str]) -> str:
    """手冊圖 7-4-2：仍有未結束項目維持進行中；全部完成 completed、全部失敗 failed、兩者皆有 partial。"""
    if "waiting" in states:
        return "creating"
    if "processing" in states:
        return "processing"
    counted = [s for s in states if s != "removed"]
    if not counted or all(s == "completed" for s in counted):
        return "completed"
    if all(s == "failed" for s in counted):
        return "failed"
    return "partial"


def _items(cur, batch_ids: list[int]) -> dict[int, list[dict]]:
    cur.execute(
        f"""SELECT i.batch_id, i.item_no, i.original_name, i.upload_status, i.error_message, i.uploaded_at,
                   i.video_id, v.title, v.status AS video_status, v.error_message AS video_error,
                   {ITEM_STATE_SQL} AS state,
                   (i.upload_status = 'pending' AND b.created_at < now() - interval '{STALE_HOURS} hours') AS stale
            FROM video_batch_items i
            JOIN video_batches b ON b.batch_id = i.batch_id
            LEFT JOIN videos v ON v.video_id = i.video_id
            WHERE i.batch_id = ANY(%s)
            ORDER BY i.batch_id, i.item_no""",
        (batch_ids,),
    )
    out: dict[int, list[dict]] = {bid: [] for bid in batch_ids}
    for r in cur.fetchall():
        if r["stale"]:
            r["error_message"] = "上傳未完成（頁面在上傳途中關閉或連線中斷），請重新上傳這個檔案"
        elif r["state"] == "failed" and r["upload_status"] != "failed":
            r["error_message"] = r["video_error"] or "影片處理失敗"
        out[r["batch_id"]].append(r)
    return out


def _summary(batch: dict, items: list[dict]) -> dict:
    states = [i["state"] for i in items]
    counts = {s: states.count(s) for s in set(states)}
    retryable = sum(1 for i in items if i["state"] == "failed" and i["video_status"] == "failed")
    return {**batch, "status": batch_status(states), "counts": counts, "retryable": retryable, "items": items}


def _load_batch(cur, batch_id: int, user: dict, lock: bool = False) -> dict:
    cur.execute(f"SELECT * FROM video_batches WHERE batch_id = %s {'FOR UPDATE' if lock else ''}", (batch_id,))
    batch = cur.fetchone()
    if batch is None:
        raise _err(404, "video_batch_not_found", "找不到這個批次")
    get_course_for_manage(cur, batch["course_id"], user)      # 沒有管理權時回 404／403
    return batch


def _detail(cur, batch: dict) -> dict:
    return _summary(batch, _items(cur, [batch["batch_id"]])[batch["batch_id"]])


# ---------------------------------------------------------------- 建立批次

class BatchFile(BaseModel):
    name: str = Field(min_length=1, max_length=255)


class BatchIn(BaseModel):
    files: list[BatchFile]
    speech_language: str = "zh"


@router.post("/courses/{course_id}/video-batches", status_code=status.HTTP_201_CREATED)
def create_batch(course_id: int, body: BatchIn, user: ManageUser):
    if not 1 <= len(body.files) <= MAX_FILES:
        raise _err(400, "video_batch_limit_exceeded", f"一次可以上傳 1～{MAX_FILES} 支影片")
    if body.speech_language not in SPEECH_LANGUAGES:
        raise _err(400, "invalid_language", "影片語言只能是中文、英文或中英混合")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(
            """INSERT INTO video_batches (course_id, created_by, speech_language) VALUES (%s, %s, %s)
               RETURNING *""",
            (course_id, user["user_id"], body.speech_language),
        )
        batch = cur.fetchone()
        cur.executemany(
            "INSERT INTO video_batch_items (batch_id, item_no, original_name) VALUES (%s, %s, %s)",
            [(batch["batch_id"], n, f.name.replace("\\", "/").rsplit("/", 1)[-1].strip()[:255] or f"檔案 {n}")
             for n, f in enumerate(body.files, start=1)],
        )
        return {"batch": _detail(cur, batch)}


# ---------------------------------------------------------------- 逐檔上傳

@router.post("/video-batches/{batch_id}/items/{item_no}")
def upload_item(batch_id: int, item_no: int, request: Request, user: ManageUser,
                file: Annotated[UploadFile, File()], title: Annotated[str, Form()] = ""):
    """上傳批次中的一個檔案。檔案不合格不回錯誤碼，而是把這一項記為 failed，讓前端繼續下一檔。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        batch = _load_batch(cur, batch_id, user)
        cur.execute("SELECT upload_status FROM video_batch_items WHERE batch_id = %s AND item_no = %s",
                    (batch_id, item_no))
        item = cur.fetchone()
    if item is None:
        file.file.close()
        raise _err(404, "video_batch_item_not_found", "批次中沒有這個項目")
    if item["upload_status"] != "pending":
        file.file.close()
        raise _err(409, "video_batch_item_done", "這個檔案已經上傳過")

    try:
        check_content_length(request)
        result = store_upload(batch["course_id"], user, file, title, batch["speech_language"])
    except HTTPException as e:
        detail = e.detail if isinstance(e.detail, dict) else {"message": str(e.detail)}
        upload_status, video_id, message = "failed", None, detail.get("message", "上傳失敗")
    else:
        video_id = result["video"]["video_id"]
        if result["already_in_course"]:
            upload_status, message = "duplicate", "這支影片已經在本課程中"
        elif result["duplicate"]:
            upload_status, message = "duplicate", "之前上傳過，已直接加入本課程，不重新處理"
        else:
            upload_status, message = "uploaded", None

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        # 條件式更新：同一項目被重複送出時，只有第一次的結果會寫入
        cur.execute(
            """UPDATE video_batch_items SET upload_status = %s, video_id = %s, error_message = %s, uploaded_at = now()
               WHERE batch_id = %s AND item_no = %s AND upload_status = 'pending'""",
            (upload_status, video_id, message, batch_id, item_no),
        )
        return {"batch": _detail(cur, batch)}


# ---------------------------------------------------------------- 查詢

@router.get("/courses/{course_id}/video-batches")
def list_batches(course_id: int, user: ManageUser):
    """這門課最近 10 個批次與逐項狀態（教師輪詢進度用）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("""SELECT * FROM video_batches WHERE course_id = %s
                       ORDER BY created_at DESC, batch_id DESC LIMIT 10""", (course_id,))
        batches = cur.fetchall()
        items = _items(cur, [b["batch_id"] for b in batches]) if batches else {}
        return {"batches": [_summary(b, items[b["batch_id"]]) for b in batches]}


@router.get("/video-batches/{batch_id}")
def get_batch(batch_id: int, user: ManageUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        return {"batch": _detail(cur, _load_batch(cur, batch_id, user))}


# ---------------------------------------------------------------- 重試

@router.post("/video-batches/{batch_id}/retry")
def retry_batch(batch_id: int, user: ManageUser):
    """把批次中處理失敗的影片放回佇列（手冊圖 6-1-5 步驟 11～15）。上傳就失敗的檔案需要重新上傳。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        batch = _load_batch(cur, batch_id, user, lock=True)
        cur.execute(
            """SELECT v.video_id, v.file_path FROM video_batch_items i JOIN videos v ON v.video_id = i.video_id
               WHERE i.batch_id = %s AND v.status = 'failed' FOR UPDATE OF v""",
            (batch_id,),
        )
        failed = cur.fetchall()
        ready = [r["video_id"] for r in failed if not r["file_path"] or Path(r["file_path"]).exists()]
        if not failed:
            raise _err(409, "video_batch_nothing_to_retry", "這個批次沒有處理失敗的影片")
        if not ready:
            raise _err(409, "source_missing", "原始影片檔已不存在，請重新上傳")
        cur.execute(
            """UPDATE videos SET status = 'queued', queued_at = now(), error_code = NULL, error_message = NULL,
                                 failed_at = NULL, updated_at = now()
               WHERE video_id = ANY(%s) AND status = 'failed'""",
            (ready,),
        )
        for vid in ready:
            cur.execute("SELECT pg_notify(%s, %s)", (NOTIFY_CHANNEL, str(vid)))
        return {"requeued": len(ready), "batch": _detail(cur, batch)}
