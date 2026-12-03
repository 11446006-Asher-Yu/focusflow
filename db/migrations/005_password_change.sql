-- v0.4 → v0.5：修改密碼（手冊 UC-06）
--   password_changed_at：改密碼後，登入憑證內含簽發時的密碼版本（此欄位的毫秒數），改密碼後舊憑證失效
--   must_change_password：CSV 匯入自動建立的帳號（初始密碼為學號）為 TRUE，改過密碼後變 FALSE，
--                         前端據此提醒學生修改密碼（只提醒、不強制）
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
