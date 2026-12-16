-- 028：課程公告與全站公告改成「公告欄」（12/16）
-- announcements：course_id 有值＝這門課的公告（授課老師或管理員發布）；NULL＝全站公告（管理員發布）。
-- 公告只顯示在校園公告欄，不再替每位學生建立站內通知（通知頁只放跟自己有關的事）。
-- 既有的系統公告通知搬一份過來當全站公告（同一次發送合併成一筆）；原本的通知列保留，不刪除。
BEGIN;
CREATE TABLE IF NOT EXISTS announcements (
    announcement_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id        BIGINT        REFERENCES courses(course_id) ON DELETE CASCADE,
    author_id        BIGINT        REFERENCES users(user_id)     ON DELETE SET NULL,
    title            VARCHAR(120)  NOT NULL,
    content          VARCHAR(2000) NOT NULL,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_announcements_course ON announcements (course_id, created_at DESC);

INSERT INTO announcements (course_id, author_id, title, content, created_at)
SELECT NULL, n.created_by, n.title, n.content, min(n.created_at)
FROM notifications n
WHERE n.type = 'announcement'
  AND NOT EXISTS (SELECT 1 FROM announcements a WHERE a.course_id IS NULL AND a.title = n.title AND a.content = n.content)
GROUP BY n.created_by, n.title, n.content, date_trunc('second', n.created_at);
COMMIT;
