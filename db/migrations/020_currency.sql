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
                         'video_complete', 'ask', 'teach', 'teach_assignment_bonus',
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
                     'video_complete', 'ask', 'teach', 'teach_assignment_bonus', 'peer_accepted', 'peer_recommended')),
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
    PRIMARY KEY (user_id, item_id)
);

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

-- 通知新增兩種：老師發放／扣回學分幣（coins）、交流信箱有新回答或被採納（peer）
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('video_completed', 'announcement', 'teach_assignment', 'coins', 'peer'));
