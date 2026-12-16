-- =====================================================================
-- FocusFlow（個人實作版）PostgreSQL 資料庫綱要  v0.1 草稿
-- 狀態：v0.17，已在 PostgreSQL 16＋pgvector 0.6 實際建立（2026-12-03）；變更紀錄見 db/migrations/
-- 依據：學長姐系統手冊第 8 章（MongoDB 21 個集合）改寫為關聯式設計，
--       範圍為方案 C（核心問答＋LINE Bot＋YouTube 上傳＋通知／儀表板），
--       另加問題回報（v0.8）；不含短影音、頭貼、視覺片段、上層片段。
-- 時區：時間一律用 TIMESTAMPTZ；「每日提問上限」以 Asia/Taipei 的日期計算。
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS vector;   -- pgvector

-- ---------------------------------------------------------------------
-- 1. 帳號
-- ---------------------------------------------------------------------
CREATE TABLE users (
    user_id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name                VARCHAR(100) NOT NULL,
    email               VARCHAR(255) NOT NULL UNIQUE,        -- 應用層一律轉小寫後寫入
    password_hash       TEXT         NOT NULL,               -- 只存雜湊，不得回傳給前端
    role                VARCHAR(10)  NOT NULL DEFAULT 'student'
                        CHECK (role IN ('student', 'teacher', 'admin')),
    is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
    password_changed_at TIMESTAMPTZ,                         -- 簽進登入憑證當密碼版本，改密碼後舊憑證失效
    must_change_password BOOLEAN     NOT NULL DEFAULT FALSE,  -- CSV 匯入建立（初始密碼為學號）時為 TRUE
    character           JSONB        CHECK (jsonb_typeof(character) = 'object'),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- 登入失敗計數：手冊 UC-01 E3 以「同一 Email」累計，連不存在的 Email 也要計，
-- 所以不放在 users，另開一張以 email 為主鍵的表（也不會洩漏 Email 是否已註冊）。
-- 規則：window_start 起 15 分鐘內失敗 5 次 → locked_until = 現在＋15 分鐘；登入成功即刪除該列。
CREATE TABLE login_attempts (
    email         VARCHAR(255) PRIMARY KEY,                 -- 已轉小寫
    failed_count  INT         NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    window_start  TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_until  TIMESTAMPTZ
);

-- 忘記密碼：一位使用者同時最多一筆進行中的重設（1:0..1）
CREATE TABLE password_resets (
    user_id       BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    code_hash     TEXT        NOT NULL,
    attempts      INT         NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at    TIMESTAMPTZ NOT NULL,
    CHECK (expires_at > requested_at)
);

-- ---------------------------------------------------------------------
-- 2. 課程與修課
-- ---------------------------------------------------------------------
CREATE TABLE courses (
    course_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id   BIGINT       NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
    title        VARCHAR(200) NOT NULL,
    description  TEXT         NOT NULL DEFAULT '',
    status       VARCHAR(10)  NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'published', 'archived')),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    teach_topics JSONB,        -- 教 AI 學弟的建議主題快取；影片內容改變時清除（v0.13）
    practice_areas VARCHAR(10)[] NOT NULL DEFAULT '{}'   -- v0.17 開啟的練習區：sql、quiz
                 CHECK (practice_areas <@ ARRAY['sql', 'quiz']::VARCHAR(10)[])
);
CREATE INDEX idx_courses_teacher ON courses(teacher_id);

CREATE TABLE enrollments (
    enrollment_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id      BIGINT      NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    student_id     BIGINT      NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
    status         VARCHAR(10) NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'revoked')),
    enrolled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    assigned_by    BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    revoked_at     TIMESTAMPTZ,
    revoked_by     BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    UNIQUE (course_id, student_id),                      -- 防止重複指派，重試時可用 ON CONFLICT
    CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX idx_enrollments_student ON enrollments(student_id, status);

-- ---------------------------------------------------------------------
-- 3. 影片與處理狀態
-- ---------------------------------------------------------------------
CREATE TABLE videos (
    video_id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    uploaded_by       BIGINT       NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
    title             VARCHAR(200) NOT NULL,
    source_type       VARCHAR(10)  NOT NULL CHECK (source_type IN ('upload', 'youtube')),
    file_path         TEXT,                        -- 本機上傳檔案路徑
    file_hash         CHAR(64),                    -- SHA-256，用來偵測重複上傳
    youtube_video_id  VARCHAR(20),                 -- 貼連結或自動上傳後取得
    duration_sec      NUMERIC(10,2) CHECK (duration_sec >= 0),
    -- 影片語言（v0.4）：zh 中文（可夾英文術語）、en 英文、mixed 中英混合（逐段偵測語言）
    speech_language   VARCHAR(10)  NOT NULL DEFAULT 'zh'
                      CHECK (speech_language IN ('zh', 'en', 'mixed')),
    -- 處理狀態（手冊 FR-10）：queued → processing → completed / failed
    status            VARCHAR(12)  NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
    attempt_count     INT          NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    error_code        VARCHAR(50),
    error_message     TEXT,
    queued_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    started_at        TIMESTAMPTZ,
    completed_at      TIMESTAMPTZ,
    failed_at         TIMESTAMPTZ,
    -- 投影片文字擷取（v0.12）：NULL＝尚未擷取、done、none＝沒有投影片文字、failed（不影響影片完成）
    slides_status     VARCHAR(6)   CHECK (slides_status IN ('done', 'none', 'failed')),
    slides_error      TEXT,
    transcript_mode   VARCHAR(6)   NOT NULL DEFAULT 'auto' CHECK (transcript_mode IN ('auto', 'speech')),  -- v0.15 auto＝有字幕先用字幕
    transcript_source VARCHAR(6)   CHECK (transcript_source IN ('speech', 'track', 'file', 'burned')),     -- v0.15 逐字稿實際來源
    subtitle_path     TEXT,                                                                             -- v0.15 教師上傳的字幕檔
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (   (source_type = 'upload'  AND file_path IS NOT NULL)
           OR (source_type = 'youtube' AND youtube_video_id IS NOT NULL))
);
CREATE INDEX idx_videos_status ON videos(status);
-- 同一個檔案只處理一次；重複上傳時改為把既有影片掛到課程（v0.3）
CREATE UNIQUE INDEX uq_videos_file_hash ON videos(file_hash) WHERE file_hash IS NOT NULL;
-- 同一支 YouTube 影片（系統自動上傳或教師貼的連結）只對應一支影片（v0.11）
CREATE UNIQUE INDEX uq_videos_youtube_id ON videos(youtube_video_id) WHERE youtube_video_id IS NOT NULL;

