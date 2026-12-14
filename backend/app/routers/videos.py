"""影片上傳、處理狀態與重試、掛載與刪除（手冊 UC-03、FR-08、FR-10、FR-11）。

上傳後影片進入 queued，並以 PostgreSQL NOTIFY 叫醒 worker（app/worker.py）；
實際的音訊抽取、語音辨識、切段與向量化都在 worker 進行，不佔用 API 的請求時間。
"""
import hashlib
import json
import os
import subprocess
import uuid
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .. import qa, youtube, youtube_link
from ..pipeline import PipelineError, subtitles
from ..config import resolve_path, settings
from .. import coins
from ..db import pool
from ..deps import CurrentUser, require_roles
from ..security import create_media_token, decode_media_token
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["videos"])

ManageUser = Annotated[dict, Depends(require_roles("teacher", "admin"))]

ALLOWED_EXT = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}
CHUNK = 1024 * 1024
NOTIFY_CHANNEL = "video_queued"
SPEECH_LANGUAGES = {"zh", "en", "mixed"}   # 中文／英文／中英混合（見 app/pipeline/stt.py）

VIDEO_COLUMNS = """v.video_id, v.title, v.source_type, v.youtube_video_id, v.duration_sec, v.speech_language, v.status,
                   v.attempt_count, v.error_code, v.error_message, v.queued_at, v.started_at,
                   v.completed_at, v.failed_at, v.created_at, cv.position, v.uploaded_by,
                   (SELECT count(*) FROM course_videos x WHERE x.video_id = v.video_id) AS course_count,
                   (SELECT count(*) FROM segments s WHERE s.video_id = v.video_id) AS segment_count,
                   (SELECT count(*) FROM segments s WHERE s.video_id = v.video_id
                                                     AND s.source = 'slide') AS slide_count,
                   v.slides_status, v.slides_error, v.transcript_mode, v.transcript_source,
                   (v.subtitle_path IS NOT NULL) AS has_subtitle_file,
                   (SELECT count(*) FROM segments s WHERE s.video_id = v.video_id
                                                     AND s.embedding IS NOT NULL) AS embedded_count,
                   (SELECT array_agg(DISTINCT s.language ORDER BY s.language) FROM segments s
                     WHERE s.video_id = v.video_id AND s.language IS NOT NULL) AS detected_languages,
                   (SELECT jsonb_build_object('status', yu.status, 'retryable', yu.retryable,
                                              'attempt_count', yu.attempt_count, 'error', yu.last_error,
                                              'privacy_status', yu.privacy_status)
                      FROM youtube_uploads yu WHERE yu.video_id = v.video_id) AS youtube_upload,
                   -- 教師加入時附的 YouTube 連結（不是系統自動上傳的，刪除影片時不會去刪 YouTube 上的那支）
                   (v.youtube_video_id IS NOT NULL AND NOT EXISTS (
                      SELECT 1 FROM youtube_uploads yu WHERE yu.video_id = v.video_id)) AS youtube_linked"""


def _err(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message})


def storage_dirs() -> tuple[Path, Path]:
    root = resolve_path(settings.storage_dir)
    videos, tmp = root / "videos", root / "tmp"
    videos.mkdir(parents=True, exist_ok=True)
    tmp.mkdir(parents=True, exist_ok=True)
    return videos, tmp


def probe(path: Path) -> dict:
    """用 ffprobe 確認是影片且有聲音，並取得長度。"""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", str(path)],
            capture_output=True, text=True, timeout=60, check=True,
        ).stdout
        info = json.loads(out)
    except (subprocess.SubprocessError, json.JSONDecodeError, OSError):
        return {"is_video": False}
    types = {s.get("codec_type") for s in info.get("streams", [])}
    try:
        duration = float(info.get("format", {}).get("duration"))
    except (TypeError, ValueError):
        duration = None
    return {"is_video": "video" in types, "has_audio": "audio" in types, "duration": duration}


# ---------------------------------------------------------------- 上傳

