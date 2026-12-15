# 部署說明

正式站：https://focusflow-demo.duckdns.org

本文件不含任何真實的密碼或金鑰；實際值只存在主機的 `backend/.env`。

## 架構

全部服務跑在一台 GCP Compute Engine VM（asia-east1，Linux）：

| 元件 | 說明 | 設定檔 |
|---|---|---|
| nginx | 提供前端靜態檔（`frontend/dist`），`/api/` 轉給後端；HTTP 一律轉 HTTPS | [deploy/nginx-focusflow.conf](../deploy/nginx-focusflow.conf) |
| focusflow-api | FastAPI，uvicorn 2 個 worker，只聽 `127.0.0.1:8000` | [deploy/focusflow-api.service](../deploy/focusflow-api.service) |
| focusflow-worker | 影片處理程序（FFmpeg、Faster-Whisper、Gemini 向量化、YouTube 上傳），降低 CPU 優先權 | [deploy/focusflow-worker.service](../deploy/focusflow-worker.service) |
| PostgreSQL 16＋pgvector | 正式資料庫 `focusflow`；測試資料庫 `focusflow_test`（部署前的自動測試用） | [db/schema.sql](../db/schema.sql) |
| 憑證 | Let's Encrypt（`certbot --nginx`，自動續期） | — |
| 網域 | DuckDNS 免費子網域，指向 VM 的固定外部 IP | — |

程式放在 `/srv/focusflow`，以部署專用帳號 `focusflow-deploy` 執行；兩個服務都設定 `Restart=always`，當機會自動重啟。

nginx 設定重點：

- `client_max_body_size 520M`：影片上限 500 MB，加上表單欄位
- `/assets/` 檔名含雜湊，快取一年；`index.html` 不快取，部署後瀏覽器馬上拿到新版
- 其他路徑都回 `index.html`，交給 React Router

## 部署流程

在本機推送到 GitHub 後，於主機執行：

```bash
bash /srv/focusflow/deploy/deploy.sh
```

[deploy.sh](../deploy/deploy.sh) 依序：

1. `git pull --ff-only` 取得最新程式
2. 安裝後端套件（`requirements-worker.txt`、`requirements-dev.txt`）
3. 對 `focusflow_test` 跑完整 pytest；**任何一項失敗就停止**，正式服務不受影響
4. `npm ci`、`npm run build` 建置前端
5. 重啟 `focusflow-api`、`focusflow-worker`，確認服務啟動並呼叫 `/api/health`

### 資料庫結構變更

`deploy.sh` 不會自動改資料庫。新增 `db/migrations/NNN_*.sql` 時，需在部署**之前**手動套用到正式與測試資料庫，例如：

```bash
psql -h localhost -U focusflow -d focusflow -f db/migrations/008_feedback.sql
```

每支 migration 都同步寫進 `db/schema.sql`，新環境直接用 `schema.sql` 建立即可。

`025_video_last_opened.sql` 新增影片最後開啟時間，用於校園對話的最近觀看判斷。先套用 migration，再啟用使用此欄位的後端。舊資料依首次開啟／完成時間回填；重跑只補空值，保留新增的重看紀錄。`first_opened_at` 與 `completed_at` 保持原值，觀看獎勵的規則不變。

`026_shop_notifications.sql` 新增通知類型 `shop`：商品第一次上架時通知看得到它的學生。先套用 migration，再部署後端；沒套用就上架會因通知類型不符而失敗。

`027_wishlist_story_seen.sql` 新增 `wishlist_items`（商店的「我的收藏」願望清單）與 `user_items.story_seen_at`（角色劇情在校園地圖看完的時間）。先套用 migration，再部署後端。

### 建立教師與管理員帳號

教師、管理員不能自助註冊，由主機上的指令建立：

```bash
cd /srv/focusflow/backend
.venv/bin/python -m app.cli create-user --role teacher --email teacher@example.com --name 王老師
```

