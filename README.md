# FocusFlow（個人實作版）

課程影片 AI 問答與時間點回溯系統。教師上傳課程影片，系統自動轉成逐字稿、切段並向量化；學生用網頁或 LINE Bot 提問，系統只根據影片內容回答，並附上可跳轉的影片時間點，找不到依據時明確拒答。

依據學長姐「FocusFlow AI」系統手冊的需求，由本人從零實作（國立臺北商業大學「資料庫管理」期末專題）。手冊原本使用 MongoDB，本實作改寫為**關聯式資料庫（PostgreSQL＋pgvector）**，資料庫設計與取捨見 [docs/db-design.md](docs/db-design.md)。

- **正式站**：https://focusflow-demo.duckdns.org
- **LINE 官方帳號**：@408zauec

<img src="docs/demo/qr-website.png" alt="網站 QR code" width="140"> <img src="docs/demo/qr-line.png" alt="LINE 加好友 QR code" width="140">

## 文件

| 文件 | 內容 |
|---|---|
| [docs/db-design.md](docs/db-design.md) | ERD、對照手冊 MongoDB 集合的取捨、尚未拍板的設計決定 |
| [db/schema.sql](db/schema.sql) | 完整資料庫綱要（24 張表＋2 個檢視表） |
| [db/migrations/](db/migrations/) | 每一版對既有資料庫的變更（002～011） |
| [docs/requirements.md](docs/requirements.md) | 手冊 FR-01～FR-23 逐項完成狀態、與手冊不同之處、未拍板項目 |
| [docs/deployment.md](docs/deployment.md) | 正式環境架構、部署流程、環境變數 |
| [docs/demo/](docs/demo/) | 期末展示用 QR code、一頁說明、展示腳本與演練清單 |

## 完成範圍

手冊 23 項功能性需求：**完成 22 項、部分完成 1 項、未做 3 項**（未做的是 FR-20～FR-22 短影音，屬手冊的可選模組）。非功能性需求 12 項：落實 7 項、部分落實 5 項（缺每月用量配額、備份另存主機外等）。逐項說明與和手冊不同之處見 [docs/requirements.md](docs/requirements.md)。

| 範圍 | 狀態 |
|---|---|
| 帳號：註冊、三種角色登入與失敗鎖定、管理員入口分流、個人資料與改密碼、忘記密碼（FR-01～FR-04） | 完成；FR-03 頭像未做 |
| 課程與修課名單：建立／發布／封存／刪除課程、Email 加入、CSV 匯入、撤銷、存取授權（FR-05～FR-07） | 完成（有學生提問紀錄的課程不能刪除，改用封存） |
| 影片：上傳、語音轉文字、切段、向量化、處理狀態與重試、YouTube 自動上傳（FR-08、FR-10） | FR-10 完成（完成通知發給修課學生與上傳的教師）；FR-08 完成（YouTube 連結改為「上傳原檔＋附連結」，見需求對照） |
| 影片掛載、解除掛載與刪除（FR-11） | 完成（刪除時一併刪除 YouTube 影片） |
| 批次上傳（FR-09） | 完成（改為逐檔上傳，見需求對照） |
| 觀看紀錄與學習進度（FR-12） | 完成 |
| 網頁多輪問答、來源引用與時間點跳轉、拒答、常見問題快取（FR-13～FR-16） | 完成 |
| LINE 綁定與提問（FR-17） | 完成 |
| 站內通知、系統公告、三種角色的儀表板與管理後台（FR-18、FR-19） | 完成 |
| 問題回報與處理（FR-23） | 完成 |
| **教 AI 學弟**（手冊沒有，差異化功能） | 完成：學生向 AI 學弟解釋主題，依課程影片評分並附時間點；學生決定是否交給老師 |
| **SQL 實作練習區**（手冊沒有，差異化功能） | 完成：AI 依課程影片出題草稿、教師驗證後上架；學生的 SQL 在獨立沙盒執行並自動批改 |
| 短影音腳本、成品審核、短影音牆（FR-20～FR-22） | 不在本實作範圍（手冊標示為可選功能） |

