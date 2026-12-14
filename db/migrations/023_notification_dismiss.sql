-- 023：使用者可以刪除自己的通知（標記刪除）
-- 不實體刪除資料列：notifications 有 (recipient_id, dedupe_key) 唯一索引防止同一事件重複通知，
-- 實體刪除會讓防重複的紀錄消失、同一事件可能再通知一次。dismissed_at 有值＝使用者已刪除，
-- 通知清單與未讀數都略過這些資料。
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_notifications_visible
    ON notifications (recipient_id, notification_id DESC) WHERE dismissed_at IS NULL;
