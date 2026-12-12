"""測試用資料庫：必須設定 TEST_DATABASE_URL，且資料庫名稱要以 _test 結尾（避免清到正式資料）。"""
import os

import pytest

TEST_URL = os.environ.get("TEST_DATABASE_URL", "")
if not TEST_URL.rsplit("/", 1)[-1].split("?")[0].endswith("_test"):
    pytest.exit("請設定 TEST_DATABASE_URL，且資料庫名稱須以 _test 結尾", returncode=2)
os.environ["DATABASE_URL"] = TEST_URL
os.environ.setdefault("JWT_SECRET", "test-secret-only-for-pytest-0123456789")
import tempfile  # noqa: E402
os.environ["STORAGE_DIR"] = tempfile.mkdtemp(prefix="ff-test-storage-")
os.environ["GEMINI_API_KEY"] = ""      # 測試不呼叫真的 Gemini
os.environ["SLIDES_ENABLED"] = "false"     # 投影片擷取預設關閉，需要的測試自行開啟
os.environ["BURNED_SUBTITLES_ENABLED"] = "false"   # 畫面字幕擷取預設關閉，需要的測試自行開啟
# 主機 .env 可能已啟用 YouTube 上傳；測試一律從關閉開始，需要時由 fixture 開啟
os.environ["YOUTUBE_UPLOAD_ENABLED"] = "false"
os.environ["YOUTUBE_CLIENT_ID"] = ""
os.environ["YOUTUBE_CLIENT_SECRET"] = ""
os.environ["YOUTUBE_TOKEN_KEY"] = ""          # 正式站 .env 設了加密金鑰；需要時由測試自行設定
os.environ["SMTP_HOST"] = ""                # 測試不寄真信（用 monkeypatch 模擬）
os.environ["VIDEO_DONE_EMAILS"] = ""        # 正式站 .env 可能設了影片完成通知信
os.environ["DAILY_QUESTION_LIMIT"] = "5"    # 測試以 5 題驗證上限邏輯（與正式站的設定無關）
os.environ["DEMO_COURSE_ID"] = "0"         # 正式站 .env 可能開了展示模式
os.environ["PRACTICE_DATABASE_URL"] = TEST_URL   # SQL 練習沙盒在測試資料庫裡建暫時 schema（一律 ROLLBACK）

from fastapi.testclient import TestClient  # noqa: E402

from app.db import pool  # noqa: E402
from app.main import app  # noqa: E402
from app.security import hash_password  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        pool.wait()
        yield c


@pytest.fixture(autouse=True)
def clean_db(client):
    with pool.connection() as conn:
        conn.execute("TRUNCATE users, login_attempts RESTART IDENTITY CASCADE")
    yield


@pytest.fixture
def make_user():
    def _make(email, password="password123", role="student", name="測試者", active=True):
        with pool.connection() as conn:
            return conn.execute(
                "INSERT INTO users (name, email, password_hash, role, is_active) VALUES (%s,%s,%s,%s,%s) RETURNING user_id",
                (name, email, hash_password(password), role, active),
            ).fetchone()[0]
    return _make


@pytest.fixture
def auth(client, make_user):
    """建立指定角色的帳號並回傳 Authorization header。"""
    def _auth(email, role="student", **kw):
        make_user(email, role=role, **kw)
        r = client.post("/api/auth/login", json={"email": email, "password": "password123", "role": role})
        return {"Authorization": f"Bearer {r.json()['access_token']}"}
    return _auth


@pytest.fixture
def sql():
    def _sql(query, params=()):
        with pool.connection() as conn:
            cur = conn.execute(query, params)
            return cur.fetchall() if cur.description else None
    return _sql
