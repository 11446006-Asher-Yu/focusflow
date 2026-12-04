-- v0.9：影片刪除時一併刪除系統上傳到 YouTube 的影片（手冊 FR-11）
--
-- 刪除影片的交易內先寫一筆 youtube_deletions，再刪 videos；交易提交後由 worker 的 YouTube 執行緒呼叫 API。
-- 資料庫刪除與遠端刪除分開：YouTube 暫時失敗不會讓影片刪不掉，也不會因為交易回滾而留下已刪的遠端影片。
-- 影片列已經不存在，所以這張表不設 videos 的外鍵，標題存快照。

CREATE TABLE youtube_deletions (
    youtube_video_id  VARCHAR(20)  PRIMARY KEY,
    video_title       VARCHAR(200) NOT NULL,                  -- 快照
    requested_by      BIGINT       REFERENCES users(user_id) ON DELETE SET NULL,
    status            VARCHAR(10)  NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'deleting', 'deleted', 'failed')),
    attempt_count     INT          NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    error_code        VARCHAR(50),
    last_error        TEXT,
    requested_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_attempt_at   TIMESTAMPTZ,
    deleted_at        TIMESTAMPTZ,
    CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);
CREATE INDEX idx_youtube_deletions_pending ON youtube_deletions(requested_at) WHERE status = 'pending';

-- 記錄授權時 Google 實際給的權限，管理後台據此提示「需要重新連線才能刪除 YouTube 影片」
ALTER TABLE youtube_credentials ADD COLUMN scopes TEXT;
