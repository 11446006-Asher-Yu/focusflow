-- v0.13 教 AI 學弟（手冊沒有，使用者 2026-12-04 決定的差異化功能）
-- 學生選一個主題向 AI 學弟解釋，AI 依課程影片片段追問，最後對照片段給分與回饋。
-- 練習預設只有學生自己看得到；學生按「交給老師」後（shared_at 不為 NULL）教師才看得到。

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
    CHECK ((status = 'finished') = (finished_at IS NOT NULL)),
    CHECK (shared_at IS NULL OR status = 'finished')          -- 只有完成的練習能交給老師
);
CREATE INDEX teach_sessions_user_course ON teach_sessions (user_id, course_id, created_at DESC);
CREATE INDEX teach_sessions_shared ON teach_sessions (course_id, shared_at DESC) WHERE shared_at IS NOT NULL;

-- 對話回合：student＝學生的解釋、junior＝AI 學弟的提問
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

-- 建議主題快取：由 Gemini 從課程片段整理，影片內容改變時清除（同常見問題快取）
ALTER TABLE courses ADD COLUMN teach_topics JSONB;

-- 使用紀錄加上 teach（開始一次教學練習）與 practice（提交一次 SQL 練習，v0.14 使用）
ALTER TABLE usage_logs DROP CONSTRAINT usage_logs_event_check;
ALTER TABLE usage_logs ADD CONSTRAINT usage_logs_event_check
    CHECK (event IN ('login', 'video_open', 'video_complete', 'ask', 'line_bind', 'teach', 'practice'));
