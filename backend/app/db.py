"""資料庫連線池。查詢一律用參數化 SQL（psycopg），不使用 ORM。"""
from psycopg_pool import ConnectionPool

from .config import settings

# open=False：啟動時才開，資料庫連不上也不會讓匯入失敗
pool = ConnectionPool(settings.database_url, min_size=1, max_size=10, open=False)


def check_db() -> bool:
    try:
        with pool.connection(timeout=3) as conn:
            conn.execute("SELECT 1")
        return True
    except Exception:
        return False
