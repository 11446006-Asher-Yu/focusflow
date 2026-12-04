-- v0.7 → v0.8：問題回報（手冊 FR-23、UC-06 步驟 6、UC-09 步驟 5、表 8-2-22 DB-20、表 8-2-23 DB-21）
--   feedbacks：學生與教師提交的問題回報，管理員更新處理狀態與備註
--     reporter_role：回報當下的角色快照（之後角色變更也保留原角色）
--     category／severity／status 的代碼沿用手冊 enum；shorts（短影音）本實作未開放，但保留代碼
--   feedback_attachments：截圖本體（BYTEA），與回報分表存放，回報列表查詢不必載入影像（同手冊理由）
--     手冊是回報與附件分三步寫入、未使用交易；這裡回報與附件在同一個交易內建立，失敗時整筆不留
CREATE TABLE IF NOT EXISTS feedbacks (
    feedback_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id            BIGINT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    reporter_role      VARCHAR(10)   NOT NULL CHECK (reporter_role IN ('student', 'teacher', 'admin')),
    category           VARCHAR(20)   NOT NULL
                       CHECK (category IN ('login_account', 'course_video', 'ai_qa', 'line_bot',
                                           'shorts', 'ui_operation', 'other')),
    severity           VARCHAR(10)   NOT NULL CHECK (severity IN ('blocking', 'partial', 'minor')),
    description        VARCHAR(2000) NOT NULL CHECK (btrim(description) <> ''),
    page_context       VARCHAR(200),                -- 發生問題的頁面（前端自動帶入）
    course_video_name  VARCHAR(200),                -- 相關課程或影片名稱（選填）
    status             VARCHAR(12)   NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    admin_note         VARCHAR(2000),
    handled_by         BIGINT        REFERENCES users(user_id) ON DELETE SET NULL,   -- 最後更新處理狀態的管理員
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedbacks_status ON feedbacks(status, created_at DESC);   -- 管理員依狀態瀏覽
CREATE INDEX IF NOT EXISTS idx_feedbacks_user   ON feedbacks(user_id, created_at DESC);  -- 使用者看自己的回報

CREATE TABLE IF NOT EXISTS feedback_attachments (
    attachment_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    feedback_id    BIGINT       NOT NULL REFERENCES feedbacks(feedback_id) ON DELETE CASCADE,
    data           BYTEA        NOT NULL,
    mime_type      VARCHAR(20)  NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes     INT          NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),   -- 單張 10 MiB
    original_name  VARCHAR(255) NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedback_attachments_feedback ON feedback_attachments(feedback_id);
