# FocusFlow（個人實作版）

課程影片 AI 問答與時間點回溯系統。教師上傳課程影片，系統自動轉成逐字稿、切段並向量化；學生用網頁或 LINE Bot 提問，系統回答並附上可跳轉的影片時間點，找不到依據時明確拒答。

依據學長姐「FocusFlow AI」系統手冊的需求，由本人從零實作（資料庫管理課期末作業）。

> 開發中。目前完成：資料庫綱要 v0.3、學生註冊與三種角色登入（含登入失敗鎖定）、教師建立課程與上傳影片、修課名單、影片處理流程（逐字稿、切段、向量化）、課程問答、LINE Bot，已部署到 https://focusflow-demo.duckdns.org 。

## 技術

| 部分 | 技術 |
|---|---|
| 前端 | React + Vite |
| 後端 | Python FastAPI（參數化 SQL，不使用 ORM） |
| 資料庫 | PostgreSQL + pgvector |
| AI | Faster-Whisper（語音轉文字）、Google Gemini（向量化、生成回答） |
| 整合 | LINE Messaging API、YouTube Data API |

## 專案結構

```
backend/    FastAPI 後端
frontend/   React 前端
db/         schema.sql（資料庫綱要）、migrations/（對既有資料庫的變更）
docs/       設計文件（資料庫設計與 ERD）
deploy/     主機設定：systemd 服務、nginx、部署腳本
```

## 影片處理流程

教師上傳影片（500 MB 以內）後，影片進入 `queued`，由獨立的 worker 程序處理（`python -m app.worker`）：

1. FFmpeg 抽出 16 kHz 單聲道音訊
2. Faster-Whisper（small、CPU、int8）轉成帶時間戳的逐句文字，含中文的句子再以 OpenCC 轉為台灣正體。語言由教師上傳時選擇：
   - 中文（預設，可夾英文術語）
   - 英文
   - 中英混合（每段約 30 秒重新偵測語言，較慢）

   影片列表的「重新辨識」可以改語言（上傳時選錯），或用同一種語言套用新的辨識設定。
3. 依時間合併相鄰句子切段（每段最多 6 句、45 秒，長度上限 220：中文一字算 1、英文一個單字算 2；一句不會被切開；語言改變時另起一段，並記錄每段的語言）
4. Gemini `gemini-embedding-2` 轉成 768 維向量，存進 pgvector（HNSW 索引）
5. 狀態 `queued → processing → completed`，失敗為 `failed`，教師可重試

資料庫設計重點：worker 用 `SELECT … FOR UPDATE SKIP LOCKED` 認領影片（多個 worker 也不會重複處理），上傳或重試時用 `NOTIFY` 立即叫醒 worker；同一個檔案（SHA-256）只處理一次；逐字稿先存檔，向量化失敗時重試不必重跑語音辨識。

## 修課名單

教師在課程頁管理哪些學生能看到這門課（學生不能自行選課；課程也要「已發布」學生才看得到）：

- 用 Email 加入：學生需已有帳號（輸入完整 Email）
- 匯入 CSV：欄位 `姓名,Email,學號`，UTF-8（Excel 請另存為「CSV UTF-8」），一次最多 200 筆。格式錯誤或超過上限時整份不匯入；個別有問題的列（姓名空白、Email 錯誤、檔案內重複、教師帳號、已停用）會略過並列出原因
- 沒有帳號的學生會自動建立，**初始密碼為學號**；已有帳號的學生不會被改密碼或角色
- 移出：保留紀錄（`status = revoked`），觀看與提問紀錄不刪，之後可以再加回來；同時取消該學生 LINE 上對這門課的選擇

> 學號當初始密碼依手冊規定，但學號容易被猜到；目前只提醒學生修改，是否強制首次登入改密碼尚未決定。

## 課程問答

學生在課程頁提問（每題 50 字以內、每天 5 題，網頁與 LINE 合併計算；教師在自己的課程測試不限次數）：

