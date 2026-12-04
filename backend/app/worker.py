"""影片處理 worker：獨立於 API 的常駐程序（systemd 服務 focusflow-worker）。

    python -m app.worker

取件：用 SELECT ... FOR UPDATE SKIP LOCKED 認領一支 queued 影片並改成 processing，
      多開幾個 worker 也不會搶到同一支。
等待：LISTEN video_queued；API 上傳或重試時 NOTIFY，worker 立刻醒來；另每 30 秒自行檢查一次。
階段：逐字稿先寫進 segments（embedding 為 NULL），再向量化。
      向量化失敗（例如還沒設定 Gemini 金鑰）時逐字稿會保留，重試時直接跳過最慢的語音辨識。
YouTube：處理完成後排入上傳（YOUTUBE_UPLOAD_ENABLED=true 時），由另一個執行緒上傳，
      不會卡住下一支影片的語音辨識；上傳結果不影響影片的處理狀態（手冊圖 6-1-6 步驟 7）。
"""
import logging
import signal
import tempfile
import threading
from pathlib import Path

import httpx
import psycopg
from psycopg.rows import dict_row

from .config import settings
from .pipeline import PipelineError
from .pipeline.chunking import chunk_sentences
from .pipeline.embedding import EMBEDDING_RULE, document_text, embed_texts, to_pgvector
from . import notify, youtube
from .qa import clear_faqs_for_video

log = logging.getLogger("focusflow.worker")
NOTIFY_CHANNEL = "video_queued"
WORKER_APP_NAME = "focusflow-worker"
_stop = False


def claim(conn) -> dict | None:
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """UPDATE videos SET status = 'processing', attempt_count = attempt_count + 1,
                                 started_at = now(), updated_at = now()
               WHERE video_id = (SELECT video_id FROM videos WHERE status = 'queued'
                                 ORDER BY queued_at FOR UPDATE SKIP LOCKED LIMIT 1)
               RETURNING video_id, title, source_type, file_path, duration_sec, speech_language, attempt_count"""
        )
        return cur.fetchone()


def fail(conn, video_id: int, code: str, message: str) -> None:
    with conn.transaction():
        failed = conn.execute(
            """UPDATE videos SET status = 'failed', failed_at = now(), error_code = %s, error_message = %s,
                                 updated_at = now()
               WHERE video_id = %s AND status = 'processing'""",
            (code, message[:1000], video_id),
        ).rowcount > 0
    try:
        if failed and notify.video_failed_email(conn, video_id):     # 狀態提交後才寄信
            log.info("video %s: failure email sent", video_id)
    except Exception:
        log.exception("video %s: failure email error", video_id)


def transcribe_to_segments(conn, video: dict) -> int:
    from .pipeline import stt   # faster-whisper 只在需要時載入

    if video["source_type"] != "upload":
        raise PipelineError("source_unsupported", "目前只支援本機上傳的影片")
    src = Path(video["file_path"])
    if not src.exists():
        raise PipelineError("source_missing", "原始影片檔已不存在，請重新上傳")

    with tempfile.TemporaryDirectory(prefix="ff-") as tmp:
        wav = Path(tmp) / "audio.wav"
        log.info("video %s: extracting audio", video["video_id"])
        stt.extract_audio(src, wav, float(video["duration_sec"] or 0))
        log.info("video %s: transcribing (%s)", video["video_id"], video["speech_language"])
        sentences = stt.transcribe(wav, video["speech_language"])

    chunks = chunk_sentences(sentences, settings.chunk_max_chars, settings.chunk_max_sentences,
                             settings.chunk_max_seconds)
    if not chunks:
        raise PipelineError("no_speech", "影片中沒有辨識到語音")

    with conn.transaction():
        conn.execute("DELETE FROM segments WHERE video_id = %s", (video["video_id"],))
        with conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO segments (video_id, seq, start_sec, end_sec, text, language)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                [(video["video_id"], i, c.start, c.end, c.text, c.language) for i, c in enumerate(chunks)],
            )
    log.info("video %s: %d segments saved", video["video_id"], len(chunks))
    return len(chunks)