-- 課程掛載影片（N:M，手冊 FR-11：同一支影片可掛到多門課，有排序）
CREATE TABLE course_videos (
    course_id  BIGINT      NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    video_id   BIGINT      NOT NULL REFERENCES videos(video_id)   ON DELETE CASCADE,
    position   INT         NOT NULL DEFAULT 0,
    added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, video_id)
);
CREATE INDEX idx_course_videos_video ON course_videos(video_id);

-- 自動上傳 YouTube 的狀態（1:0..1，只有本機上傳且啟用自動上傳的影片才有）
CREATE TABLE youtube_uploads (
    video_id         BIGINT PRIMARY KEY REFERENCES videos(video_id) ON DELETE CASCADE,
    status           VARCHAR(10) NOT NULL
                     CHECK (status IN ('pending', 'uploading', 'uploaded', 'failed')),
    attempt_count    INT         NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    retryable        BOOLEAN     NOT NULL DEFAULT TRUE,     -- 失敗時影片內容確定還沒送出，才可以安全重試
    error_code       VARCHAR(50),
    last_error       TEXT,
    privacy_status   VARCHAR(20),                           -- YouTube 實際回報的隱私狀態
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_attempt_at  TIMESTAMPTZ,
    uploaded_at      TIMESTAMPTZ
);
CREATE INDEX idx_youtube_uploads_pending ON youtube_uploads(created_at) WHERE status = 'pending';

-- 系統代為上傳 YouTube 的授權（全系統一份；管理員在網站上同意 Google 授權後寫入）
CREATE TABLE youtube_credentials (
    credential_id  SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (credential_id = 1),
    channel_id     VARCHAR(64),
    channel_title  VARCHAR(200),
    refresh_token  TEXT         NOT NULL,                   -- 不回傳給前端
    connected_by   BIGINT       REFERENCES users(user_id) ON DELETE SET NULL,
    connected_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    scopes         TEXT                                     -- Google 實際給的權限（v0.9）
);