## 系統架構

```mermaid
flowchart LR
    S[學生／教師／管理員<br>瀏覽器] -->|HTTPS| N[nginx<br>前端靜態檔＋/api 轉發]
    L[LINE 使用者] --> LP[LINE 平台] -->|Webhook| N
    N --> A[FastAPI<br>uvicorn ×2]
    A <-->|參數化 SQL| D[(PostgreSQL 16<br>＋pgvector)]
    W[影片處理 worker<br>FFmpeg＋Faster-Whisper] <-->|LISTEN／NOTIFY<br>SKIP LOCKED| D
    W -->|向量化| G[Gemini API]
    A -->|生成回答| G
    W -->|不公開上傳| Y[YouTube Data API]
    A -->|驗證碼信| M[Gmail SMTP]
    A -->|回覆、推播| LP
```

全部跑在一台 GCP VM（asia-east1）。API 與 worker 是兩個 systemd 服務，透過資料庫溝通：上傳或重試時 `NOTIFY` 叫醒 worker，worker 用 `SELECT … FOR UPDATE SKIP LOCKED` 認領影片。

## 技術

| 部分 | 技術 |
|---|---|
| 前端 | React 19＋Vite 8（React Router 7） |
| 後端 | Python 3.12、FastAPI、psycopg 3（**參數化 SQL，不使用 ORM**） |
| 資料庫 | PostgreSQL 16＋pgvector（HNSW 索引、768 維向量） |
| AI | Faster-Whisper small（語音轉文字，CPU int8）、Gemini `gemini-embedding-2`（向量化）、Gemini `gemini-3.5-flash-lite`（生成回答） |
| 整合 | LINE Messaging API、YouTube Data API v3（OAuth）、Gmail SMTP |
| 部署 | GCP Compute Engine、nginx、systemd、Let's Encrypt、DuckDNS |
| 測試 | pytest（176 項，連真實 PostgreSQL 測試資料庫） |

## 專案結構

```
backend/
  app/
    routers/     API（auth、courses、enrollments、videos、questions、line、youtube、
                 notifications、stats、admin、feedback、password_reset）
    pipeline/    語音轉文字、切段、向量化
    worker.py    影片處理程序（取工作、更新狀態、YouTube 上傳執行緒）
    qa.py        問答（檢索、生成、快取）
    line/        LINE Bot
    youtube.py、notify.py、mailer.py   YouTube 上傳、站內通知、寄信
    cli.py       建立教師／管理員帳號
  tests/         pytest
frontend/src/    React 頁面（pages/）、API 呼叫、共用樣式
db/              schema.sql、migrations/
docs/            資料庫設計、需求對照、部署、展示材料
deploy/          systemd 服務、nginx 設定、部署與每日備份腳本
```

## 資料庫設計重點

完整說明見 [docs/db-design.md](docs/db-design.md)。這裡列出各功能用到的關聯式資料庫技巧：