@router.post("/courses/{course_id}/videos", status_code=status.HTTP_201_CREATED)
def upload_video(course_id: int, request: Request, user: ManageUser,
                 file: Annotated[UploadFile, File()], title: Annotated[str, Form()] = "",
                 speech_language: Annotated[str, Form()] = "zh", youtube_url: Annotated[str, Form()] = "",
                 subtitle: Annotated[UploadFile | None, File()] = None):
    """上傳影片檔；可另附 YouTube 連結（手冊 FR-08）：辨識用上傳的檔案，播放改用 YouTube，不再自動上傳。
    可另附字幕檔（.srt／.vtt，v0.15）：有字幕就直接當逐字稿，不做語音辨識。"""
    check_content_length(request)
    youtube_id, youtube_title = None, None
    try:
        subtitle_file = read_subtitle_upload(subtitle)
    except HTTPException:
        file.file.close()
        raise
    try:
        with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            get_course_for_manage(cur, course_id, user)
            if youtube_url.strip():
                youtube_id = youtube_link.parse_video_id(youtube_url)
                check_youtube_unused(cur, course_id, youtube_id)
        if youtube_id:
            youtube_title = youtube_link.lookup(youtube_id)["title"]
    except youtube_link.LinkError as e:
        file.file.close()
        raise _err(e.status, e.code, e.message)
    except HTTPException:
        file.file.close()
        raise
    result = store_upload(course_id, user, file, title, speech_language,
                          youtube_id=youtube_id, fallback_title=youtube_title, subtitle_file=subtitle_file)
    return {"video": result["video"], "duplicate": result["duplicate"]}


def read_subtitle_upload(subtitle: UploadFile | None) -> tuple[str, bytes] | None:
    """檢查教師附的字幕檔：.srt／.vtt、2 MB 以內、至少有一句帶時間的字幕。回傳（副檔名, 內容）。"""
    if subtitle is None or not (subtitle.filename or "").strip():
        return None
    try:
        ext = Path(subtitle.filename).suffix.lower()
        if ext not in subtitles.SUBTITLE_EXT:
            raise _err(400, "subtitle_invalid", "字幕檔只接受 .srt 或 .vtt")
        data = subtitle.file.read(subtitles.MAX_SUBTITLE_BYTES + 1)
        if len(data) > subtitles.MAX_SUBTITLE_BYTES:
            raise _err(400, "subtitle_invalid", "字幕檔超過 2 MB")
        tmp = Path(storage_dirs()[1]) / f"{uuid.uuid4().hex}{ext}"
        try:
            tmp.write_bytes(data)
            if not subtitles.read_subtitle_file(tmp):
                raise _err(400, "subtitle_invalid", "字幕檔裡沒有讀到帶時間的字幕")
        except PipelineError as e:
            raise _err(400, "subtitle_invalid", e.message)
        finally:
            tmp.unlink(missing_ok=True)
        return ext, data
    finally:
        subtitle.file.close()


def check_youtube_unused(cur, course_id: int, youtube_id: str) -> None:
    """同一支 YouTube 影片在系統裡只能有一支影片；同課程重複加入即為手冊 UC-03 的 E4。"""
    cur.execute(
        """SELECT v.video_id, EXISTS (SELECT 1 FROM course_videos cv
                                      WHERE cv.video_id = v.video_id AND cv.course_id = %s) AS in_course
           FROM videos v WHERE v.youtube_video_id = %s""",
        (course_id, youtube_id),
    )
    row = cur.fetchone()
    if row and row["in_course"]:
        raise _err(409, "youtube_duplicate", "這支 YouTube 影片已經在本課程中")
    if row:
        raise _err(409, "youtube_in_use",
                   "這支 YouTube 影片已經在其他課程加入過；可以用「加入既有影片」把它加到本課程")


def check_content_length(request: Request) -> None:
    if int(request.headers.get("content-length") or 0) > settings.max_upload_mb * 1024 * 1024 + CHUNK:
        raise _err(413, "file_too_large", f"影片超過 {settings.max_upload_mb} MB")


