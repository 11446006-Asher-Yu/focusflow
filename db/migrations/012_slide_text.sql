-- v0.12：從影片畫面擷取投影片文字一起納入問答（手冊沒有，使用者 2026-12-04 要求）
--
-- 1. segments.source 區分片段來源：speech＝語音逐字稿、slide＝投影片畫面文字。
--    兩種片段放在同一張表、用同一套向量檢索，問答時一起排序；引用時標示來源。
-- 2. question_sources.source 為引用當下的來源快照（同 excerpt，不隨片段刪除而消失）。
-- 3. videos.slides_status 記錄投影片擷取結果：NULL＝尚未擷取、done＝已擷取到文字、
--    none＝畫面沒有投影片文字、failed＝擷取失敗（不影響影片本身完成，逐字稿照常可用）。

ALTER TABLE segments
    ADD COLUMN source VARCHAR(6) NOT NULL DEFAULT 'speech' CHECK (source IN ('speech', 'slide'));

ALTER TABLE question_sources
    ADD COLUMN source VARCHAR(6) NOT NULL DEFAULT 'speech' CHECK (source IN ('speech', 'slide'));

ALTER TABLE videos
    ADD COLUMN slides_status VARCHAR(6) CHECK (slides_status IN ('done', 'none', 'failed')),
    ADD COLUMN slides_error  TEXT;
