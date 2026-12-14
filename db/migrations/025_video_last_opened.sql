-- 025：記錄學生最後一次打開影片的時間（校園地圖對話用）
-- video_views 每人每支影片只有一列，first_opened_at 只記第一次打開；重看同一支影片時沒有紀錄，
-- 阿棠「看完影片的檢查題」因此對以前看過、最近重看的影片不會出現。last_opened_at 每次打開都更新。
-- 看完影片的學分幣仍用 first_opened_at 判斷觀看時間，不受影響。
BEGIN;
-- 先加可為空的欄位，舊紀錄才不會一律被當成「剛看過」。
ALTER TABLE video_views ADD COLUMN IF NOT EXISTS last_opened_at TIMESTAMPTZ;
-- 只回填空值：重跑 migration 時保留之後產生的重看時間。
UPDATE video_views
SET last_opened_at = GREATEST(first_opened_at, COALESCE(completed_at, first_opened_at))
WHERE last_opened_at IS NULL;
ALTER TABLE video_views ALTER COLUMN last_opened_at SET DEFAULT now();
ALTER TABLE video_views ALTER COLUMN last_opened_at SET NOT NULL;
COMMIT;
