-- v0.14 實作練習區（手冊沒有，使用者 2026-12-04 決定的差異化功能）
-- 每門課可以有自己的練習區，第一種是 SQL 查詢練習（資料庫管理）。kind 預留給之後其他課程的練習類型。
-- 題目由 AI 依課程影片片段出草稿，教師審核、驗證標準答案後才上架（使用者決定，2026-12-04）。
-- 學生的 SQL 在獨立的練習資料庫執行（PRACTICE_DATABASE_URL），這裡只存題目與作答紀錄。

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
