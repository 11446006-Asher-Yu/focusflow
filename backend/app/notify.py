"""站內通知的建立（手冊 FR-18）。

通知依收件人各自一筆，已讀以 read_at 記錄；同一事件用 dedupe_key 防止重複建立。
目前兩種通知：
  video_completed：影片處理完成，通知上傳的教師，以及修課學生（手冊 FR-10）
  announcement：管理員對所有啟用中的學生發送系統公告
另外，影片處理完成或失敗時可寄 Email 給 VIDEO_DONE_EMAILS 設定的地址（video_completed_email、video_failed_email）。
"""
import logging

from . import mailer
from .config import settings

log = logging.getLogger("focusflow.notify")


def video_completed(cur, video_id: int) -> bool:
    """影片處理完成時呼叫（與狀態更新同一個交易）。有建立任何通知時回傳 True。

    教師：每次處理完成都通知（重新辨識也會，dedupe_key 帶完成時間）。
    學生（手冊 FR-10）：影片所在、已發布課程的有效修課學生；同一支影片每位學生只通知一次
      （dedupe_key 不帶時間，重新辨識不再打擾；同時修兩門有這支影片的課也只收到一則）。
    草稿課程的學生看不到影片，不通知；之後才發布或才掛載到課程時也不補發（未拍板 candidate）。
    """
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, course_id, video_id, dedupe_key)
           SELECT v.uploaded_by, 'video_completed',
                  left('影片處理完成：' || v.title, 120),
                  '「' || v.title || '」已完成語音辨識與切段，學生現在可以針對這支影片提問。',
                  (SELECT cv.course_id FROM course_videos cv WHERE cv.video_id = v.video_id
                    ORDER BY cv.course_id LIMIT 1),
                  v.video_id,
                  'video_completed:' || v.video_id || ':' || (EXTRACT(EPOCH FROM v.completed_at) * 1000)::bigint
           FROM videos v
           JOIN users u ON u.user_id = v.uploaded_by AND u.is_active
           WHERE v.video_id = %s AND v.status = 'completed'
           ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING""",
        (video_id,),
    )
    created = cur.rowcount
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, course_id, video_id, dedupe_key)
           SELECT DISTINCT ON (e.student_id)
                  e.student_id, 'video_completed',
                  left('新影片：' || v.title, 120),
                  left('「' || c.title || '」新增了影片「' || v.title || '」，現在可以觀看，也可以針對影片內容提問。', 2000),
                  c.course_id, v.video_id,
                  'video_available:' || v.video_id
           FROM videos v
           JOIN course_videos cv ON cv.video_id = v.video_id
           JOIN courses c        ON c.course_id = cv.course_id AND c.status = 'published'
           JOIN enrollments e    ON e.course_id = c.course_id AND e.status = 'active'
           JOIN users u          ON u.user_id = e.student_id AND u.is_active AND u.role = 'student'
           WHERE v.video_id = %s AND v.status = 'completed'
           ORDER BY e.student_id, c.course_id
           ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING""",
        (video_id,),
    )
    return created + cur.rowcount > 0


def video_done_recipients() -> list[str]:
    return [a.strip() for a in settings.video_done_emails.split(",") if a.strip()]


def _video_mail_info(conn, video_id: int, status: str) -> dict | None:
    row = conn.execute(
        """SELECT v.title, v.duration_sec, v.error_code, v.error_message, v.attempt_count,
                  to_char(COALESCE(v.completed_at, v.failed_at) AT TIME ZONE 'Asia/Taipei', 'YYYY-MM-DD HH24:MI')
                    AS at,
                  u.name AS uploader,
                  (SELECT count(*) FROM segments s WHERE s.video_id = v.video_id) AS segments,
                  c.course_id, c.title AS course_title
           FROM videos v
           JOIN users u ON u.user_id = v.uploaded_by
           LEFT JOIN LATERAL (SELECT cv.course_id FROM course_videos cv WHERE cv.video_id = v.video_id
                              ORDER BY cv.course_id LIMIT 1) first ON true
           LEFT JOIN courses c ON c.course_id = first.course_id
           WHERE v.video_id = %s AND v.status = %s""",
        (video_id, status),
    ).fetchone()
    if row is None:
        return None
    keys = ("title", "duration", "error_code", "error_message", "attempts", "at", "uploader", "segments",
            "course_id", "course_title")
    info = dict(zip(keys, row))
    if info["duration"] is not None:
        secs = int(info["duration"])
        info["length"] = f"{secs // 60}:{secs % 60:02d}"
    else:
        info["length"] = "—"
    base = settings.public_base_url.rstrip("/")
    info["link"] = f"{base}/teacher/courses/{info['course_id']}" if info["course_id"] else base
    return info


def _send_all(video_id: int, subject: str, body: str, kind: str) -> int:
    sent = 0
    for to in video_done_recipients():
        try:
            mailer.send(to, subject, body)
            sent += 1
        except mailer.MailError as e:
            log.warning("video %s: %s email failed (%s)", video_id, kind, e)
    return sent