1. 常見問題快取（只用於沒有對話歷史的提問）：正規化後文字相同，或問題向量相似度 ≥ 0.95，直接沿用先前的回答
2. 沒命中：只在這門課、已處理完成的影片中，以 pgvector 找出最相近的 15 個片段
3. Gemini（`gemini-3.5-flash-lite`）只根據這些片段回答，並回報實際採用的片段；回答附上影片與時間點，點擊即從該時間開始播放
4. 所有片段都沒提到時回覆「目前資料庫片段不足以回答這個問題。」；拒答與追問的回答不寫入快取
5. 影片處理完成、重新辨識或課程新增影片時，自動清除該課程的快取；教師也可手動清除

資料庫設計重點：用 `pg_advisory_xact_lock` 鎖住同一位使用者，再檢查今日次數並建立提問，同時送出兩題也不會超過上限；失敗的提問不扣次數，可重新產生；引用片段存成快照（`question_sources`），影片刪除後提問紀錄仍完整。

## LINE Bot

學生在網站「LINE 綁定」頁取得一次性綁定碼（10 分鐘有效、只能用一次），掃 QR code 或按按鈕把「綁定 XXXX-XXXX」傳給官方帳號完成綁定；從課程問答頁的「在 LINE 提問」進來，綁定後會直接選定那門課。

- 「切換課程」：列出有效修課且已發布的課程（LINE 按鈕最多 4 門），點選後再確認一次修課資格與課程是否有影片
- 選好課程後直接輸入問題：和網頁共用同一套次數限制、快取、檢索與生成；回答附影片連結（`/videos/:id?t=秒數`，未登入會先登入再回到該影片）
- 追問會帶入切換課程之後的最近幾題；切換課程或被移出名單時清空
- 「目前課程」、「說明」

webhook：`POST /api/line/webhook`，以 Channel secret 驗證 `X-Line-Signature`，先回 200、事件在背景處理；回覆憑證失效時改用推播。需要在 `backend/.env` 設定 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_BOT_ID`、`PUBLIC_BASE_URL`，並在 LINE Developers 把 Webhook URL 設成 `https://你的網域/api/line/webhook`。

worker 需要額外套件（含原生模組，建議只裝在 Linux 主機）：`pip install -r requirements-worker.txt`。

## YouTube 自動上傳

手冊 FR-08：影片處理完成後，由系統代為上傳到專題的 YouTube 頻道（不公開），之後學生看影片改用 YouTube 嵌入播放器，減輕主機頻寬。教師與學生都不需要 YouTube 帳號。

- 管理員在「管理後台」按「連線 YouTube」，用擁有頻道的 Google 帳號同意一次授權；refresh token 只存在伺服器資料庫
- 影片處理完成後自動排入上傳；課程頁每支影片會顯示 YouTube 狀態（等待上傳／上傳中／已上傳／失敗）
- 失敗時：送出檔案之前失敗可以按「重試上傳」（最多 3 次）；送出途中或之後失敗不開放重試，請先到 YouTube Studio 確認是否已有這支影片
- 上傳後會讀回實際隱私狀態；如果 YouTube 把影片設成私人，網站改回播放主機上的檔案，並在課程頁提示
- 預設關閉。需要在 `backend/.env` 設定 `YOUTUBE_UPLOAD_ENABLED=true`、`YOUTUBE_CLIENT_ID`、`YOUTUBE_CLIENT_SECRET`、`PUBLIC_BASE_URL`，並在 Google Cloud 的 OAuth 用戶端（網頁應用程式）加入重新導向 URI `https://你的網域/api/youtube/oauth/callback`
- YouTube Data API 每個專案每天的上傳次數有限，超過時會標記失敗，隔天可重試

## 通知與儀表板

手冊 FR-18、FR-19、UC-09。

- **站內通知**：頂部列顯示未讀數（每分鐘更新）；通知中心可標記單筆或全部已讀。影片處理完成時通知上傳的教師；管理員可發系統公告給所有啟用中的學生
- **學習進度**：學生在課程頁看影片清單與自己的觀看狀態；看到影片的 90% 或播完就算看完（YouTube 嵌入播放器透過 postMessage 回報進度）
- **學生儀表板**：每門課的看完比例、本週提問數、最近的提問
- **教師儀表板**：每門課的修課人數、平均看完比例、近 7 天提問與無法回答的題數、學生最近的提問（不顯示姓名）；課程頁另有每支影片的觀看人數、近 14 天提問長條圖、最近無法回答的問題
- **管理後台**：全站統計、系統服務狀態（資料庫、影片處理程式、Gemini、LINE、YouTube、影片佇列）、近期事件、使用者管理（姓名、角色、啟用狀態；不能停用自己）、系統公告

