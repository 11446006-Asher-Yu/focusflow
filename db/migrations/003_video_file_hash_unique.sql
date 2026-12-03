-- v0.2 → v0.3：同一個檔案（SHA-256 相同）只建立一支影片
CREATE UNIQUE INDEX IF NOT EXISTS uq_videos_file_hash ON videos(file_hash) WHERE file_hash IS NOT NULL;