-- 刪除影片時一併刪除系統上傳的 YouTube 影片（v0.9，手冊 FR-11）
-- 刪除影片的交易內寫入，提交後由 worker 呼叫 API；影片列已刪，不設外鍵、標題存快照
CREATE TABLE youtube_deletions (
    youtube_video_id  VARCHAR(20)  PRIMARY KEY,
    video_title       VARCHAR(200) NOT NULL,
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

-- 多影片批次上傳（手冊 FR-09，一批最多 10 支；批次整體狀態由明細推算，不另存）
-- 受 nginx 單一請求 520 MB 限制，先建立批次（每個檔案一列 pending），再逐檔上傳（v0.10）
CREATE TABLE video_batches (
    batch_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id        BIGINT      NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    created_by       BIGINT      NOT NULL REFERENCES users(user_id)     ON DELETE RESTRICT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    speech_language  VARCHAR(10) NOT NULL DEFAULT 'zh' CHECK (speech_language IN ('zh', 'en', 'mixed'))
);
CREATE INDEX idx_video_batches_course ON video_batches(course_id, created_at DESC);

CREATE TABLE video_batch_items (
    batch_id       BIGINT       NOT NULL REFERENCES video_batches(batch_id) ON DELETE CASCADE,
    item_no        SMALLINT     NOT NULL CHECK (item_no BETWEEN 1 AND 10),
    original_name  VARCHAR(255) NOT NULL,
    video_id       BIGINT REFERENCES videos(video_id) ON DELETE SET NULL,
    upload_status  VARCHAR(10)  NOT NULL DEFAULT 'pending'
                   CHECK (upload_status IN ('pending', 'uploaded', 'duplicate', 'failed')),
    error_message  TEXT,
    uploaded_at    TIMESTAMPTZ,                 -- 該檔上傳結果寫入的時間（v0.10）
    PRIMARY KEY (batch_id, item_no)
);

-- ---------------------------------------------------------------------
-- 4. 逐字稿片段與向量
-- ---------------------------------------------------------------------
-- 向量維度 768：pgvector 的 HNSW 索引對 vector 型別有維度上限，手冊的 3072 維無法建索引。
-- Gemini API 文件：gemini-embedding-2 可用 output_dimensionality=768（官方建議值之一），會自動正規化。
CREATE TABLE segments (
    segment_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    video_id         BIGINT        NOT NULL REFERENCES videos(video_id) ON DELETE CASCADE,
    seq              INT           NOT NULL CHECK (seq >= 0),     -- 片段在影片中的順序
    start_sec        NUMERIC(10,2) NOT NULL CHECK (start_sec >= 0),
    end_sec          NUMERIC(10,2) NOT NULL,
    text             TEXT          NOT NULL,
    language         VARCHAR(10)   CHECK (language IN ('zh', 'en', 'other')),  -- 依文字判斷（v0.4）
    embedding        vector(768),                                 -- 向量化完成前可為 NULL
    embedding_model  VARCHAR(100),
    source           VARCHAR(6)    NOT NULL DEFAULT 'speech'      -- speech＝逐字稿、slide＝投影片畫面文字（v0.12）
                     CHECK (source IN ('speech', 'slide')),
    UNIQUE (video_id, seq),
    CHECK (end_sec > start_sec)
);
CREATE INDEX idx_segments_embedding ON segments USING hnsw (embedding vector_cosine_ops);

-- 觀看紀錄（手冊 FR-12：看到 80% 算完成，同一支只算一次）
CREATE TABLE video_views (
    student_id       BIGINT      NOT NULL REFERENCES users(user_id)   ON DELETE CASCADE,
    video_id         BIGINT      NOT NULL REFERENCES videos(video_id) ON DELETE CASCADE,
    first_opened_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at     TIMESTAMPTZ,
    last_opened_at   TIMESTAMPTZ NOT NULL DEFAULT now(),   -- 每次打開都更新（校園地圖對話判斷「最近看過」）
    PRIMARY KEY (student_id, video_id)
);

-- ---------------------------------------------------------------------
-- 5. 問答
-- ---------------------------------------------------------------------
CREATE TABLE conversations (
    conversation_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT       NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
    course_id        BIGINT       NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    title            VARCHAR(120) NOT NULL DEFAULT '新對話',
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_conversations_user ON conversations(user_id, course_id, updated_at DESC);

-- 每一次提問（網頁與 LINE 共用一張表；網頁的多輪對話以 conversation_id 串起來）
-- 課程有提問紀錄時不可刪除（RESTRICT），改用 archived 狀態（使用者決定，2026-12-04）
CREATE TABLE questions (
    question_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT      NOT NULL REFERENCES users(user_id)     ON DELETE RESTRICT,
    course_id        BIGINT      NOT NULL REFERENCES courses(course_id) ON DELETE RESTRICT,
    conversation_id  BIGINT REFERENCES conversations(conversation_id)  ON DELETE SET NULL,
    channel          VARCHAR(5)  NOT NULL CHECK (channel IN ('web', 'line')),
    question_text    TEXT        NOT NULL,                 -- 字數上限（預設 50）由應用層檢查
    answer_text      TEXT,
    status           VARCHAR(10) NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'answered', 'no_match', 'failed')),
    from_faq         BOOLEAN     NOT NULL DEFAULT FALSE,   -- 命中常見問題快取（不計入每日次數，v0.11）
    error_code       VARCHAR(50),
    prompt_tokens    INT CHECK (prompt_tokens >= 0),       -- 生成回答用掉的 token；快取命中、失敗為 NULL（v0.11）
    output_tokens    INT CHECK (output_tokens >= 0),
    asked_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    answered_at      TIMESTAMPTZ,
    CHECK (channel = 'web' OR conversation_id IS NULL)
);
CREATE INDEX idx_questions_line_history ON questions(user_id, course_id, asked_at) WHERE channel = 'line';
CREATE INDEX idx_questions_user_time   ON questions(user_id, asked_at);     -- 每日提問上限
CREATE INDEX idx_questions_course_time ON questions(course_id, asked_at DESC);

-- 回答引用的片段（快照：保留回答當下的影片標題、時間與文字，影片刪除後紀錄仍在）
CREATE TABLE question_sources (
    question_id  BIGINT        NOT NULL REFERENCES questions(question_id) ON DELETE CASCADE,
    rank         SMALLINT      NOT NULL CHECK (rank >= 1),
    segment_id   BIGINT REFERENCES segments(segment_id) ON DELETE SET NULL,
    video_id     BIGINT,                      -- 快照，不設 FK
    video_title  VARCHAR(200)  NOT NULL,      -- 快照
    start_sec    NUMERIC(10,2) NOT NULL,
    end_sec      NUMERIC(10,2) NOT NULL,
    excerpt      TEXT          NOT NULL,      -- 快照
    score        REAL,
    source       VARCHAR(6)    NOT NULL DEFAULT 'speech' CHECK (source IN ('speech', 'slide')),  -- 快照（v0.12）
    PRIMARY KEY (question_id, rank)
);

-- 常見問題快取（手冊 FR-16）
CREATE TABLE faqs (
    faq_id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id            BIGINT      NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    normalized_question  TEXT        NOT NULL,
    question_text        TEXT        NOT NULL,
    answer_text          TEXT        NOT NULL,
    sources              JSONB       NOT NULL DEFAULT '[]',   -- 引用片段快照
    question_embedding   vector(768),
    hit_count            INT         NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
    last_hit_at          TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (course_id, normalized_question)
);

