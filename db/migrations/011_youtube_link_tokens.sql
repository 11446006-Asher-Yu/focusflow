-- v0.11：加入影片時可附 YouTube 連結（手冊 FR-08）、記錄每次生成回答的 token 數
--
-- 1. YouTube 影片編號唯一：系統自動上傳與教師貼的連結共用 videos.youtube_video_id，
--    同一支 YouTube 影片在系統裡只對應一支影片，同一課程自然不會重複加入（手冊 UC-03 E4）。
-- 2. questions 記錄生成回答實際用掉的 token（Gemini 回傳的 usageMetadata），
--    快取命中與失敗的提問為 NULL；作為之後每月用量配額與成本估算的依據。

CREATE UNIQUE INDEX uq_videos_youtube_id ON videos(youtube_video_id) WHERE youtube_video_id IS NOT NULL;

ALTER TABLE questions
    ADD COLUMN prompt_tokens INT CHECK (prompt_tokens >= 0),
    ADD COLUMN output_tokens INT CHECK (output_tokens >= 0);

-- 3. 每日提問次數的計算規則改為：不含失敗、不含常見問題快取命中（快取命中不呼叫 AI 服務，未拍板 candidate）
CREATE OR REPLACE VIEW v_daily_question_count AS
SELECT user_id,
       (asked_at AT TIME ZONE 'Asia/Taipei')::date AS ask_date,
       COUNT(*)                                     AS question_count
FROM questions
WHERE status <> 'failed' AND NOT from_faq
GROUP BY user_id, (asked_at AT TIME ZONE 'Asia/Taipei')::date;
