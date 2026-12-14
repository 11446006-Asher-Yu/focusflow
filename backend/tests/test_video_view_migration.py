"""驗證 025 的舊資料回填與可重跑性；僅使用測試連線中的暫存表，不改正式資料表。"""
import os
from pathlib import Path

import psycopg


def test_last_opened_migration_backfills_history_and_preserves_rewatches():
    migration = (Path(__file__).resolve().parents[2] / "db/migrations/025_video_last_opened.sql").read_text(encoding="utf-8-sig")
    with psycopg.connect(os.environ["TEST_DATABASE_URL"], autocommit=True) as conn:
        conn.execute("""CREATE TEMP TABLE video_views (
            video_id int PRIMARY KEY, first_opened_at timestamptz NOT NULL, completed_at timestamptz)""")
        conn.execute("""INSERT INTO video_views VALUES
            (1, now() - interval '20 days', NULL),
            (2, now() - interval '20 days', now() - interval '19 days')""")
        conn.execute(migration)
        assert conn.execute("""SELECT bool_and(last_opened_at = greatest(first_opened_at, completed_at))
                               FROM video_views""").fetchone()[0]
        assert conn.execute("SELECT bool_and(last_opened_at < now() - interval '18 days') FROM video_views").fetchone()[0]
        watched = conn.execute("UPDATE video_views SET last_opened_at = now() WHERE video_id = 1 RETURNING last_opened_at").fetchone()[0]
        conn.execute(migration)
        assert conn.execute("SELECT last_opened_at FROM video_views WHERE video_id = 1").fetchone()[0] == watched
        conn.execute("INSERT INTO video_views (video_id, first_opened_at) VALUES (3, now())")
        assert conn.execute("SELECT last_opened_at IS NOT NULL FROM video_views WHERE video_id = 3").fetchone()[0]
