-- v0.5 → v0.6：LINE Bot（手冊 UC-05）
--   line_accounts.context_since：LINE 多輪對話的起點。LINE 的提問不分對話串（questions.conversation_id 為 NULL），
--     追問時取這個時間之後、同一門課的最近幾題當脈絡；切換課程或撤銷修課時重設，等於清空對話紀錄
--   line_bind_tokens.course_id：從課程頁「在 LINE 提問」取得的綁定碼，綁定後直接選定這門課
--   line_bind_tokens.token 存綁定碼的 SHA-256，資料庫外洩也拿不到可用的綁定碼
ALTER TABLE line_accounts   ADD COLUMN IF NOT EXISTS context_since TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE line_bind_tokens ADD COLUMN IF NOT EXISTS course_id BIGINT REFERENCES courses(course_id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_line_bind_tokens_user ON line_bind_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_questions_line_history ON questions(user_id, course_id, asked_at) WHERE channel = 'line';