## 環境變數

複製 [backend/.env.example](../backend/.env.example) 成 `backend/.env` 後填入。標示「金鑰」的值不可提交到 GitHub。

### 基本

| 變數 | 預設 | 說明 |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL 連線字串（含密碼，金鑰） |
| `JWT_SECRET` | — | 簽發登入憑證的金鑰，也用來做驗證碼的 HMAC（金鑰；更換後所有人需重新登入） |
| `JWT_EXPIRE_MINUTES` | 480 | 登入有效時間（分鐘） |
| `CORS_ORIGINS` | `http://localhost:5173` | 允許的前端網址；正式站前後端同網域 |
| `PUBLIC_BASE_URL` | `http://localhost:5173` | 網站對外網址，用於 LINE 回覆中的影片連結、YouTube 授權回呼 |

### 使用限制

| 變數 | 預設 | 說明 |
|---|---|---|
| `DAILY_QUESTION_LIMIT` | 0 | 學生每天提問上限；0＝不限（使用者決定）。設正數時網頁與 LINE 合併計算，常見問題快取命中與失敗不計 |
| `QUESTION_MAX_CHARS` | 200 | 每題字數上限（手冊為 50，2026-12-12 放寬） |
| `MAX_UPLOAD_MB` | 500 | 影片大小上限（需配合 nginx `client_max_body_size`） |
| `LOGIN_MAX_FAILURES` | 5 | 登入失敗幾次後鎖定 |
| `LOGIN_WINDOW_MINUTES` | 15 | 計算失敗次數的時間範圍 |
| `LOGIN_LOCK_MINUTES` | 15 | 鎖定時間 |
| `FEEDBACK_DAILY_LIMIT` | 10 | 問題回報每人每天上限（未拍板 candidate） |
| `DEMO_COURSE_ID` | 0 | 展示模式：新註冊學生自動加入的課程編號，0＝關閉（未拍板 candidate） |

### AI 與影片處理

| 變數 | 預設 | 說明 |
|---|---|---|
| `GEMINI_API_KEY` | — | Gemini API 金鑰（金鑰），用於向量化與生成回答 |
| `GENERATION_MODEL` | `gemini-3.5-flash-lite` | 生成回答的模型（未拍板 candidate） |
| `EMBEDDING_MODEL` | `gemini-embedding-2` | 向量化模型 |
| `EMBEDDING_DIM` | 768 | 向量維度，需與資料表 `vector(768)` 一致 |
| `WHISPER_MODEL` | `small` | Faster-Whisper 模型大小 |
| `WHISPER_BEAM_SIZE` | 5 | 語音辨識 beam size |
| `STORAGE_DIR` | `storage` | 上傳影片、音訊、逐字稿存放位置 |
| `MODELS_DIR` | `storage/models` | Whisper 模型下載位置 |
| `SLIDES_ENABLED` | true | 是否擷取影片畫面中的投影片文字（畫面會送到 Gemini） |
| `SLIDE_MODEL` | （空白） | 讀投影片的 Gemini 模型；空白＝沿用 `GENERATION_MODEL` |
| `SLIDE_SCENE_THRESHOLD` | 0.3 | 畫面切換門檻，越小擷取越多張（未拍板 candidate） |
| `SLIDE_MAX_FRAMES` | 60 | 一支影片最多送幾張畫面，控制費用（未拍板 candidate）；實測 1 張約 1,300 token |
| `TEACH_MAX_ROUNDS` | 3 | 教 AI 學弟：學生最多解釋幾次（未拍板 candidate） |
| `TEACH_MAX_CHARS` | 600 | 教 AI 學弟：每次解釋的字數上限 |
| `PRACTICE_DATABASE_URL` | （空白） | SQL 練習的沙盒資料庫；空白＝不開放 SQL 練習。**不可指向正式資料庫**，建立方式見下方「SQL 練習資料庫」 |
| `PRACTICE_TIMEOUT_MS` | 3000 | 每條學生 SQL 的執行時間上限（未拍板 candidate） |
| `PRACTICE_RUNS_PER_MINUTE` | 30 | 每人每分鐘最多執行／提交幾次（未拍板 candidate） |

