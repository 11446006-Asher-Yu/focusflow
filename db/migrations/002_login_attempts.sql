-- v0.1 → v0.2：登入失敗計數由 users 移到 login_attempts（以 email 為主鍵）
BEGIN;
ALTER TABLE users DROP COLUMN IF EXISTS failed_login_count;
ALTER TABLE users DROP COLUMN IF EXISTS locked_until;
CREATE TABLE IF NOT EXISTS login_attempts (
    email         VARCHAR(255) PRIMARY KEY,
    failed_count  INT         NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    window_start  TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_until  TIMESTAMPTZ
);
COMMIT;