def embed_segments(conn, video: dict) -> int:
    with conn.transaction():
        # 規則不同的舊向量不能和新問題比較，清掉重算
        conn.execute(
            """UPDATE segments SET embedding = NULL, embedding_model = NULL
               WHERE video_id = %s AND embedding IS NOT NULL AND embedding_model IS DISTINCT FROM %s""",
            (video["video_id"], EMBEDDING_RULE),
        )
    rows = conn.execute(
        "SELECT segment_id, text FROM segments WHERE video_id = %s AND embedding IS NULL ORDER BY seq",
        (video["video_id"],),
    ).fetchall()
    if not rows:
        return 0
    log.info("video %s: embedding %d segments", video["video_id"], len(rows))
    vectors = embed_texts([document_text(video["title"], text) for _, text in rows])
    with conn.transaction(), conn.cursor() as cur:
        cur.executemany(
            "UPDATE segments SET embedding = %s::vector, embedding_model = %s WHERE segment_id = %s",
            [(to_pgvector(v), EMBEDDING_RULE, seg_id) for (seg_id, _), v in zip(rows, vectors)],
        )
    return len(rows)


def process(conn, video: dict) -> None:
    vid = video["video_id"]
    log.info("video %s: start (attempt %s)", vid, video["attempt_count"])
    try:
        has_segments = conn.execute("SELECT EXISTS (SELECT 1 FROM segments WHERE video_id = %s)",
                                    (vid,)).fetchone()[0]
        if has_segments:
            log.info("video %s: transcript exists, skipping speech recognition", vid)
        else:
            transcribe_to_segments(conn, video)
        embed_segments(conn, video)
        with conn.transaction(), conn.cursor() as cur:
            cur.execute(
                """UPDATE videos SET status = 'completed', completed_at = now(), updated_at = now()
                   WHERE video_id = %s AND status = 'processing'""",
                (vid,),
            )
            completed = cur.rowcount > 0
            clear_faqs_for_video(cur, vid)       # 內容變了，相關課程的快取答案作廢（FR-16）
            notify.video_completed(cur, vid)     # 通知上傳的教師與修課學生（FR-10、FR-18）
            if youtube.enqueue(cur, vid):
                log.info("video %s: queued for youtube upload", vid)
        log.info("video %s: completed", vid)
        if completed and notify.video_completed_email(conn, vid):     # 交易提交後才寄信
            log.info("video %s: completion email sent", vid)
    except PipelineError as e:
        log.warning("video %s: failed %s - %s", vid, e.code, e.message)
        fail(conn, vid, e.code, e.message)
    except Exception:
        log.exception("video %s: unexpected error", vid)
        fail(conn, vid, "internal_error", "處理時發生未預期的錯誤")


def youtube_loop() -> None:
    """YouTube 執行緒：一次上傳一支、再處理待刪除的影片；LISTEN youtube_upload，另每 30 秒檢查一次。"""
    try:
        with psycopg.connect(settings.database_url, autocommit=True) as conn,              psycopg.connect(settings.database_url, autocommit=True) as listener,              httpx.Client(timeout=60) as client:
            n = youtube.recover(conn)
            if n:
                log.warning("youtube: %d interrupted upload(s) need manual check", n)
            youtube.recover_deletions(conn)
            listener.execute(f"LISTEN {youtube.NOTIFY_CHANNEL}")
            while not _stop:
                while not _stop and (job := youtube.claim(conn)):
                    youtube.run_one(conn, job, client)
                while not _stop and (job := youtube.claim_deletion(conn)):      # 刪除影片（FR-11）
                    youtube.run_deletion(conn, job, client)
                for _ in listener.notifies(timeout=30, stop_after=1):
                    pass
    except Exception:
        log.exception("youtube upload thread stopped")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    def stop(*_):
        global _stop
        _stop = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    # application_name 讓管理後台從 pg_stat_activity 判斷 worker 是否在線
    with psycopg.connect(settings.database_url, autocommit=True, application_name=WORKER_APP_NAME) as conn, \
         psycopg.connect(settings.database_url, autocommit=True, application_name=WORKER_APP_NAME) as listener:
        # 上次被中斷（重開機、當機）而停在 processing 的影片，放回佇列（目前只跑一個 worker）
        n = conn.execute("UPDATE videos SET status = 'queued', updated_at = now() WHERE status = 'processing'").rowcount
        if n:
            log.info("requeued %d interrupted video(s)", n)
        listener.execute(f"LISTEN {NOTIFY_CHANNEL}")
        log.info("worker ready (model=%s, embedding=%s)", settings.whisper_model, EMBEDDING_RULE)
        if settings.youtube_upload_enabled:
            threading.Thread(target=youtube_loop, name="youtube", daemon=True).start()
            log.info("youtube upload enabled (privacy=%s)", settings.youtube_privacy_status)

        while not _stop:
            while not _stop and (video := claim(conn)):
                process(conn, video)
            for _ in listener.notifies(timeout=30, stop_after=1):
                pass


if __name__ == "__main__":
    main()
