-- v0.3 → v0.4：影片語言（中文／英文／中英混合），以及每個片段辨識出的語言
ALTER TABLE videos
    ADD COLUMN IF NOT EXISTS speech_language VARCHAR(10) NOT NULL DEFAULT 'zh';
DO $$ BEGIN
    ALTER TABLE videos ADD CONSTRAINT videos_speech_language_check
        CHECK (speech_language IN ('zh', 'en', 'mixed'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE segments
    ADD COLUMN IF NOT EXISTS language VARCHAR(10);
DO $$ BEGIN
    ALTER TABLE segments ADD CONSTRAINT segments_language_check
        CHECK (language IN ('zh', 'en', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