def video_completed_email(conn, video_id: int) -> int:
    """影片處理完成後（交易已提交）寄 Email 給 VIDEO_DONE_EMAILS，回傳成功寄出的封數。

    寄信失敗只記錄、不影響影片狀態；沒設定收件人或 SMTP 時直接略過。
    """
    if not video_done_recipients() or not mailer.configured():
        return 0
    info = _video_mail_info(conn, video_id, "completed")
    if info is None:
        return 0
    subject = f"[FocusFlow] 影片處理完成：{info['title']}"[:150]
    body = (
        f"影片「{info['title']}」已完成語音辨識與切段，學生現在可以針對這支影片提問。\n\n"
        f"課程：{info['course_title'] or '（尚未加入課程）'}\n"
        f"上傳者：{info['uploader']}\n"
        f"影片長度：{info['length']}\n"
        f"片段數：{info['segments']}\n"
        f"完成時間：{info['at']}（台灣時間）\n\n"
        f"查看課程：{info['link']}\n\n"
        "這封信由 FocusFlow 系統自動寄出，請勿直接回覆。\n"
    )
    return _send_all(video_id, subject, body, "completion")


def video_failed_email(conn, video_id: int) -> int:
    """影片處理失敗後（狀態已提交）寄 Email 給 VIDEO_DONE_EMAILS，回傳成功寄出的封數。規則同完成信。"""
    if not video_done_recipients() or not mailer.configured():
        return 0
    info = _video_mail_info(conn, video_id, "failed")
    if info is None:
        return 0
    subject = f"[FocusFlow] 影片處理失敗：{info['title']}"[:150]
    body = (
        f"影片「{info['title']}」處理失敗，學生暫時無法針對這支影片提問。\n\n"
        f"課程：{info['course_title'] or '（尚未加入課程）'}\n"
        f"上傳者：{info['uploader']}\n"
        f"影片長度：{info['length']}\n"
        f"失敗原因：{info['error_message'] or '未知'}（{info['error_code'] or '—'}）\n"
        f"已嘗試次數：{info['attempts']}\n"
        f"失敗時間：{info['at']}（台灣時間）\n\n"
        f"請到課程頁查看；排除原因後可按「重試」重新處理：{info['link']}\n\n"
        "這封信由 FocusFlow 系統自動寄出，請勿直接回覆。\n"
    )
    return _send_all(video_id, subject, body, "failure")


def announce(cur, admin_id: int, title: str, content: str) -> int:
    """系統公告：為每位啟用中的學生各建立一則通知，回傳收件人數。"""
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, created_by)
           SELECT user_id, 'announcement', %s, %s, %s FROM users
           WHERE role = 'student' AND is_active""",
        (title, content, admin_id),
    )
    return cur.rowcount


def teach_assignment(cur, assignment_id: int, remind: bool = False) -> int:
    """老師出「教 AI 學弟」題目時通知（v0.16）：已發布課程的有效修課學生。回傳建立的通知數。

    remind=True：老師按「提醒還沒做的學生」，只通知還沒完成這題的學生（每次提醒都會發）。
    草稿課程不通知（學生看不到課程）；只發網站通知，不推 LINE（使用者 2026-12-12 決定）。
    """
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, course_id, created_by, dedupe_key)
           SELECT e.student_id, 'teach_assignment',
                  left(CASE WHEN %(remind)s THEN '提醒：' ELSE '老師出題：' END || a.topic, 120),
                  left('「' || c.title || '」' ||
                       CASE WHEN %(remind)s THEN '的「教 AI 學弟」題目你還沒完成：' ELSE '老師出了一題「教 AI 學弟」：' END ||
                       a.topic ||
                       COALESCE('（' || to_char(a.due_at AT TIME ZONE 'Asia/Taipei', 'FMMM/FMDD') || ' 截止）', '') ||
                       '。用自己的話講給 AI 學弟聽，完成後老師看得到你的分數與回饋。' ||
                       CASE WHEN a.instructions <> '' THEN '老師說明：' || a.instructions ELSE '' END, 2000),
                  c.course_id, a.created_by,
                  CASE WHEN %(remind)s
                       THEN 'teach_remind:' || a.assignment_id || ':' || (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
                       ELSE 'teach_assignment:' || a.assignment_id END
           FROM teach_assignments a
           JOIN courses c     ON c.course_id = a.course_id AND c.status = 'published'
           JOIN enrollments e ON e.course_id = c.course_id AND e.status = 'active'
           JOIN users u       ON u.user_id = e.student_id AND u.is_active AND u.role = 'student'
           WHERE a.assignment_id = %(aid)s AND a.closed_at IS NULL
             AND (NOT %(remind)s OR NOT EXISTS (
                  SELECT 1 FROM teach_sessions s WHERE s.assignment_id = a.assignment_id
                    AND s.user_id = e.student_id AND s.status = 'finished'))
           ON CONFLICT (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING""",
        {"aid": assignment_id, "remind": remind},
    )
    return cur.rowcount