## 問題回報

手冊 FR-23、UC-06 步驟 6、UC-09 步驟 5。

- **提交**：學生與教師從頂部列「回報問題」進入，填分類、影響程度、描述（2000 字內），可附最多 3 張截圖（JPEG／PNG／WebP，每張 10 MiB）。後端檢查檔案實際內容，不相信副檔名；任何一張不合格整筆拒絕。發生問題的頁面自動帶入
- **處理**：管理後台「問題回報」依狀態篩選（待處理、處理中、已解決、已關閉），展開看描述與截圖，更新狀態與備註；回報者在自己的回報列表看到狀態與管理員備註
- **權限**：截圖只有回報者本人與管理員讀得到；管理員不提交回報
- 每人每天最多 10 筆（`FEEDBACK_DAILY_LIMIT`，未拍板 candidate）

## 展示模式（未拍板 candidate）

手冊 FR-07 規定學生不能自行選課、沒有邀請碼。為了讓期末展示現場掃 QR code 的人能實際試用，另加一個**預設關閉**的設定：

- `.env` 設 `DEMO_COURSE_ID=<課程編號>` 並重啟 API：之後**新註冊**的學生自動加入這門課（以課程教師名義指派）。課程必須已發布，否則略過
- 展示結束後改回 `DEMO_COURSE_ID=0` 並重啟；已加入的學生由教師在修課名單撤銷
- 不新增資料表或欄位；現場用的 QR code 與一頁說明在 `docs/demo/`，展示腳本與演練清單見 `docs/demo/rehearsal.md`

## 本機開發

需要：Python 3.12 以上、Node.js 20.19 以上、PostgreSQL 16 以上並安裝 pgvector、FFmpeg。

1. 建立資料庫並匯入綱要

   ```bash
   createdb focusflow
   psql -d focusflow -f db/schema.sql
   ```

2. 後端

   ```bash
   cd backend
   python -m venv .venv
   .venv/Scripts/activate        # macOS / Linux：source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env          # 填入資料庫連線與金鑰
   uvicorn app.main:app --reload --port 8000
   ```

3. 前端

   ```bash
   cd frontend
   npm install
   npm run dev                   # http://localhost:5173，/api 會轉給後端
   ```

4. 驗證：開啟 http://localhost:5173，登入頁下方顯示「後端：ok／資料庫：up」。

## 帳號

- 學生：在 `/register` 自行註冊。
- 教師、管理員：不開放自助註冊，由管理員在主機上建立（密碼會以不顯示的方式詢問）：

  ```bash
  cd backend
  python -m app.cli create-user --role teacher --email teacher@example.com --name 王老師
  ```

- 管理員入口：`/admin`。
- 個人資料（點右上角姓名）：改姓名不需密碼；改 Email 或密碼要輸入目前密碼（輸錯會計入登入失敗次數）。改密碼後其他裝置的登入立即失效。
- 教師用 CSV 匯入建立的帳號（初始密碼為學號），登入後會看到修改密碼的提醒，改過才消失（只提醒、不強制）。
- 登入失敗：同一 Email 15 分鐘內失敗 5 次即鎖定 15 分鐘（可在 `.env` 調整）。
- 忘記密碼（手冊 FR-03、UC-06 替代流程）：登入頁「忘記密碼？」輸入 Email，系統寄出 6 位數驗證碼（10 分鐘內有效、錯誤 5 次失效、1 分鐘內不重寄）；Email 不存在也回覆相同訊息。重設成功後舊的登入全部失效，並解除登入鎖定。驗證碼只存 HMAC 雜湊。
  需要在 `.env` 設定 SMTP（見 `.env.example`）；沒設定時頁面會顯示「暫時無法使用」。

## 測試

後端測試需要一個名稱以 `_test` 結尾的 PostgreSQL 資料庫（測試會清空資料表）：

```bash
cd backend
pip install -r requirements-dev.txt
TEST_DATABASE_URL=postgresql://使用者:密碼@localhost:5432/focusflow_test pytest -q
```

金鑰只放在 `backend/.env`，不提交到 GitHub。
