-- v0.16 教 AI 學弟：老師出題（手冊沒有，使用者 2026-12-12 要求：學生主動性低，老師要能主動丟題目）
--
-- 1. teach_assignments：老師在課程裡出的「教 AI 學弟」題目（主題、給學生的說明、截止時間）。
--    closed_at 不為 NULL＝老師已關閉，學生不能再開始這題（已完成的紀錄保留）。
-- 2. teach_sessions.assignment_id：這次練習回答的是哪一題；NULL＝學生自己選主題的練習。
--    老師出的題目練習結束時自動交給老師（shared_at），學生開始前會看到提示，且不能收回（使用者 2026-12-12 決定）。
--    題目刪除時練習保留、只解除關聯（已交給老師的仍看得到）。
-- 3. notifications.type 新增 teach_assignment：出題與提醒還沒做的學生。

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

ALTER TABLE teach_sessions
    ADD COLUMN assignment_id BIGINT REFERENCES teach_assignments(assignment_id) ON DELETE SET NULL;
CREATE INDEX teach_sessions_assignment ON teach_sessions (assignment_id, user_id) WHERE assignment_id IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('video_completed', 'announcement', 'teach_assignment'));
