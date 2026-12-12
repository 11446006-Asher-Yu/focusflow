-- v0.17 課程練習區設定與「觀念測驗」練習區（手冊沒有，使用者 2026-12-12 要求：讓各科系老師都有合用的練習區）
--
-- 1. courses.practice_areas：這門課開啟的練習區（'sql'＝SQL 練習、'quiz'＝觀念測驗）。
--    已經有 SQL 題組的課程視為已開啟 SQL 練習；其餘課程預設都不開，由老師在「設定」分頁勾選。
-- 2. quiz_questions：觀念測驗題目，四種題型，標準答案依題型放在不同欄位（CHECK 確保該有的都有）：
--      choice    單選題：options（2～6 個選項）＋ correct_option（從 0 起算）
--      truefalse 是非題：correct_bool
--      fill      填空題：accepted_answers（可接受的寫法，比對時忽略大小寫與空白）
--                        或 numeric_answer ＋ tolerance（計算題，誤差在 tolerance 以內算對）
--      short     簡答題：reference_answer ＋ rubric（評分重點），由 AI 依老師審核過的參考答案評分
--    video_id／start_sec：對應的影片時間點，答錯時讓學生回去看。標準答案不會傳給還沒作答的學生。
-- 3. quiz_attempts：學生每次作答。簡答題 score 為 0～100（60 分以上算答對），feedback 為 AI 的說明。

ALTER TABLE courses
    ADD COLUMN practice_areas VARCHAR(10)[] NOT NULL DEFAULT '{}'
        CHECK (practice_areas <@ ARRAY['sql', 'quiz']::VARCHAR(10)[]);
UPDATE courses c SET practice_areas = ARRAY['sql']::VARCHAR(10)[]
WHERE EXISTS (SELECT 1 FROM practice_sets s WHERE s.course_id = c.course_id);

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