| 功能 | 做法 |
|---|---|
| 影片排程 | `SELECT … FOR UPDATE SKIP LOCKED` 認領工作，多個 worker 不會重複處理；`LISTEN／NOTIFY` 即時叫醒 |
| 重複上傳 | `videos.file_hash`（SHA-256）部分唯一索引，同一檔案只處理一次，兩人同時上傳也不會建出兩筆 |
| 語意搜尋 | pgvector `vector(768)`＋HNSW 索引，只在授權課程的已完成影片中找最相近的 15 段 |
| 每日提問上限（預設不限，可用設定開啟） | 開啟時以 `pg_advisory_xact_lock` 鎖住同一使用者再計數，同時送出兩題也不會超過；檢視表 `v_daily_question_count` 依台灣日期統計 |
| 學習進度 | 不存進度欄位，改用檢視表 `v_course_progress` 即時計算，避免資料不一致 |
| 冪等寫入 | 修課指派、通知、FAQ 等用 `ON CONFLICT … DO NOTHING／DO UPDATE`；通知以部分唯一索引去重 |
| 登入鎖定 | 獨立的 `login_attempts`（以 Email 為主鍵），Email 不存在也計數，不洩漏帳號是否存在 |
| 登出所有裝置 | `users.password_changed_at` 簽進 JWT 當密碼版本，改密碼後舊憑證立即失效，不需黑名單表 |
| 問題回報 | 回報與截圖在同一個交易內寫入；截圖分表存放，列表查詢不載入影像 |
| 引用快照 | `question_sources` 保存影片標題與時間點快照，影片刪除後提問紀錄仍完整 |
| 刪除影片 | 一個交易內清快取、寫入待刪除的 YouTube 影片、刪影片（片段、掛載、觀看紀錄由外鍵 CASCADE）；提交後才由 worker 呼叫 YouTube，失敗可重試 |

## 功能說明

### 影片處理流程

教師上傳影片（500 MB 以內）後，影片進入 `queued`，由獨立的 worker 程序處理：

1. FFmpeg 抽出 16 kHz 單聲道音訊
2. Faster-Whisper 轉成帶時間戳的逐句文字，含中文的句子以 OpenCC 轉為台灣正體。語言由教師上傳時選擇：中文（預設，可夾英文術語）、英文、中英混合（每段約 30 秒重新偵測語言，較慢）。影片列表的「重新辨識」可以改語言重跑
3. 依時間合併相鄰句子切段（每段最多 6 句、45 秒、長度上限 220；一句不會被切開；語言改變時另起一段）
4. 投影片文字（手冊沒有，2026-12-04 加入）：FFmpeg 在畫面切換時擷取關鍵畫面（最多 60 張），送 Gemini 判斷是不是投影片、程式碼或圖表並轉錄文字，存成標示「投影片」的片段，時間為該畫面出現到下一次切換。擷取失敗不影響影片完成，逐字稿照常可用；舊影片可在影片列表按「擷取投影片文字」補做
5. Gemini 把逐字稿與投影片片段都轉成 768 維向量，存進 pgvector；問答時一起檢索，引用時標示「投影片」
6. 狀態 `queued → processing → completed`，失敗為 `failed`，教師可重試；逐字稿先存檔，向量化失敗時重試不必重跑語音辨識

### 批次上傳

- 上傳時一次選 2～10 支影片即為批次上傳：標題取檔名、整批同一種語言，逐支上傳並顯示「第幾支／共幾支」的進度
- 不合格的檔案（格式不對、沒有聲音、超過 500 MB）記為失敗，其他照常加入課程
- 「最近的批次上傳」顯示每批的狀態（上傳中、處理中、全部完成、部分失敗、失敗）與逐支結果，處理中時自動更新；處理失敗的影片可整批重試

### 影片掛載與刪除

- **加入既有影片**：把自己其他課程的影片加到這門課，同一支影片多門課共用，不重新上傳或處理
- **移出這門課程**：只移除關聯，影片與其他課程不受影響；影片至少要留在一門課
- **刪除影片**（上傳者或管理員）：逐字稿、所有課程的掛載與觀看紀錄一起刪除，學生過去的提問紀錄保留；系統上傳的 YouTube 影片也一併刪除。YouTube 刪除失敗不影響網站上的刪除，管理後台會列出並可重試
- 加入、移出、刪除都會清除相關課程的常見問題快取

### 修課名單

教師在課程頁管理哪些學生能看到這門課（學生不能自行選課；課程也要「已發布」學生才看得到）：

- 用 Email 加入（學生需已有帳號），或匯入 CSV（`姓名,Email,學號`，UTF-8，一次最多 200 筆；格式錯誤整份不匯入，個別有問題的列略過並列出原因）
- CSV 中沒有帳號的學生自動建立，**初始密碼為學號**，登入後提醒修改
- 移出時保留紀錄（`status = revoked`），觀看與提問紀錄不刪，之後可以再加回來

