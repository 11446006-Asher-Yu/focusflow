-- v0.15 字幕優先：影片有字幕時直接用字幕當逐字稿，不做語音辨識（手冊沒有，使用者 2026-12-12 要求）
--
-- 1. videos.transcript_mode：auto＝有字幕先用字幕（字幕檔 → 影片內的字幕軌 → 燒在畫面上的字幕），都沒有才語音辨識；
--    speech＝一律語音辨識（字幕品質不好時，教師可在影片列改用語音辨識）。
-- 2. videos.transcript_source：這次逐字稿實際的來源。speech＝語音辨識、track＝影片內的字幕軌、
--    file＝教師上傳的字幕檔（.srt／.vtt）、burned＝燒在畫面上的字幕（Gemini 讀畫面下方的文字）。NULL＝尚未產生。
-- 3. videos.subtitle_path：教師上傳的字幕檔位置（與影片檔放在同一個目錄）。

ALTER TABLE videos
    ADD COLUMN transcript_mode   VARCHAR(6) NOT NULL DEFAULT 'auto' CHECK (transcript_mode IN ('auto', 'speech')),
    ADD COLUMN transcript_source VARCHAR(6) CHECK (transcript_source IN ('speech', 'track', 'file', 'burned')),
    ADD COLUMN subtitle_path     TEXT;

-- 既有影片的逐字稿都來自語音辨識
UPDATE videos SET transcript_source = 'speech'
WHERE EXISTS (SELECT 1 FROM segments s WHERE s.video_id = videos.video_id AND s.source = 'speech');