def store_upload(course_id: int, user: dict, file: UploadFile, title: str, speech_language: str,
                 youtube_id: str | None = None, fallback_title: str | None = None,
                 subtitle_file: tuple[str, bytes] | None = None) -> dict:
    """接收一個影片檔、檢查、存檔並掛到課程（單檔上傳與批次上傳共用）。不合格時丟出 HTTPException。

    youtube_id：教師附上的 YouTube 影片（已確認存在、未被其他影片使用）；fallback_title：沒填標題時使用。
    回傳 {"video": 影片列, "duplicate": 檔案之前上傳過（沿用既有影片）, "already_in_course": 本來就在這門課}。
    呼叫端須先確認使用者能管理這門課。
    """
    max_bytes = settings.max_upload_mb * 1024 * 1024
    try:
        if speech_language not in SPEECH_LANGUAGES:
            raise _err(400, "invalid_language", "影片語言只能是中文、英文或中英混合")
        ext = Path(file.filename or "").suffix.lower()
        if ext not in ALLOWED_EXT:
            raise _err(400, "not_video", "只接受影片檔（mp4、mov、m4v、mkv、webm、avi）")
        title = (title.strip() or fallback_title or Path(file.filename or "").stem).strip()[:200] or "未命名影片"

        videos_dir, tmp_dir = storage_dirs()
        tmp_path = tmp_dir / f"{uuid.uuid4().hex}{ext}"
        sha = hashlib.sha256()
        size = 0
        try:
            with open(tmp_path, "wb") as out:
                while chunk := file.file.read(CHUNK):
                    size += len(chunk)
                    if size > max_bytes:
                        raise _err(413, "file_too_large", f"影片超過 {settings.max_upload_mb} MB")
                    sha.update(chunk)
                    out.write(chunk)
            if size == 0:
                raise _err(400, "empty_file", "檔案是空的")

            info = probe(tmp_path)
            if not info["is_video"]:
                raise _err(400, "not_video", "這個檔案不是可讀取的影片")
            if not info["has_audio"]:
                raise _err(400, "no_audio", "影片沒有聲音，無法產生逐字稿")

            file_hash = sha.hexdigest()
            final_path = videos_dir / f"{file_hash}{ext}"

            with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
                try:
                    cur.execute(
                        """INSERT INTO videos (uploaded_by, title, source_type, file_path, file_hash, duration_sec,
                                               speech_language, youtube_video_id)
                           VALUES (%s, %s, 'upload', %s, %s, %s, %s, %s)
                           ON CONFLICT (file_hash) WHERE file_hash IS NOT NULL DO NOTHING
                           RETURNING video_id""",
                        (user["user_id"], title, str(final_path), file_hash, info["duration"], speech_language,
                         youtube_id),
                    )
                except psycopg.errors.UniqueViolation:
                    # 檢查之後、寫入之前，另一個請求剛好用了同一支 YouTube 影片
                    raise _err(409, "youtube_in_use", "這支 YouTube 影片剛剛已被加入系統，請重新整理後再試")
                row = cur.fetchone()
                duplicate = row is None
                if duplicate:
                    # 同一個檔案已上傳過：不重複處理，只把既有影片掛到這門課
                    cur.execute("SELECT video_id FROM videos WHERE file_hash = %s", (file_hash,))
                    video_id = cur.fetchone()["video_id"]
                    if youtube_id:
                        # 既有影片還沒有 YouTube 影片、也沒排入自動上傳時，補上教師給的連結
                        cur.execute(
                            """UPDATE videos SET youtube_video_id = %s, updated_at = now()
                               WHERE video_id = %s AND youtube_video_id IS NULL
                                 AND NOT EXISTS (SELECT 1 FROM youtube_uploads yu WHERE yu.video_id = videos.video_id)""",
                            (youtube_id, video_id),
                        )
                else:
                    video_id = row["video_id"]
                    os.replace(tmp_path, final_path)
                    if subtitle_file:
                        # 字幕檔跟影片檔放在一起；重複上傳同一支影片時沿用既有影片，不更換字幕
                        sub_path = videos_dir / f"{file_hash}{subtitle_file[0]}"
                        sub_path.write_bytes(subtitle_file[1])
                        cur.execute("UPDATE videos SET subtitle_path = %s WHERE video_id = %s",
                                    (str(sub_path), video_id))
                    cur.execute("SELECT pg_notify(%s, %s)", (NOTIFY_CHANNEL, str(video_id)))  # commit 時才送出

                cur.execute(
                    """INSERT INTO course_videos (course_id, video_id, position)
                       SELECT %s, %s, COALESCE(MAX(position), 0) + 1 FROM course_videos WHERE course_id = %s
                       ON CONFLICT (course_id, video_id) DO NOTHING""",
                    (course_id, video_id, course_id),
                )
                already_in_course = cur.rowcount == 0
                if not already_in_course:
                    qa.clear_course_faqs(cur, [course_id])      # 課程多了影片，舊的快取答案可能不完整
                cur.execute(f"""SELECT {VIDEO_COLUMNS} FROM videos v
                                JOIN course_videos cv ON cv.video_id = v.video_id AND cv.course_id = %s
                                WHERE v.video_id = %s""", (course_id, video_id))
                return {"video": cur.fetchone(), "duplicate": duplicate, "already_in_course": already_in_course}
        finally:
            tmp_path.unlink(missing_ok=True)
    finally:
        file.file.close()