### 課程問答

學生在課程頁或 LINE 提問（每題 200 字以內；每日題數預設不限，可用 `DAILY_QUESTION_LIMIT` 設定，網頁與 LINE 合併計算、直接由常見問題回覆的不計；教師在自己的課程測試不限次數）：

1. 常見問題快取（只用於沒有對話歷史的提問）：文字相同或問題向量相似度 ≥ 0.95，直接沿用先前的回答
2. 沒命中：只在這門課、已處理完成的影片中，以 pgvector 找出最相近的 15 個片段
3. Gemini 只根據這些片段回答，並回報實際採用的片段；回答附上影片與時間點，點擊即從該時間開始播放
4. 片段都沒提到時回覆「目前資料庫片段不足以回答這個問題。」；拒答與追問的回答不寫入快取
5. 影片處理完成、重新辨識或課程新增影片時，自動清除該課程的快取

### LINE Bot

學生在網站「LINE 綁定」頁取得一次性綁定碼（10 分鐘有效、只能用一次），掃 QR code 或按按鈕傳給官方帳號完成綁定。

- 「切換課程」列出有效修課且已發布的課程；選好課程後直接輸入問題，和網頁共用次數限制、快取、檢索與生成
- 回答附影片連結（未登入會先登入再回到該影片）；追問會帶入切換課程之後的最近幾題
- Webhook 以 Channel secret 驗證 `X-Line-Signature`，先回 200、事件在背景處理

### YouTube 自動上傳

影片處理完成後，由系統代為以「不公開」上傳到專題的 YouTube 頻道，學生看影片改用 YouTube 嵌入播放器，減輕主機頻寬；教師與學生都不需要 YouTube 帳號。管理員在管理後台用擁有頻道的 Google 帳號授權一次。送出檔案之前失敗才能重試（最多 3 次），送出途中或之後失敗需先到 YouTube Studio 確認，避免重複上傳。

### 通知與儀表板

- **站內通知**：頂部列顯示未讀數；影片處理完成時通知上傳的教師與已發布課程的修課學生，學生點通知直接開影片（另可設定 `VIDEO_DONE_EMAILS`，影片處理完成或失敗時寄 Email 給指定地址）；管理員可發系統公告給所有啟用中的學生
- **學習進度**：看到影片的 80% 或播完就算看完（YouTube 嵌入播放器透過 postMessage 回報進度）
- **學生儀表板**：每門課的看完比例、本週提問數、最近的提問
- **教師儀表板**：每門課的修課人數、平均看完比例、近 7 天提問與無法回答的題數、每支影片的觀看人數、近 14 天提問長條圖
- **管理後台**：全站統計、系統服務狀態、近期事件、問題回報、系統公告、使用者管理、YouTube 頻道連線

### 問題回報

學生與教師從頂部列頭像選單的「回報問題」填分類、影響程度、描述，可附最多 3 張截圖（後端檢查實際檔案格式）；管理員依狀態篩選、更新處理狀態與備註，回報者看得到處理結果。截圖只有本人與管理員讀得到。

### 帳號與安全

- 學生在 `/register` 自行註冊；教師、管理員由管理員在主機上建立：
  `python -m app.cli create-user --role teacher --email teacher@example.com --name 王老師`
- 管理員入口：`/admin`
- 登入失敗：同一 Email 15 分鐘內失敗 5 次即鎖定 15 分鐘
- 忘記密碼：寄出 6 位數驗證碼（10 分鐘內有效、錯誤 5 次失效、1 分鐘內不重寄），Email 不存在也回覆相同訊息；驗證碼只存 HMAC 雜湊
- 改密碼或重設密碼後，其他裝置的登入立即失效
- 密碼以 scrypt 雜湊；所有 SQL 都是參數化查詢；金鑰只放在主機的 `.env`，不進版本控制

