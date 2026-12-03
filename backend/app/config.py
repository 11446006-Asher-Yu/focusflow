"""環境設定：一律從環境變數或 .env 讀取，金鑰不寫進程式碼。"""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql://focusflow:focusflow@localhost:5432/focusflow"
    jwt_secret: str = "change-me"
    cors_origins: str = "http://localhost:5173"

    # 業務上限（手冊的預設值，可由環境變數調整）
    daily_question_limit: int = 5
    question_max_chars: int = 50
    max_upload_mb: int = 500

    # 外部服務（之後的步驟才會用到）
    gemini_api_key: str = ""
    line_channel_secret: str = ""
    line_channel_access_token: str = ""


settings = Settings()
