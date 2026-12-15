-- 026：商店上架新商品時通知學生（通知類型 shop）
-- 全站商品通知所有啟用中的學生；課程商品通知該課（已發布）的有效修課學生；同一件商品只通知一次。
BEGIN;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('video_completed', 'announcement', 'teach_assignment', 'coins', 'peer', 'exhibit', 'shop'));
COMMIT;