-- ---------------------------------------------------------------------
-- 6. LINE
-- ---------------------------------------------------------------------
-- LINE 綁定（1:0..1；一個 LINE 帳號只能綁一位使用者）
CREATE TABLE line_accounts (
    user_id           BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    line_user_id      VARCHAR(64) NOT NULL UNIQUE,
    active_course_id  BIGINT REFERENCES courses(course_id) ON DELETE SET NULL,
    chat_state        VARCHAR(30) NOT NULL DEFAULT 'idle'
                      CHECK (chat_state IN ('idle', 'awaiting_course_selection')),
    context_since     TIMESTAMPTZ NOT NULL DEFAULT now(),   -- LINE 多輪對話起點；切換課程時重設
    bound_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 一次性綁定碼（10 分鐘有效；PostgreSQL 沒有 TTL，改由排程定期刪除過期資料）
CREATE TABLE line_bind_tokens (
    token       CHAR(64)    PRIMARY KEY,                    -- 綁定碼的 SHA-256（不存明碼）
    user_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    course_id   BIGINT      REFERENCES courses(course_id) ON DELETE CASCADE,  -- 綁定後直接選定的課程
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    CHECK (expires_at > created_at)
);
CREATE INDEX idx_line_bind_tokens_user ON line_bind_tokens(user_id);

-- ---------------------------------------------------------------------
-- 7. 通知與使用紀錄
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
    notification_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recipient_id     BIGINT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    type             VARCHAR(20)   NOT NULL CHECK (type IN ('video_completed', 'announcement', 'teach_assignment', 'coins', 'peer', 'exhibit', 'shop')),  -- teach_assignment：v0.16；coins、peer：v0.18；exhibit：v0.20；shop：026
    title            VARCHAR(120)  NOT NULL,
    content          VARCHAR(2000) NOT NULL,
    course_id        BIGINT REFERENCES courses(course_id) ON DELETE CASCADE,
    video_id         BIGINT REFERENCES videos(video_id)   ON DELETE CASCADE,
    created_by       BIGINT REFERENCES users(user_id)     ON DELETE SET NULL,
    dedupe_key       VARCHAR(100),                       -- 防止同一事件重複通知
    read_at          TIMESTAMPTZ,
    dismissed_at     TIMESTAMPTZ,                        -- 使用者刪除（標記刪除，保留防重複紀錄；v0.21）
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_visible ON notifications(recipient_id, notification_id DESC) WHERE dismissed_at IS NULL;
CREATE UNIQUE INDEX uq_notifications_dedupe
    ON notifications(recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX idx_notifications_inbox ON notifications(recipient_id, read_at, created_at DESC);

-- 公告欄（028）：course_id 有值＝課程公告（授課老師或管理員），NULL＝全站公告（管理員）；不另建個人通知
CREATE TABLE announcements (
    announcement_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id        BIGINT        REFERENCES courses(course_id) ON DELETE CASCADE,
    author_id        BIGINT        REFERENCES users(user_id)     ON DELETE SET NULL,
    title            VARCHAR(120)  NOT NULL,
    content          VARCHAR(2000) NOT NULL,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX idx_announcements_course ON announcements (course_id, created_at DESC);

-- 使用紀錄（儀表板統計用；稽核歷史，刪除課程時保留）
CREATE TABLE usage_logs (
    log_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
    course_id   BIGINT REFERENCES courses(course_id) ON DELETE SET NULL,
    event       VARCHAR(20) NOT NULL
                CONSTRAINT usage_logs_event_check
                CHECK (event IN ('login', 'video_open', 'video_complete', 'ask', 'line_bind', 'teach', 'practice')),
    metadata    JSONB       NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_usage_logs_time ON usage_logs(created_at);
CREATE INDEX idx_usage_logs_user ON usage_logs(user_id, created_at);

-- ---------------------------------------------------------------------
-- 7b. 問題回報（v0.8，手冊 FR-23、DB-20／DB-21；截圖與回報分表，列表查詢不載入影像）
-- ---------------------------------------------------------------------
CREATE TABLE feedbacks (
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
CREATE INDEX idx_feedbacks_status ON feedbacks(status, created_at DESC);   -- 管理員依狀態瀏覽
CREATE INDEX idx_feedbacks_user   ON feedbacks(user_id, created_at DESC);  -- 使用者看自己的回報

CREATE TABLE feedback_attachments (
    attachment_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    feedback_id    BIGINT       NOT NULL REFERENCES feedbacks(feedback_id) ON DELETE CASCADE,
    data           BYTEA        NOT NULL,
    mime_type      VARCHAR(20)  NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes     INT          NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),   -- 單張 10 MiB
    original_name  VARCHAR(255) NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_feedback_attachments_feedback ON feedback_attachments(feedback_id);

-- ---------------------------------------------------------------------
-- 7c. 教 AI 學弟（v0.13）：學生向 AI 學弟解釋主題，依課程片段評分；學生決定是否交給老師（shared_at）
-- ---------------------------------------------------------------------
CREATE TABLE teach_sessions (
    session_id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             BIGINT       NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
    course_id           BIGINT       NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    topic               VARCHAR(60)  NOT NULL,
    status              VARCHAR(10)  NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
    score_accuracy      SMALLINT CHECK (score_accuracy BETWEEN 0 AND 100),       -- 正確性
    score_completeness  SMALLINT CHECK (score_completeness BETWEEN 0 AND 100),   -- 完整性
    score_clarity       SMALLINT CHECK (score_clarity BETWEEN 0 AND 100),        -- 清楚度
    score_total         SMALLINT CHECK (score_total BETWEEN 0 AND 100),
    feedback            JSONB,          -- {summary, correct[], missing[], wrong[]}，每項附引用片段 rank
    shared_at           TIMESTAMPTZ,    -- 交給老師的時間；NULL＝只有自己看得到
    prompt_tokens       INT NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
    output_tokens       INT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    finished_at         TIMESTAMPTZ,
    assignment_id       BIGINT,         -- v0.16 回答的是哪一題老師出的題目（外鍵在 teach_assignments 建立後加上）
    CHECK ((status = 'finished') = (finished_at IS NOT NULL)),
    CHECK (shared_at IS NULL OR status = 'finished')          -- 只有完成的練習能交給老師
);
CREATE INDEX teach_sessions_user_course ON teach_sessions (user_id, course_id, created_at DESC);
CREATE INDEX teach_sessions_shared ON teach_sessions (course_id, shared_at DESC) WHERE shared_at IS NOT NULL;

-- 對話回合：student＝學生的解釋、junior＝AI 學弟的提問
-- v0.16 老師出的「教 AI 學弟」題目
CREATE TABLE teach_assignments (
    assignment_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id      BIGINT       NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    topic          VARCHAR(60)  NOT NULL,
    instructions   VARCHAR(500) NOT NULL DEFAULT '',
    due_at         TIMESTAMPTZ,                 -- NULL＝沒有截止時間；過了仍可作答，標示遲交
    created_by     BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    closed_at      TIMESTAMPTZ,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX teach_assignments_course ON teach_assignments (course_id, created_at DESC);

ALTER TABLE teach_sessions ADD CONSTRAINT teach_sessions_assignment_id_fkey
    FOREIGN KEY (assignment_id) REFERENCES teach_assignments(assignment_id) ON DELETE SET NULL;
CREATE INDEX teach_sessions_assignment ON teach_sessions (assignment_id, user_id) WHERE assignment_id IS NOT NULL;

CREATE TABLE teach_turns (
    session_id  BIGINT      NOT NULL REFERENCES teach_sessions(session_id) ON DELETE CASCADE,
    seq         SMALLINT    NOT NULL CHECK (seq >= 1),
    role        VARCHAR(7)  NOT NULL CHECK (role IN ('student', 'junior')),
    content     TEXT        NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, seq)
);

-- 評分依據：開始練習時檢索到的課程片段快照（影片之後被刪除或重新辨識，回饋的引用仍可顯示）
CREATE TABLE teach_sources (
    session_id   BIGINT        NOT NULL REFERENCES teach_sessions(session_id) ON DELETE CASCADE,
    rank         SMALLINT      NOT NULL CHECK (rank >= 1),
    segment_id   BIGINT REFERENCES segments(segment_id) ON DELETE SET NULL,
    video_id     BIGINT,
    video_title  VARCHAR(200)  NOT NULL,
    start_sec    NUMERIC(10,2) NOT NULL,
    end_sec      NUMERIC(10,2) NOT NULL,
    excerpt      TEXT          NOT NULL,
    source       VARCHAR(6)    NOT NULL DEFAULT 'speech' CHECK (source IN ('speech', 'slide')),
    PRIMARY KEY (session_id, rank)
);

-- ---------------------------------------------------------------------
-- 7d. 實作練習區（v0.14）：SQL 查詢練習；AI 出草稿、教師驗證後上架；學生的 SQL 在獨立的練習資料庫執行
-- ---------------------------------------------------------------------
CREATE TABLE practice_sets (
    set_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id     BIGINT       NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    kind          VARCHAR(10)  NOT NULL DEFAULT 'sql' CHECK (kind IN ('sql')),
    title         VARCHAR(100) NOT NULL,
    description   TEXT         NOT NULL DEFAULT '',     -- 情境說明
    schema_sql    TEXT         NOT NULL,                -- 建立練習資料表與資料（CREATE TABLE、INSERT）
    status        VARCHAR(10)  NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    ai_generated  BOOLEAN      NOT NULL DEFAULT FALSE,
    created_by    BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX practice_sets_course ON practice_sets (course_id, created_at);

CREATE TABLE practice_problems (
    problem_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    set_id             BIGINT       NOT NULL REFERENCES practice_sets(set_id) ON DELETE CASCADE,
    position           SMALLINT     NOT NULL CHECK (position >= 1),
    title              VARCHAR(100) NOT NULL,
    prompt             TEXT         NOT NULL,
    answer_sql         TEXT         NOT NULL,           -- 標準答案，不會傳給學生
    order_matters      BOOLEAN      NOT NULL DEFAULT FALSE,
    hint               TEXT         NOT NULL DEFAULT '',
    status             VARCHAR(10)  NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    ai_generated       BOOLEAN      NOT NULL DEFAULT FALSE,
    sources            JSONB        NOT NULL DEFAULT '[]',   -- 相關影片片段快照（答錯時給學生回去看）
    answer_checked_at  TIMESTAMPTZ,                      -- 標準答案在目前的資料表上執行成功的時間
    check_error        TEXT,                             -- 標準答案執行失敗的原因
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (status = 'draft' OR answer_checked_at IS NOT NULL)    -- 標準答案驗證過才能上架
);
CREATE INDEX practice_problems_set ON practice_problems (set_id, position);

CREATE TABLE practice_attempts (
    attempt_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    problem_id  BIGINT      NOT NULL REFERENCES practice_problems(problem_id) ON DELETE CASCADE,
    user_id     BIGINT      NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    sql_text    TEXT        NOT NULL,
    is_correct  BOOLEAN     NOT NULL,
    message     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX practice_attempts_problem_user ON practice_attempts (problem_id, user_id);
CREATE INDEX practice_attempts_user_time ON practice_attempts (user_id, created_at);

-- v0.17 觀念測驗練習區
CREATE TABLE quiz_questions (
    question_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id         BIGINT        NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    position          INTEGER       NOT NULL CHECK (position >= 1),
    qtype             VARCHAR(10)   NOT NULL CHECK (qtype IN ('choice', 'truefalse', 'fill', 'short')),
    prompt            VARCHAR(2000) NOT NULL,
    options           JSONB,
    correct_option    SMALLINT,
    correct_bool      BOOLEAN,
    accepted_answers  TEXT[],
    numeric_answer    NUMERIC,
    tolerance         NUMERIC       CHECK (tolerance IS NULL OR tolerance >= 0),
    reference_answer  VARCHAR(2000),
    rubric            VARCHAR(1000),
    explanation       VARCHAR(2000) NOT NULL DEFAULT '',
    video_id          BIGINT REFERENCES videos(video_id) ON DELETE SET NULL,
    start_sec         NUMERIC(10,3) CHECK (start_sec IS NULL OR start_sec >= 0),
    status            VARCHAR(10)   NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    ai_generated      BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by        BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CHECK (qtype <> 'choice' OR (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 2 AND 6
                                 AND correct_option >= 0 AND correct_option < jsonb_array_length(options))),
    CHECK (qtype <> 'truefalse' OR correct_bool IS NOT NULL),
    CHECK (qtype <> 'fill' OR cardinality(accepted_answers) > 0 OR numeric_answer IS NOT NULL),
    CHECK (qtype <> 'short' OR (reference_answer IS NOT NULL AND reference_answer <> ''))
);
CREATE INDEX quiz_questions_course ON quiz_questions (course_id, position);

CREATE TABLE quiz_attempts (
    attempt_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id    BIGINT        NOT NULL REFERENCES quiz_questions(question_id) ON DELETE CASCADE,
    user_id        BIGINT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    answer         VARCHAR(2000) NOT NULL,
    is_correct     BOOLEAN       NOT NULL,
    score          SMALLINT      CHECK (score BETWEEN 0 AND 100),   -- 簡答題才有
    feedback       VARCHAR(2000),                                    -- 簡答題 AI 評語
    prompt_tokens  INTEGER       NOT NULL DEFAULT 0,
    output_tokens  INTEGER       NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX quiz_attempts_question_user ON quiz_attempts (question_id, user_id);
CREATE INDEX quiz_attempts_user_time ON quiz_attempts (user_id, created_at);

-- ---------------------------------------------------------------------
-- 8. 檢視表（衍生資料用查詢算出，不另存欄位）
-- ---------------------------------------------------------------------
-- 學生在每門課的觀看進度（手冊是存成 enrollments.progress 欄位，這裡改成即時計算）
CREATE VIEW v_course_progress AS
SELECT e.course_id,
       e.student_id,
       COUNT(cv.video_id)          AS total_videos,
       COUNT(vv.completed_at)      AS completed_videos,
       CASE WHEN COUNT(cv.video_id) = 0 THEN 0
            ELSE ROUND(100.0 * COUNT(vv.completed_at) / COUNT(cv.video_id))
       END                         AS progress_pct
FROM enrollments e
LEFT JOIN course_videos cv ON cv.course_id = e.course_id
LEFT JOIN video_views   vv ON vv.video_id = cv.video_id AND vv.student_id = e.student_id
WHERE e.status = 'active'
GROUP BY e.course_id, e.student_id;

-- 每日提問次數（網頁＋LINE 合併，依台灣日期）
CREATE VIEW v_daily_question_count AS
SELECT user_id,
       (asked_at AT TIME ZONE 'Asia/Taipei')::date AS ask_date,
       COUNT(*)                                     AS question_count
FROM questions
WHERE status <> 'failed' AND NOT from_faq          -- 失敗與快取命中不計（v0.11）
GROUP BY user_id, (asked_at AT TIME ZONE 'Asia/Taipei')::date;

-- Personal studios, artwork and common campus presence.
CREATE TABLE studio_rooms (
    owner_id   INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    revision   INTEGER NOT NULL DEFAULT 0,
    layout     JSONB NOT NULL DEFAULT '{"wall":"cream","floor":"oak","objects":[]}'::jsonb,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'course', 'invited')),
    invitees   INTEGER[] NOT NULL DEFAULT '{}'
);

CREATE TABLE studio_artwork (
    artwork_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    owner_id   INTEGER NOT NULL REFERENCES studio_rooms(owner_id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    caption    TEXT NOT NULL DEFAULT '',
    image      BYTEA,
    mime_type  TEXT,
    room_public BOOLEAN NOT NULL DEFAULT FALSE,
    exhibit    BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX studio_artwork_owner_idx ON studio_artwork(owner_id);
CREATE INDEX studio_artwork_showcase_idx ON studio_artwork(artwork_id) WHERE exhibit;

CREATE TABLE campus_presence (
    user_id    INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    x          REAL NOT NULL,
    y          REAL NOT NULL,
    facing     TEXT NOT NULL CHECK (facing IN ('up', 'down', 'left', 'right')),
    walking    BOOLEAN NOT NULL,
    seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- v0.18 貨幣系統（docs/currency-plan.md）：錢包、帳本、獎勵規則、商品、收藏、交流信箱
-- 帳本 coin_transactions 只新增不修改；餘額 wallets.balance 是帳本的快取，CHECK 保證不為負。

CREATE TABLE IF NOT EXISTS wallets (
    user_id          BIGINT      PRIMARY KEY REFERENCES users(user_id) ON DELETE RESTRICT,
    balance          BIGINT      NOT NULL DEFAULT 0 CHECK (balance >= 0),
    lifetime_earned  BIGINT      NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shop_items (
    item_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_type    VARCHAR(12)  NOT NULL CHECK (item_type IN ('animation', 'cg', 'story', 'furniture', 'map', 'outfit')),
    asset_key    VARCHAR(60)  NOT NULL CHECK (asset_key ~ '^[a-z0-9_-]{1,60}$'),
    title        VARCHAR(80)  NOT NULL,
    description  VARCHAR(500) NOT NULL DEFAULT '',
    price        INT          NOT NULL CHECK (price > 0 AND price <= 100000),
    course_id    BIGINT REFERENCES courses(course_id) ON DELETE CASCADE,     -- NULL＝全站商品
    status       VARCHAR(10)  NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
    content      JSONB,                                                      -- 劇情章節等內容
    created_by   BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (item_type, asset_key)
);

CREATE TABLE IF NOT EXISTS shop_item_assets (
    item_id    BIGINT       PRIMARY KEY REFERENCES shop_items(item_id) ON DELETE CASCADE,
    image      BYTEA        NOT NULL,
    mime_type  VARCHAR(30)  NOT NULL
);

CREATE TABLE IF NOT EXISTS coin_transactions (
    txn_id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT       NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
    amount           INT          NOT NULL CHECK (amount <> 0),
    source_type      VARCHAR(24)  NOT NULL CHECK (source_type IN (
                         'video_complete', 'ask', 'teach', 'teach_assignment_bonus', 'teach_check',
                         'peer_accepted', 'peer_recommended', 'purchase', 'refund',
                         'teacher_grant', 'teacher_revoke', 'reward_reversal')),
    source_ref       VARCHAR(80)  NOT NULL,          -- 來源事件識別字串，例如 video:12、question:34
    course_id        BIGINT REFERENCES courses(course_id)  ON DELETE SET NULL,
    item_id          BIGINT REFERENCES shop_items(item_id) ON DELETE SET NULL,
    actor_id         BIGINT REFERENCES users(user_id)      ON DELETE SET NULL,   -- 教師、管理員操作時
    reason           VARCHAR(200),
    balance_after    BIGINT       NOT NULL CHECK (balance_after >= 0),
    reverses_txn_id  BIGINT REFERENCES coin_transactions(txn_id) ON DELETE RESTRICT,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (user_id, source_type, source_ref)        -- 同一件事只發一次、重送不重複扣款
);
CREATE UNIQUE INDEX IF NOT EXISTS coin_transactions_reverses_uq
    ON coin_transactions (reverses_txn_id) WHERE reverses_txn_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS coin_transactions_user_idx   ON coin_transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS coin_transactions_source_idx ON coin_transactions (user_id, source_type, created_at);
CREATE INDEX IF NOT EXISTS coin_transactions_course_idx ON coin_transactions (course_id, created_at DESC);

-- 帳本只新增：擋下 UPDATE 與 DELETE（更正請寫一筆反向紀錄）
CREATE OR REPLACE FUNCTION coin_transactions_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'coin_transactions 只能新增，不能修改或刪除';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS coin_transactions_no_change ON coin_transactions;
CREATE TRIGGER coin_transactions_no_change BEFORE UPDATE OR DELETE ON coin_transactions
    FOR EACH ROW EXECUTE FUNCTION coin_transactions_append_only();

CREATE TABLE IF NOT EXISTS reward_rules (
    rule_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id    BIGINT REFERENCES courses(course_id) ON DELETE CASCADE,     -- NULL＝全站預設
    source_type  VARCHAR(24) NOT NULL CHECK (source_type IN (
                     'video_complete', 'ask', 'teach', 'teach_assignment_bonus', 'teach_check', 'peer_accepted', 'peer_recommended')),
    amount       INT         NOT NULL CHECK (amount >= 0 AND amount <= 10000),
    daily_cap    INT         CHECK (daily_cap IS NULL OR daily_cap > 0),    -- NULL＝不限（預設）
    params       JSONB       NOT NULL DEFAULT '{}',
    enabled      BOOLEAN     NOT NULL DEFAULT TRUE,
    updated_by   BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE NULLS NOT DISTINCT (course_id, source_type)
);

-- 全站預設獎勵寫在程式裡（backend/app/coins.py DEFAULT_RULES，數值未拍板（candidate））；
-- 這張表只存覆寫：course_id NULL＝管理員改的全站值，有 course_id＝教師改的課程值。

CREATE TABLE IF NOT EXISTS user_items (
    user_id      BIGINT      NOT NULL REFERENCES users(user_id)      ON DELETE CASCADE,
    item_id      BIGINT      NOT NULL REFERENCES shop_items(item_id) ON DELETE CASCADE,
    txn_id       BIGINT REFERENCES coin_transactions(txn_id) ON DELETE SET NULL,   -- NULL＝教師贈送
    acquired_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    story_seen_at TIMESTAMPTZ,                                                     -- 劇情商品第一次在校園地圖看完（027）
    PRIMARY KEY (user_id, item_id)
);

-- 我的收藏（願望清單，027）：還沒買、先收藏的商品；買下時移除
CREATE TABLE IF NOT EXISTS wishlist_items (
    user_id     BIGINT      NOT NULL REFERENCES users(user_id)      ON DELETE CASCADE,
    item_id     BIGINT      NOT NULL REFERENCES shop_items(item_id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS wishlist_items_item_idx ON wishlist_items (item_id);

CREATE TABLE IF NOT EXISTS peer_questions (
    peer_question_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id           BIGINT        NOT NULL REFERENCES courses(course_id) ON DELETE CASCADE,
    asker_id            BIGINT        NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
    video_id            BIGINT REFERENCES videos(video_id) ON DELETE SET NULL,
    start_sec           NUMERIC(10,2) CHECK (start_sec >= 0),
    title               VARCHAR(80)   NOT NULL,
    body                VARCHAR(2000) NOT NULL,
    status              VARCHAR(10)   NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'hidden')),
    accepted_answer_id  BIGINT,       -- 外鍵在 peer_answers 建立後加上
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    resolved_at         TIMESTAMPTZ,
    CHECK ((status = 'resolved') = (accepted_answer_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS peer_questions_course_idx ON peer_questions (course_id, created_at DESC);

CREATE TABLE IF NOT EXISTS peer_answers (
    answer_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    peer_question_id  BIGINT        NOT NULL REFERENCES peer_questions(peer_question_id) ON DELETE CASCADE,
    author_id         BIGINT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    body              VARCHAR(2000) NOT NULL,
    recommended_at    TIMESTAMPTZ,
    hidden_at         TIMESTAMPTZ,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS peer_answers_question_idx ON peer_answers (peer_question_id, created_at);

DO $$ BEGIN
    ALTER TABLE peer_questions ADD CONSTRAINT peer_questions_accepted_fk
        FOREIGN KEY (accepted_answer_id) REFERENCES peer_answers(answer_id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 採納的回答必須屬於同一題、且不是提問者自己的回答
CREATE OR REPLACE FUNCTION peer_questions_check_accept() RETURNS trigger AS $$
BEGIN
    IF NEW.accepted_answer_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM peer_answers a
        WHERE a.answer_id = NEW.accepted_answer_id
          AND a.peer_question_id = NEW.peer_question_id
          AND a.author_id <> NEW.asker_id
          AND a.hidden_at IS NULL
    ) THEN
        RAISE EXCEPTION '採納的回答必須是同一題、他人寫的、未被隱藏的回答';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peer_questions_accept_check ON peer_questions;
CREATE TRIGGER peer_questions_accept_check BEFORE INSERT OR UPDATE OF accepted_answer_id ON peer_questions
    FOR EACH ROW EXECUTE FUNCTION peer_questions_check_accept();

-- 核對：錢包餘額應等於帳本加總，查出任何一列就是錯誤
CREATE OR REPLACE VIEW v_wallet_audit AS
SELECT w.user_id, w.balance, COALESCE(t.total, 0) AS ledger_total
FROM wallets w
LEFT JOIN (SELECT user_id, SUM(amount) AS total FROM coin_transactions GROUP BY user_id) t USING (user_id)
WHERE w.balance <> COALESCE(t.total, 0);

-- ===== 021：家具商品圖片、刪除商品（帳本商品名稱快照） =====
ALTER TABLE coin_transactions ADD COLUMN IF NOT EXISTS item_title VARCHAR(80);

ALTER TABLE coin_transactions DISABLE TRIGGER coin_transactions_no_change;
UPDATE coin_transactions t SET item_title = i.title
  FROM shop_items i WHERE i.item_id = t.item_id AND t.item_title IS NULL;
ALTER TABLE coin_transactions ENABLE TRIGGER coin_transactions_no_change;

CREATE OR REPLACE FUNCTION coin_transactions_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.item_id IS NOT NULL AND NEW.item_id IS NULL
       AND (to_jsonb(NEW) - 'item_id') = (to_jsonb(OLD) - 'item_id') THEN
        RETURN NEW;   -- 商品刪除時 ON DELETE SET NULL；名稱已在 item_title 留存
    END IF;
    RAISE EXCEPTION 'coin_transactions 只能新增，不能修改或刪除';
END;
$$ LANGUAGE plpgsql;

-- ===== 022：本週展覽的按讚與留言 =====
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
