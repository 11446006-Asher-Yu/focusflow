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
    daily_question_limit: int = 0                # 0＝不限（使用者決定，2026-12-04）；設正數時只限學生、快取命中不計
    question_max_chars: int = 200                # 手冊為 50 字；使用者 2026-12-12 決定放寬到 200 字（見 requirements.md 與手冊不同之處 16）
    max_upload_mb: int = 500
    feedback_daily_limit: int = 10               # 問題回報每人每天上限（未拍板 candidate，手冊未規定）

    # 登入鎖定（手冊 FR-02：15 分鐘內失敗 5 次，鎖定 15 分鐘）
    login_max_failures: int = 5
    login_window_minutes: int = 15
    login_lock_minutes: int = 15

    # 影片處理（手冊表 7-2-3 正式環境設定）
    storage_dir: str = "storage"                 # 上傳影片存放處（相對 backend/ 或絕對路徑）
    models_dir: str = "storage/models"           # Whisper 模型下載位置
    whisper_model: str = "small"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    whisper_beam_size: int = 5
    chunk_max_chars: int = 220
    chunk_max_sentences: int = 6
    chunk_max_seconds: float = 45
    embedding_model: str = "gemini-embedding-2"
    embedding_dim: int = 768                     # 須與 segments.embedding 的 vector(768) 一致

    # 問答（手冊 FR-13～FR-16、表 7-2-5）
    generation_model: str = "gemini-3.5-flash-lite"
    # 投影片文字擷取（v0.12，使用者 2026-12-04 要求）：畫面切換時擷取關鍵畫面，送 Gemini 讀出投影片文字
    slides_enabled: bool = True
    slide_model: str = ""                        # 空白＝沿用 generation_model
    slide_scene_threshold: float = 0.3           # FFmpeg scene 分數門檻，越小擷取越多張（未拍板 candidate）
    slide_max_frames: int = 60                   # 一支影片最多送幾張畫面（控制費用，未拍板 candidate）
    slide_max_chars: int = 1500                  # 一張投影片最多保留幾個字
    # 字幕優先（v0.15，使用者 2026-12-12 要求）：燒在畫面上的字幕用 Gemini 讀畫面下方
    burned_subtitles_enabled: bool = True
    burned_interval_sec: float = 1.0             # 每隔幾秒取一張畫面（未拍板 candidate）
    burned_max_frames: int = 1800                # 一支影片最多取幾張（長影片自動放寬間隔，控制費用；未拍板 candidate）
    burned_batch_size: int = 20                  # 每次送幾張給 Gemini
    burned_crop_ratio: float = 0.3               # 只看畫面下方多少比例（字幕所在位置）
    qa_top_k: int = 15                           # 送入提示詞的片段數
    qa_history_turns: int = 3                    # 追問時帶入的前幾輪對話
    faq_similarity: float = 0.95                 # 常見問題快取的語意相似度門檻
    # 教 AI 學弟（v0.13）：輪數、字數、評分依據片段數皆為暫定值（未拍板 candidate）
    teach_max_rounds: int = 3                    # 學生最多解釋幾次，最後一次送出後自動評分
    teach_max_chars: int = 600                   # 每次解釋的字數上限
    teach_top_k: int = 8                         # 評分依據的片段數
    # SQL 練習區（v0.14）：學生的 SQL 在獨立的練習資料庫執行；空白＝不開放
    practice_database_url: str = ""
    practice_timeout_ms: int = 3000              # 每條 SQL 的執行時間上限（未拍板 candidate）
    practice_query_max_chars: int = 2000
    practice_schema_max_chars: int = 20000
    practice_runs_per_minute: int = 30           # 每人每分鐘最多執行／提交幾次（未拍板 candidate）
    quiz_short_daily: int = 5                    # 觀念測驗簡答題（AI 評分）每題每人每天最多作答幾次（未拍板 candidate）

    # 外部服務
    gemini_api_key: str = ""
    line_channel_secret: str = ""
    line_channel_access_token: str = ""
    line_bot_id: str = ""                        # 官方帳號 ID（例如 @408zauec），用來產生加好友與傳送綁定碼的連結
    public_base_url: str = "http://localhost:5173"   # 網站對外網址，LINE 回答裡的影片連結用
    line_bind_minutes: int = 10                  # 綁定碼有效時間（手冊 UC-05）
    # 寄信（忘記密碼驗證碼，手冊 SMTP）；SMTP_HOST 或 SMTP_FROM 留空時忘記密碼回覆「暫不可用」
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_security: str = "starttls"              # starttls（587）、ssl（465）或 none（僅限本機測試）
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""                          # 寄件地址，Gmail 須與 SMTP_USER 相同
    smtp_from_name: str = "FocusFlow"
    video_done_emails: str = ""                  # 影片處理完成時另寄 Email 的地址，逗號分隔；空白＝不寄（未拍板 candidate）
    youtube_upload_enabled: bool = False         # 手冊：YOUTUBE_UPLOAD_ENABLED，預設關閉
    youtube_client_id: str = ""                  # Google OAuth 用戶端（網頁應用程式）
    youtube_client_secret: str = ""
    youtube_privacy_status: str = "unlisted"     # 不公開：可嵌入播放，不會出現在搜尋與頻道頁
    youtube_max_attempts: int = 3
    youtube_token_key: str = ""                  # 加密 refresh token 的 Fernet 金鑰（只放主機 .env；空＝存明文）

    # 展示用（未拍板 candidate；手冊 FR-07 規定學生不能自行選課）：設定後，新註冊的學生自動加入這門課，
    # 讓現場掃 QR code 的人能實際試用。課程必須存在且已發布；0 或留空即關閉，展示結束後應改回 0。
    demo_course_id: int = 0                      # 0 = 關閉


settings = Settings()

BACKEND_DIR = ENV_FILE.parent


def resolve_path(p: str) -> Path:
    """相對路徑一律以 backend/ 為基準。"""
    path = Path(p)
    return path if path.is_absolute() else BACKEND_DIR / path