### LINE

| 變數 | 說明 |
|---|---|
| `LINE_CHANNEL_SECRET` | 驗證 Webhook 簽章（金鑰） |
| `LINE_CHANNEL_ACCESS_TOKEN` | 回覆與推播訊息（金鑰） |
| `LINE_BOT_ID` | 官方帳號 ID（例如 `@408zauec`，公開資訊），用於綁定頁的加好友連結與 QR code |

Webhook 網址設為 `https://<網域>/api/line/webhook`。Channel secret 或 access token 未設定時，管理後台的服務狀態會顯示 LINE 未設定。

### YouTube 自動上傳

| 變數 | 預設 | 說明 |
|---|---|---|
| `YOUTUBE_UPLOAD_ENABLED` | false | 是否在影片處理完成後上傳到 YouTube（不公開） |
| `YOUTUBE_CLIENT_ID` | — | Google OAuth 用戶端 ID |
| `YOUTUBE_CLIENT_SECRET` | — | Google OAuth 用戶端密鑰（金鑰） |
| `YOUTUBE_TOKEN_KEY` | — | 加密資料庫裡 YouTube refresh token 的 Fernet 金鑰（金鑰，只放主機 `.env`；空白＝存明文）。產生方式見下方 |

OAuth 用戶端的授權回呼網址需設為 `<PUBLIC_BASE_URL>/api/youtube/oauth/callback`。設定完成後，由管理員在管理後台用擁有頻道的 Google 帳號授權一次。

設定 token 加密金鑰（金鑰不會顯示在畫面上；先備份 `.env`）：

```bash
cd /srv/focusflow/backend
cp .env .env.bak-$(date +%Y%m%d%H%M%S)
echo "YOUTUBE_TOKEN_KEY=$(.venv/bin/python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')" >> .env
sudo systemctl restart focusflow-api focusflow-worker
.venv/bin/python -m app.cli encrypt-youtube-token   # 把已存在的明文 token 轉成密文
```

金鑰遺失時資料庫裡的 token 就解不開，管理員需在管理後台重新連線 YouTube；不要把金鑰放進備份或 GitHub。

### 寄信（忘記密碼）

| 變數 | 預設 | 說明 |
|---|---|---|
| `SMTP_HOST` | 空 | SMTP 主機；留空時忘記密碼回覆「暫時無法使用」 |
| `SMTP_PORT` | 587 | 連接埠 |
| `SMTP_SECURITY` | `starttls` | `starttls`、`ssl` 或 `none` |
| `SMTP_USER` | 空 | 登入帳號 |
| `SMTP_PASSWORD` | 空 | 登入密碼（金鑰）；Gmail 需使用「應用程式密碼」，不是 Gmail 登入密碼 |
| `SMTP_FROM` | 空 | 寄件者地址；Gmail 需與 `SMTP_USER` 相同 |
| `SMTP_FROM_NAME` | `FocusFlow` | 寄件者顯示名稱 |
| `VIDEO_DONE_EMAILS` | 空 | 影片處理完成或失敗時另寄 Email 通知的地址，逗號分隔；留空＝不寄（未拍板 candidate）。寄信失敗只記錄在 worker 日誌，不影響影片狀態 |

修改 `.env` 後需重啟服務：

```bash
sudo systemctl restart focusflow-api focusflow-worker
```

## 資料庫備份與還原

systemd 計時器 `focusflow-backup.timer` 每天台灣時間 03:00 執行 [`deploy/backup.sh`](../deploy/backup.sh)：

