-- v0.6 → v0.7：YouTube 自動上傳（手冊 FR-08、圖 6-1-6 步驟 7、圖 7-4-9）
--   youtube_uploads 狀態：pending（等待上傳）→ uploading → uploaded（終態）／failed
--     retryable：失敗時影片內容是否「確定還沒送出」。送出途中或之後失敗，YouTube 上可能已經有這支影片，
--                必須先到 YouTube Studio 確認，不能自動重試（避免重複上傳）
--     privacy_status：YouTube 實際回報的隱私狀態（預期 unlisted；若被設成 private 就無法嵌入播放）
--   youtube_credentials：系統代為上傳用的授權（只有一列）。由管理員在網站上同意一次 Google 授權取得
DO $$ BEGIN
    ALTER TABLE youtube_uploads DROP CONSTRAINT IF EXISTS youtube_uploads_status_check;
    ALTER TABLE youtube_uploads ADD CONSTRAINT youtube_uploads_status_check
        CHECK (status IN ('pending', 'uploading', 'uploaded', 'failed'));
END $$;
ALTER TABLE youtube_uploads ADD COLUMN IF NOT EXISTS retryable      BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE youtube_uploads ADD COLUMN IF NOT EXISTS error_code     VARCHAR(50);
ALTER TABLE youtube_uploads ADD COLUMN IF NOT EXISTS privacy_status VARCHAR(20);
ALTER TABLE youtube_uploads ADD COLUMN IF NOT EXISTS created_at     TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_youtube_uploads_pending ON youtube_uploads(created_at) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS youtube_credentials (
    credential_id  SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (credential_id = 1),   -- 全系統只有一份
    channel_id     VARCHAR(64),
    channel_title  VARCHAR(200),
    refresh_token  TEXT         NOT NULL,                  -- 只存在伺服器資料庫，不回傳給前端
    connected_by   BIGINT       REFERENCES users(user_id) ON DELETE SET NULL,
    connected_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);
