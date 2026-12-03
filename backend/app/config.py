"""環境設定：一律從環境變數或 .env 讀取，金鑰不寫進程式碼。"""
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# 不論從哪個目錄啟動，都讀 backend/.env
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql://focusflow:focusflow@localhost:5432/focusflow"
    jwt_secret: str = "change-me"
    jwt_expire_minutes: int = 480          # 登入憑證有效期限（手冊 NFR-02：由設定控制）
    cors_origins: str = "http://localhost:5173"

    # 業務上限（手冊的預設值，可由環境變數調整）
    daily_question_limit: int = 5
    question_max_chars: int = 50
    max_upload_mb: int = 500

    # 登入鎖定（手冊 FR-02：15 分鐘內失敗 5 次，鎖定 15 分鐘）
    login_max_failures: int = 5
    login_window_minutes: int = 15
    login_lock_minutes: int = 15

    # 外部服務（之後的步驟才會用到）
    gemini_api_key: str = ""
    line_channel_secret: str = ""
    line_channel_access_token: str = ""


settings = Settings()
