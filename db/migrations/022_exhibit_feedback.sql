-- 022：本週展覽的按讚與留言
-- 按讚：一人對一件作品只能按一次（主鍵），作品或帳號刪除時一起刪除。
-- 留言：200 字內；作者與作品擁有者可刪除，管理員可隱藏（hidden_at 有值＝隱藏，保留紀錄）。

CREATE TABLE IF NOT EXISTS artwork_likes (
    artwork_id  BIGINT      NOT NULL REFERENCES studio_artwork(artwork_id) ON DELETE CASCADE,
    user_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (artwork_id, user_id)
);

CREATE TABLE IF NOT EXISTS artwork_comments (
    comment_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    artwork_id  BIGINT       NOT NULL REFERENCES studio_artwork(artwork_id) ON DELETE CASCADE,
    author_id   BIGINT       NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    body        VARCHAR(200) NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 200),
    hidden_at   TIMESTAMPTZ,                                          -- 管理員隱藏
    hidden_by   BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS artwork_comments_artwork_idx ON artwork_comments (artwork_id, created_at);
CREATE INDEX IF NOT EXISTS artwork_comments_recent_idx  ON artwork_comments (created_at DESC);

-- 作品有新留言時通知作者
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('video_completed', 'announcement', 'teach_assignment', 'coins', 'peer', 'exhibit'));
