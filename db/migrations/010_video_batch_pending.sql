-- v0.10：多影片批次上傳（手冊 FR-09）
--
-- 手冊是一個請求送出 1～10 個檔案；本實作受 nginx 單一請求 520 MB 限制，改為「先建立批次、再逐檔上傳」：
-- 建立批次時先為每個檔案建立一列 pending，該檔上傳後改成 uploaded／duplicate／failed。
-- 瀏覽器中途關閉時沒上傳的項目會停在 pending；查詢時超過 2 小時仍 pending 的視為「上傳未完成」（由查詢推算，不另存）。

ALTER TABLE video_batch_items DROP CONSTRAINT video_batch_items_upload_status_check;
ALTER TABLE video_batch_items ADD CONSTRAINT video_batch_items_upload_status_check
    CHECK (upload_status IN ('pending', 'uploaded', 'duplicate', 'failed'));
ALTER TABLE video_batch_items ALTER COLUMN upload_status SET DEFAULT 'pending';
ALTER TABLE video_batch_items ADD COLUMN uploaded_at TIMESTAMPTZ;      -- 該檔上傳結果寫入的時間

-- 同一批共用的影片語言（中文／英文／中英混合）
ALTER TABLE video_batches ADD COLUMN speech_language VARCHAR(10) NOT NULL DEFAULT 'zh'
    CHECK (speech_language IN ('zh', 'en', 'mixed'));

CREATE INDEX idx_video_batches_course ON video_batches(course_id, created_at DESC);