### 教 AI 學弟（手冊沒有，2026-12-10 加入）

學習原理是「用自己的話教別人」：看影片覺得懂了常是錯覺，講給別人聽、被追問才會發現哪裡沒懂。

1. 學生選主題（可點系統從課程影片整理的建議主題），系統檢索這門課最相關的 8 個影片片段當評分依據
2. AI 學弟「小傅」依片段提問；學生解釋、小傅追問沒講到的重點，最多 3 輪
3. 結束後對照片段給正確性、完整性、清楚度分數，列出講對、漏掉、講錯的地方，每項都能點開影片看老師怎麼講
4. 練習預設只有自己看得到，學生按「交給老師」後教師才看得到；教師頁面顯示各主題平均分數與學生最常漏掉、講錯的重點

### SQL 實作練習區（手冊沒有，2026-12-10 加入）

每門課可以有自己的實作練習，第一種是資料庫管理的 SQL 查詢練習。

- **出題**：教師輸入練習重點（例如「JOIN 與 GROUP BY」），AI 依課程影片片段產生練習資料表與題目草稿；系統實際執行每一題的標準答案，能執行且有結果才標示「已驗證」。教師修改、驗證後逐題上架
- **作答**：學生看資料表結構與範例資料，寫 SQL 按「執行」看結果，按「提交」由系統比對結果（欄位數與每列的值，別名不同也算對；指定排序的題目會檢查順序）。答錯時顯示缺少或多出的資料列，並附上相關的上課影片片段
- **安全**：學生的 SQL 在獨立的練習資料庫執行，只能單一一條 SELECT，3 秒逾時，每次執行後一律復原；碰不到正式資料
- **教師**：看每題的作答人數、答對人數，每位學生的進度（包含還沒作答的），以及最近的錯誤寫法

### 展示模式（未拍板 candidate）

手冊 FR-07 規定學生不能自行選課。為了讓期末展示現場掃 QR code 的人能實際試用，另加一個**預設關閉**的設定 `DEMO_COURSE_ID`：設定後新註冊的學生自動加入該課程，展示結束後改回 0。

## 本機開發

需要：Python 3.12 以上、Node.js 20.19 以上、PostgreSQL 16 以上並安裝 pgvector、FFmpeg。

```bash
# 1. 資料庫
createdb focusflow
psql -d focusflow -f db/schema.sql

# 2. 後端
cd backend
python -m venv .venv
.venv/Scripts/activate              # macOS / Linux：source .venv/bin/activate
pip install -r requirements.txt     # worker 另需 requirements-worker.txt（建議在 Linux 安裝）
cp .env.example .env                # 填入資料庫連線與金鑰
uvicorn app.main:app --reload --port 8000
python -m app.worker                # 另開一個終端機：影片處理程序

# 3. 前端
cd frontend
npm install
npm run dev                         # http://localhost:5173，/api 轉給後端
```

開啟 http://localhost:5173，登入頁下方顯示「後端：ok／資料庫：up」即成功。各項外部服務（Gemini、LINE、YouTube、SMTP）沒設定時，相關功能會顯示「未設定」或「暫時無法使用」，其他功能照常運作。環境變數說明見 [docs/deployment.md](docs/deployment.md#環境變數)。

## 測試

後端測試連真實的 PostgreSQL，需要一個名稱以 `_test` 結尾的資料庫（測試會清空資料表）：

```bash
cd backend
pip install -r requirements-dev.txt
TEST_DATABASE_URL=postgresql://使用者:密碼@localhost:5432/focusflow_test pytest -q
```

部署腳本每次部署前都會先跑完整測試，失敗就停止部署。

## 開發方式說明

本專題使用 AI 程式助理（Claude Code）協助撰寫程式與文件；需求依據學長姐系統手冊，設計決定、範圍取捨與上線設定由本人確認。