- `pg_dump -Fc` 備份正式資料庫到 `/srv/focusflow-data/backups/db/focusflow-日期-時間.dump`（權限 600）
- 寫完先用 `pg_restore --list` 確認可讀才保留；保留最近 14 天（`BACKUP_KEEP_DAYS`）
- 主機關機錯過時，開機後補跑一次（`Persistent=true`）

安裝（只需一次，檔案在 repo 的 `deploy/`）：

```bash
sudo cp /srv/focusflow/deploy/focusflow-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now focusflow-backup.timer
systemctl list-timers focusflow-backup.timer      # 查看下次執行時間
journalctl -u focusflow-backup -n 20              # 查看備份結果
```

手動備份：`bash /srv/focusflow/deploy/backup.sh`。

還原演練（不動正式資料庫）：`bash /srv/focusflow/deploy/restore-check.sh` 會把最新備份還原到暫時的資料庫 `focusflow_restore_check`，逐表比對筆數後刪除。2026-12-04 實測：24 張表筆數完全相同，片段向量與 2 個檢視表都還原成功。

真的要還原正式資料庫時（會覆蓋現有資料，先停服務；**此指令沒有在正式資料庫實測過**，還原演練用的是暫時資料庫，執行前先確認）：

```bash
sudo systemctl stop focusflow-api focusflow-worker
bash /srv/focusflow/deploy/backup.sh                         # 先備份目前狀態，以防還原錯檔
sudo -u postgres pg_restore --clean --if-exists --no-owner --role=focusflow \
     -d focusflow /srv/focusflow-data/backups/db/要還原的檔案.dump
sudo systemctl start focusflow-api focusflow-worker
```

限制（未拍板 candidate）：

- 備份和資料庫在同一顆磁碟，能防誤刪與資料損壞，**不能防整台主機或磁碟遺失**。要防這種情況需要另存到主機外（例如 Google Cloud 磁碟快照排程或 Cloud Storage，會產生少量費用，尚未設定）
- 只備份資料庫；上傳的影片檔（`/srv/focusflow-data/storage`）沒有另外備份，遺失時需重新上傳

## SQL 練習資料庫

學生在「SQL 練習」寫的 SQL 在一個獨立的資料庫執行，和正式資料庫用不同的角色與資料庫，互相看不到：

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE focusflow_practice LOGIN PASSWORD '（自行產生）' CONNECTION LIMIT 10;
CREATE DATABASE focusflow_practice OWNER focusflow_practice;
REVOKE ALL ON DATABASE focusflow_practice FROM PUBLIC;
REVOKE ALL ON DATABASE focusflow FROM focusflow_practice;
SQL
```

再把 `PRACTICE_DATABASE_URL=postgresql://focusflow_practice:密碼@localhost:5432/focusflow_practice` 寫進正式 `.env`。
每次執行都在交易裡建隨機名稱的 schema、執行後 ROLLBACK，資料庫裡平常是空的。

## 資料保存期限與清除

提問紀錄（`questions`，含引用片段 `question_sources`）、使用紀錄（`usage_logs`）、教 AI 學弟練習（`teach_sessions`）與 SQL 作答（`practice_attempts`）保存 1 年，到期由管理員手動刪除（使用者決定，2026-12-04）：

```bash
cd /srv/focusflow/backend
.venv/bin/python -m app.cli purge-old-records            # 先列出各表要刪的筆數，輸入 yes 才刪除
.venv/bin/python -m app.cli purge-old-records --days 180 # 指定其他保存天數
```

同時刪除已經沒有任何提問、且超過期限沒有更新的對話串。刪除後的資料仍會留在之前的每日備份裡，最多 14 天後隨備份輪替消失。

## 健康檢查

- `GET /api/health`：回傳後端與資料庫狀態；登入頁下方也會顯示
- 管理後台「系統服務狀態」：資料庫、影片處理 worker 是否在線、Gemini／LINE 是否設定、YouTube 是否已授權、影片佇列（排隊數、失敗數、最久排隊時間）
