"""站內通知的建立（手冊 FR-18）。

通知依收件人各自一筆，已讀以 read_at 記錄；同一事件用 dedupe_key 防止重複建立。
目前兩種通知：
  video_completed：影片處理完成，通知上傳的教師
  announcement：管理員對所有啟用中的學生發送系統公告
"""


def video_completed(cur, video_id: int) -> bool:
    """影片處理完成時呼叫（與狀態更新同一個交易）。重新處理完成會再通知一次（dedupe_key 帶完成時間）。"""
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
    return cur.rowcount > 0


def announce(cur, admin_id: int, title: str, content: str) -> int:
    """系統公告：為每位啟用中的學生各建立一則通知，回傳收件人數。"""
    cur.execute(
        """INSERT INTO notifications (recipient_id, type, title, content, created_by)
           SELECT user_id, 'announcement', %s, %s, %s FROM users
           WHERE role = 'student' AND is_active""",
        (title, content, admin_id),
    )
    return cur.rowcount