# ---------------------------------------------------------------- 列表

@router.get("/courses/{course_id}/videos")
def list_videos(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_view(cur, course_id, user)
        student = user["role"] == "student"
        only_ready = "AND v.status = 'completed'" if student else ""
        # 學生多帶自己的觀看紀錄（學習進度：哪些影片還沒看）
        view_cols = (", vv.first_opened_at AS viewed_at, vv.completed_at AS watched_at" if student
                     else ", NULL::timestamptz AS viewed_at, NULL::timestamptz AS watched_at")
        cur.execute(f"""SELECT {VIDEO_COLUMNS} {view_cols} FROM videos v
                        JOIN course_videos cv ON cv.video_id = v.video_id
                        LEFT JOIN video_views vv ON vv.video_id = v.video_id AND vv.student_id = %(u)s
                        WHERE cv.course_id = %(c)s {only_ready}
                        ORDER BY cv.position, v.video_id""", {"c": course_id, "u": user["user_id"]})
        return {"videos": cur.fetchall()}


# ---------------------------------------------------------------- 單支影片（管理）

def get_video_for_manage(cur, video_id: int, user: dict) -> dict:
    """管理員、上傳者，或掛載這支影片的課程的教師可以管理。"""
    cur.execute(
        """SELECT v.* FROM videos v
           WHERE v.video_id = %(v)s
             AND (%(admin)s OR v.uploaded_by = %(u)s OR EXISTS (
                  SELECT 1 FROM course_videos cv JOIN courses c ON c.course_id = cv.course_id
                  WHERE cv.video_id = v.video_id AND c.teacher_id = %(u)s))""",
        {"v": video_id, "u": user["user_id"], "admin": user["role"] == "admin"},
    )
    video = cur.fetchone()
    if video is None:
        raise _err(404, "video_not_found", "找不到這支影片")
    return video


@router.post("/videos/{video_id}/retry")
def retry_video(video_id: int, user: ManageUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_manage(cur, video_id, user)
        if video["status"] != "failed":
            raise _err(409, "not_failed", "只有處理失敗的影片可以重試")
        if video["source_type"] == "upload" and not Path(video["file_path"]).exists():
            raise _err(409, "source_missing", "原始影片檔已不存在，請重新上傳")
        cur.execute(
            """UPDATE videos SET status = 'queued', queued_at = now(), error_code = NULL, error_message = NULL,
                                 failed_at = NULL, updated_at = now()
               WHERE video_id = %s AND status = 'failed'""",
            (video_id,),
        )
        cur.execute("SELECT pg_notify(%s, %s)", (NOTIFY_CHANNEL, str(video_id)))
    return {"status": "queued"}


class VideoUpdate(BaseModel):
    speech_language: str | None = None
    transcript_mode: str | None = None      # auto＝有字幕先用字幕；speech＝一律語音辨識（v0.15）


@router.patch("/videos/{video_id}")
def update_video(video_id: int, body: VideoUpdate, user: ManageUser):
    """更改影片語言或逐字稿來源並重新產生逐字稿：刪除舊逐字稿，放回佇列（選錯語言、字幕品質不好時用）。"""
    if body.speech_language is not None and body.speech_language not in SPEECH_LANGUAGES:
        raise _err(400, "invalid_language", "影片語言只能是中文、英文或中英混合")
    if body.transcript_mode is not None and body.transcript_mode not in ("auto", "speech"):
        raise _err(400, "invalid_mode", "逐字稿來源只能是 auto 或 speech")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_manage(cur, video_id, user)
        lang = body.speech_language or video["speech_language"]
        mode = body.transcript_mode or video["transcript_mode"]
        if video["status"] in ("queued", "processing"):
            raise _err(409, "video_busy", "影片處理中，完成或失敗後才能更改語言")
        if video["source_type"] == "upload" and not Path(video["file_path"]).exists():
            raise _err(409, "source_missing", "原始影片檔已不存在，請重新上傳")
        # 先以條件式 UPDATE 改狀態（同時鎖住這筆），確定沒被 worker 搶走才刪舊逐字稿
        cur.execute(
            """UPDATE videos SET speech_language = %s, transcript_mode = %s, transcript_source = NULL,
                                 status = 'queued', queued_at = now(), error_code = NULL,
                                 error_message = NULL, failed_at = NULL, completed_at = NULL, updated_at = now(),
                                 slides_status = NULL, slides_error = NULL
               WHERE video_id = %s AND status IN ('completed', 'failed')""",
            (lang, mode, video_id),
        )
        if cur.rowcount == 0:
            raise _err(409, "video_busy", "影片處理中，完成或失敗後才能更改語言")
        cur.execute("DELETE FROM segments WHERE video_id = %s", (video_id,))
        qa.clear_faqs_for_video(cur, video_id)
        cur.execute("SELECT pg_notify(%s, %s)", (NOTIFY_CHANNEL, str(video_id)))
    return {"status": "queued", "speech_language": lang, "transcript_mode": mode}


# ---------------------------------------------------------------- 掛載、解除掛載、刪除（FR-11）

@router.get("/courses/{course_id}/mountable-videos")
def mountable_videos(course_id: int, user: ManageUser):
    """可以掛到這門課的既有影片：自己能管理、還沒在這門課裡的影片。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute(
            """SELECT v.video_id, v.title, v.status, v.duration_sec, v.created_at,
                      (SELECT string_agg(c.title, '、' ORDER BY c.course_id) FROM course_videos cv2
                         JOIN courses c ON c.course_id = cv2.course_id WHERE cv2.video_id = v.video_id) AS courses
               FROM videos v
               WHERE NOT EXISTS (SELECT 1 FROM course_videos cv WHERE cv.video_id = v.video_id AND cv.course_id = %(c)s)
                 AND (%(admin)s OR v.uploaded_by = %(u)s OR EXISTS (
                      SELECT 1 FROM course_videos cv JOIN courses c ON c.course_id = cv.course_id
                      WHERE cv.video_id = v.video_id AND c.teacher_id = %(u)s))
               ORDER BY v.created_at DESC LIMIT 200""",
            {"c": course_id, "u": user["user_id"], "admin": user["role"] == "admin"},
        )
        return {"videos": cur.fetchall()}


class MountIn(BaseModel):
    video_id: int


@router.post("/courses/{course_id}/videos/mount", status_code=status.HTTP_201_CREATED)
def mount_video(course_id: int, body: MountIn, user: ManageUser):
    """把既有影片掛到另一門自己能管理的課程（同一支影片多門課共用，不重新處理）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        get_video_for_manage(cur, body.video_id, user)
        cur.execute(
            """INSERT INTO course_videos (course_id, video_id, position)
               SELECT %s, %s, COALESCE(MAX(position), 0) + 1 FROM course_videos WHERE course_id = %s
               ON CONFLICT (course_id, video_id) DO NOTHING""",
            (course_id, body.video_id, course_id),
        )
        if cur.rowcount == 0:
            raise _err(409, "already_mounted", "這支影片已經在這門課程裡")
        qa.clear_course_faqs(cur, [course_id])          # 課程多了影片，舊的快取答案可能不完整（FR-16）
        cur.execute(f"""SELECT {VIDEO_COLUMNS} FROM videos v
                        JOIN course_videos cv ON cv.video_id = v.video_id AND cv.course_id = %s
                        WHERE v.video_id = %s""", (course_id, body.video_id))
        return {"video": cur.fetchone()}


@router.delete("/courses/{course_id}/videos/{video_id}")
def unmount_video(course_id: int, video_id: int, user: ManageUser):
    """解除掛載：只移除這門課與影片的關聯，不刪影片。影片至少要留在一門課（手冊：Course－Video 1..*）。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        # 鎖住影片列：兩門課同時解除最後兩個掛載時，第二個會等第一個提交後再計數
        cur.execute("SELECT video_id FROM videos WHERE video_id = %s FOR UPDATE", (video_id,))
        if cur.fetchone() is None:
            raise _err(404, "video_not_found", "找不到這支影片")
        cur.execute("SELECT course_id FROM course_videos WHERE video_id = %s", (video_id,))
        mounted = [r["course_id"] for r in cur.fetchall()]
        if course_id not in mounted:
            raise _err(404, "not_mounted", "這支影片不在這門課程裡")
        if len(mounted) == 1:
            raise _err(409, "last_course", "這是影片所在的最後一門課程，不能解除掛載；要移除請改用刪除影片")
        qa.clear_course_faqs(cur, [course_id])          # 先清快取，避免留下引用這支影片的答案
        cur.execute("DELETE FROM course_videos WHERE course_id = %s AND video_id = %s", (course_id, video_id))
    return {"ok": True}


@router.delete("/videos/{video_id}")
def delete_video(video_id: int, user: ManageUser):
    """刪除影片：清除相關課程快取 → 刪片段、掛載、觀看紀錄與通知（外鍵 CASCADE）→ 排入刪除 YouTube 影片。

    只有上傳者或管理員可以刪除（掛載這支影片的其他教師只能解除掛載）。
    提問紀錄的來源引用是快照（question_sources 不設外鍵），使用紀錄沒有連到影片，都不受影響。
    """
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM videos WHERE video_id = %s FOR UPDATE", (video_id,))
        video = cur.fetchone()
        if video is None or (user["role"] != "admin" and video["uploaded_by"] != user["user_id"]):
            # 能管理但不是上傳者（例如掛載這支影片的其他課程教師）：明確告知，不假裝找不到
            if video is not None:
                get_video_for_manage(cur, video_id, user)          # 完全沒有權限時這裡回 404
                raise _err(403, "not_owner", "只有上傳這支影片的教師或管理員可以刪除；你可以從課程解除掛載")
            raise _err(404, "video_not_found", "找不到這支影片")
        if video["status"] == "processing":
            raise _err(409, "video_busy", "影片處理中，完成或失敗後才能刪除")
        cur.execute("SELECT status FROM youtube_uploads WHERE video_id = %s FOR UPDATE", (video_id,))
        job = cur.fetchone()
        if job and job["status"] == "uploading":
            raise _err(409, "youtube_uploading", "影片正在上傳 YouTube，上傳結束後才能刪除")
        qa.clear_faqs_for_video(cur, video_id)          # 必須在刪除掛載之前（手冊：先清快取再刪）
        youtube_queued = youtube.queue_deletion(cur, video, user["user_id"])
        cur.execute("DELETE FROM videos WHERE video_id = %s", (video_id,))
    # 交易已提交才刪本機檔案；同一個檔案只會對應一支影片（file_hash 唯一）
    for path in (video["file_path"] if video["source_type"] == "upload" else None, video.get("subtitle_path")):
        if path:
            try:
                resolve_path(path).unlink(missing_ok=True)
            except OSError:
                pass
    return {"ok": True, "youtube_deletion_queued": youtube_queued}


@router.post("/videos/{video_id}/slides")
def reextract_slides(video_id: int, user: ManageUser):
    """（重新）擷取投影片文字：保留逐字稿，只重做投影片片段（v0.12；舊影片補做也用這個）。"""
    if not settings.slides_enabled:
        raise _err(409, "slides_disabled", "主機未啟用投影片文字擷取")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_manage(cur, video_id, user)
        if video["source_type"] == "upload" and not Path(video["file_path"]).exists():
            raise _err(409, "source_missing", "原始影片檔已不存在，請重新上傳")
        cur.execute(
            """UPDATE videos SET status = 'queued', queued_at = now(), slides_status = NULL, slides_error = NULL,
                                 updated_at = now()
               WHERE video_id = %s AND status = 'completed'""",
            (video_id,),
        )
        if cur.rowcount == 0:
            raise _err(409, "video_busy", "影片處理完成後才能擷取投影片文字")
        cur.execute("SELECT pg_notify(%s, %s)", (NOTIFY_CHANNEL, str(video_id)))
    return {"status": "queued"}


@router.get("/videos/{video_id}/segments")
def list_segments(video_id: int, user: ManageUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_video_for_manage(cur, video_id, user)
        cur.execute(
            """SELECT seq, start_sec, end_sec, text, language, source, embedding IS NOT NULL AS embedded
               FROM segments WHERE video_id = %s ORDER BY start_sec, source DESC, seq""",
            (video_id,),
        )
        return {"segments": cur.fetchall()}



# ---------------------------------------------------------------- 播放（問答引用跳到時間點）

MEDIA_TYPES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
               ".mkv": "video/x-matroska", ".avi": "video/x-msvideo"}


def get_video_for_view(cur, video_id: int, user: dict) -> dict:
    """學生：影片掛在自己有效修課、已發布的課程，且已處理完成；教師與管理員同管理權限。"""
    if user["role"] in ("teacher", "admin"):
        return get_video_for_manage(cur, video_id, user)
    cur.execute(
        """SELECT v.* FROM videos v
           WHERE v.video_id = %s AND v.status = 'completed' AND EXISTS (
                 SELECT 1 FROM course_videos cv
                 JOIN courses c     ON c.course_id = cv.course_id AND c.status = 'published'
                 JOIN enrollments e ON e.course_id = cv.course_id AND e.status = 'active' AND e.student_id = %s
                 WHERE cv.video_id = v.video_id)""",
        (video_id, user["user_id"]),
    )
    video = cur.fetchone()
    if video is None:
        raise _err(404, "video_not_found", "找不到這支影片")
    return video


@router.get("/videos/{video_id}/info")
def video_info(video_id: int, user: CurrentUser):
    """影片頁的標題與所屬課程：學生只列自己有效修課、已發布的課；教師只列自己的課；管理員全部。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_view(cur, video_id, user)
        if user["role"] == "student":
            cur.execute(
                """SELECT c.course_id, c.title FROM course_videos cv
                   JOIN courses c     ON c.course_id = cv.course_id AND c.status = 'published'
                   JOIN enrollments e ON e.course_id = cv.course_id AND e.status = 'active' AND e.student_id = %s
                   WHERE cv.video_id = %s ORDER BY c.course_id""",
                (user["user_id"], video_id),
            )
        elif user["role"] == "teacher":
            cur.execute(
                """SELECT c.course_id, c.title FROM course_videos cv
                   JOIN courses c ON c.course_id = cv.course_id AND c.teacher_id = %s
                   WHERE cv.video_id = %s ORDER BY c.course_id""",
                (user["user_id"], video_id),
            )
        else:
            cur.execute(
                """SELECT c.course_id, c.title FROM course_videos cv
                   JOIN courses c ON c.course_id = cv.course_id
                   WHERE cv.video_id = %s ORDER BY c.course_id""",
                (video_id,),
            )
        courses = cur.fetchall()
    return {"video_id": video_id, "title": video["title"], "courses": courses}


@router.get("/videos/{video_id}/play")
def play_url(video_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        video = get_video_for_view(cur, video_id, user)
        cur.execute("SELECT privacy_status FROM youtube_uploads WHERE video_id = %s", (video_id,))
        upload = cur.fetchone()
    # 已上傳 YouTube（且不是私人影片，私人影片無法嵌入）就用 YouTube 播放，由 YouTube 承擔串流頻寬
    if video["youtube_video_id"] and (upload is None or upload["privacy_status"] != "private"):
        return {"type": "youtube", "youtube_id": video["youtube_video_id"]}
    if video["source_type"] != "upload":
        raise _err(409, "not_playable", "這支影片無法在網站上播放")
    return {"type": "file", "url": f"/api/media/videos/{video_id}?t={create_media_token(user['user_id'], video_id)}"}


class ViewIn(BaseModel):
    completed: bool = False
    course_id: int | None = None       # 從哪門課開啟（使用紀錄用，可省略）


@router.post("/videos/{video_id}/views")
def record_view(video_id: int, body: ViewIn, user: CurrentUser):
    """學生開啟影片時記一筆觀看；看到 80% 或播完時標記完成（手冊 FR-12）。教師與管理員不記錄。"""
    if user["role"] != "student":
        return {"recorded": False}
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_video_for_view(cur, video_id, user)
        cur.execute(
            """SELECT cv.course_id FROM course_videos cv
               JOIN courses c ON c.course_id = cv.course_id AND c.status = 'published'
               JOIN enrollments e ON e.course_id = cv.course_id AND e.status = 'active' AND e.student_id = %s
               WHERE cv.video_id = %s ORDER BY (cv.course_id = %s) DESC, cv.course_id LIMIT 1""",
            (user["user_id"], video_id, body.course_id or 0),
        )
        course_id = cur.fetchone()["course_id"]
        cur.execute(
            """INSERT INTO video_views (student_id, video_id) VALUES (%s, %s)
               ON CONFLICT (student_id, video_id) DO NOTHING RETURNING first_opened_at""",
            (user["user_id"], video_id),
        )
        if cur.fetchone() is not None:
            cur.execute("INSERT INTO usage_logs (user_id, course_id, event, metadata) VALUES (%s, %s, 'video_open', %s)",
                        (user["user_id"], course_id, Jsonb({"video_id": video_id})))
        else:   # 重看：只更新最後打開時間（第一次打開時間留給看完影片的防刷判斷）
            cur.execute("UPDATE video_views SET last_opened_at = now() WHERE student_id = %s AND video_id = %s",
                        (user["user_id"], video_id))
        completed_now = False
        if body.completed:
            cur.execute("""UPDATE video_views SET completed_at = now()
                           WHERE student_id = %s AND video_id = %s AND completed_at IS NULL""",
                        (user["user_id"], video_id))
            completed_now = cur.rowcount > 0
            if completed_now:
                cur.execute("""INSERT INTO usage_logs (user_id, course_id, event, metadata)
                               VALUES (%s, %s, 'video_complete', %s)""",
                            (user["user_id"], course_id, Jsonb({"video_id": video_id})))
        cur.execute("SELECT first_opened_at, completed_at FROM video_views WHERE student_id = %s AND video_id = %s",
                    (user["user_id"], video_id))
        view = cur.fetchone()
        reward = None
        if completed_now:
            reward = _view_reward(cur, user["user_id"], video_id, course_id, view)
        return {"recorded": True, "completed_now": completed_now, **view, "reward": reward}


def _view_reward(cur, user_id: int, video_id: int, course_id: int, view: dict):
    """看完影片的學分幣：開啟到完成的時間至少要達影片長度 × min_watch_ratio（未拍板（candidate）：0.5）。
    時間不足照常標記完成，只是不發獎；影片長度未知時直接發。"""
    rule = coins.effective_rule(cur, "video_complete", course_id)
    duration = cur.execute("SELECT duration_sec FROM videos WHERE video_id = %s", (video_id,)).fetchone()["duration_sec"]
    ratio = float(rule["params"].get("min_watch_ratio", 0) or 0)
    if duration and ratio > 0:
        watched = (view["completed_at"] - view["first_opened_at"]).total_seconds()
        if watched < float(duration) * ratio:
            return None
    return coins.award(cur, user_id, "video_complete", f"video:{video_id}", course_id)


@router.get("/media/videos/{video_id}")
def stream_video(video_id: int, t: Annotated[str, Query()]):
    """支援 Range 請求（瀏覽器拖動進度條、從指定時間開始播放）。"""
    if not decode_media_token(t, video_id):
        raise _err(403, "media_token_invalid", "播放連結無效或已過期，請重新開啟")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT file_path FROM videos WHERE video_id = %s AND source_type = 'upload'", (video_id,))
        row = cur.fetchone()
    path = Path(row["file_path"]) if row else None
    if path is None or not path.exists():
        raise _err(404, "video_not_found", "找不到影片檔")
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))
