# FocusFlow（個人實作版）資料庫設計 v0.17

> 狀態：v0.1 經使用者同意「照草稿先走」；v0.2 已在 PostgreSQL 16.15＋pgvector 0.6.0 實際建立；v0.3 加上影片檔雜湊唯一；v0.4 加上影片語言與片段語言；v0.5 加上密碼版本與「需修改初始密碼」；v0.6 加上 LINE 對話起點與課程綁定碼；v0.7 加上 YouTube 上傳狀態（等待／上傳中／已上傳／失敗、可否重試）與頻道憑證表 youtube_credentials（2026-12-03）；v0.8 加上問題回報 feedbacks 與截圖 feedback_attachments（2026-12-04）；v0.9 加上待刪除的 YouTube 影片 youtube_deletions，youtube_credentials 記錄授權權限（2026-12-04）；v0.10 批次項目加上 pending（等待上傳）與上傳時間、批次記錄影片語言（2026-12-04）；v0.11 YouTube 影片編號唯一、提問記錄 token 數、每日次數不含快取命中（2026-12-04）；v0.12 片段與引用加上來源（逐字稿／投影片）、影片記錄投影片擷取結果（2026-12-04）；v0.13 教 AI 學弟 teach_sessions／teach_turns／teach_sources（2026-12-10）；v0.14 SQL 實作練習 practice_sets／practice_problems／practice_attempts（2026-12-10）；v0.15 影片逐字稿來源（字幕檔／字幕軌／畫面字幕／語音辨識）與教師上傳的字幕檔（2026-12-12）；v0.16 教 AI 學弟老師出題 teach_assignments、notifications 新增 teach_assignment 類型（2026-12-12）；v0.17 課程練習區設定 courses.practice_areas、觀念測驗 quiz_questions／quiz_attempts（2026-12-12）；v0.18 貨幣系統 wallets／coin_transactions／reward_rules／shop_items／shop_item_assets／user_items、交流信箱 peer_questions／peer_answers，notifications 新增 coins、peer 類型（2026-12-13，規劃見 [`currency-plan.md`](currency-plan.md)）；v0.19 帳本加商品名稱快照 `coin_transactions.item_title`、可刪除商品、家具商品圖片與工作室擺放（2026-12-13）；v0.20 本週展覽的按讚 artwork_likes 與留言 artwork_comments，notifications 新增 exhibit 類型（2026-12-13）；v0.21 通知可刪除 `notifications.dismissed_at`（標記刪除，2026-12-14）。SQL 在 [`../db/schema.sql`](../db/schema.sql)，對既有資料庫的變更放在 [`../db/migrations/`](../db/migrations/)。
> 依據：學長姐系統手冊第 8 章（MongoDB 21 個集合，PDF p.180–232），範圍為方案 C。

## ERD

```mermaid
erDiagram
    users ||--o| password_resets : "重設密碼"
    users ||--o| line_accounts : "綁定 LINE"
    users ||--o{ line_bind_tokens : "綁定碼"
    users ||--o{ courses : "授課 teacher_id"
    users ||--o{ enrollments : "修課 student_id"
    courses ||--o{ enrollments : ""
    users ||--o{ videos : "上傳 uploaded_by"
    courses ||--o{ course_videos : ""
    videos ||--o{ course_videos : "掛載 N:M"
    videos ||--o| youtube_uploads : "自動上傳"
    users ||--o{ youtube_credentials : "連線頻道（最多一筆）"
    users |o--o{ youtube_deletions : "要求刪除（影片已刪，不連 videos）"
    users ||--o{ feedbacks : "回報問題"
    feedbacks ||--o{ feedback_attachments : "截圖（最多 3 張）"
    courses ||--o{ video_batches : ""
    video_batches ||--|{ video_batch_items : ""
    videos |o--o{ video_batch_items : ""
    videos ||--o{ segments : "切段＋向量"
    users ||--o{ video_views : ""
    videos ||--o{ video_views : "觀看"
    users ||--o{ conversations : ""
    users ||--o| wallets : "錢包（v0.18）"
    users ||--o{ coin_transactions : "帳本（只新增）"
    coin_transactions |o--o| coin_transactions : "反向更正 reverses_txn_id"
    shop_items |o--o{ coin_transactions : "購買、退款"
    courses |o--o{ reward_rules : "課程覆寫（NULL＝全站）"
    courses |o--o{ shop_items : "課程商品（NULL＝全站）"
    shop_items ||--o| shop_item_assets : "CG 圖片"
    users ||--o{ user_items : "收藏"
    shop_items ||--o{ user_items : ""
    courses ||--o{ peer_questions : "交流信箱"
    users ||--o{ peer_questions : "提問"
    peer_questions ||--o{ peer_answers : "回答"
    users ||--o{ peer_answers : "回答者"
    peer_questions |o--o| peer_answers : "採納 accepted_answer_id"
    courses ||--o{ conversations : ""
    conversations |o--o{ questions : "網頁多輪"
    users ||--o{ questions : "提問"
    courses ||--o{ questions : ""
    questions ||--o{ question_sources : "引用"
    segments |o--o{ question_sources : "快照來源"
    courses ||--o{ faqs : "快取"
    users ||--o{ notifications : "收件"
    users ||--o{ usage_logs : ""
    line_accounts }o--o| courses : "目前提問課程"
    users ||--o{ teach_sessions : "教 AI 學弟"
    courses ||--o{ teach_sessions : ""
    courses ||--o{ teach_assignments : "老師出題（v0.16）"
    teach_assignments |o--o{ teach_sessions : "回答哪一題（SET NULL）"
    courses ||--o{ practice_sets : "SQL 練習"
    courses ||--o{ quiz_questions : "觀念測驗（v0.17）"
    videos |o--o{ quiz_questions : "對應時間點（SET NULL）"
    quiz_questions ||--o{ quiz_attempts : "作答"
    users ||--o{ quiz_attempts : ""

    users {
        bigint user_id PK
        varchar email UK
        text password_hash
        varchar role "student/teacher/admin"
        boolean is_active
    }
    login_attempts {
        varchar email PK
        int failed_count
        timestamptz window_start
        timestamptz locked_until
    }
    courses {
        bigint course_id PK
        bigint teacher_id FK
        varchar title
        varchar status "draft/published/archived"
        varchar_array practice_areas "sql/quiz（v0.17）"
    }
    teach_assignments {
        bigint assignment_id PK
        bigint course_id FK
        varchar topic
        timestamptz due_at "NULL＝不截止"
        timestamptz closed_at
    }
    quiz_questions {
        bigint question_id PK
        bigint course_id FK
        varchar qtype "choice/truefalse/fill/short"
        jsonb options
        smallint correct_option
        text_array accepted_answers
        numeric numeric_answer
        numeric tolerance
        varchar reference_answer
        varchar status "draft/published"
    }
    quiz_attempts {
        bigint attempt_id PK
        bigint question_id FK
        bigint user_id FK
        boolean is_correct
        smallint score "簡答題"
    }
    enrollments {
        bigint enrollment_id PK
        bigint course_id FK "UK(course_id, student_id)"
        bigint student_id FK
        varchar status "active/revoked"
    }
    videos {
        bigint video_id PK
        bigint uploaded_by FK
        varchar source_type "upload/youtube"
        varchar youtube_video_id
        varchar speech_language "zh/en/mixed"
        varchar status "queued/processing/completed/failed"
        int attempt_count
    }
    course_videos {
        bigint course_id PK,FK
        bigint video_id PK,FK
        int position
    }
    segments {
        bigint segment_id PK
        bigint video_id FK "UK(video_id, seq)"
        int seq
        numeric start_sec
        numeric end_sec
        text text
        varchar language "zh/en/other"
        vector embedding "768 維，HNSW cosine"
    }
    questions {
        bigint question_id PK
        bigint user_id FK
        bigint course_id FK
        bigint conversation_id FK "可為 NULL"
        varchar channel "web/line"
        varchar status "pending/answered/no_match/failed"
        boolean from_faq
    }
    question_sources {
        bigint question_id PK,FK
        smallint rank PK
        bigint segment_id FK "SET NULL"
        varchar video_title "快照"
        numeric start_sec "快照"
    }
```

完整欄位與限制見 `schema.sql`。ERD 只列主要欄位。

## 對照手冊：取捨

| 手冊（MongoDB 集合） | 本設計 | 改動原因 |
|---|---|---|
| users（內嵌 avatar、passwordReset、LINE 欄位、LINE 對話歷史） | `users`＋`password_resets`＋`line_accounts`（各 1:0..1） | 可選的子文件拆成獨立表，users 不會有一堆 NULL 欄位 |
| courses.videoIds[]＋videos.courseId（兩條關聯） | 只留 `course_videos`（N:M，含排序） | 消除兩條關聯並存的重複；權限一律經由 course_videos 判斷 |
| enrollments.watchedVideoIds[]、progress | `video_views`＋檢視表 `v_course_progress` | 陣列拆表；進度是衍生資料，改用查詢計算，避免不一致 |
| videos.processing、youtubeUpload 子文件 | 處理狀態攤平在 `videos`；YouTube 上傳另開 `youtube_uploads` | 每支影片都有處理狀態；只有部分影片有 YouTube 上傳 |
| videobatches.items[]、status | `video_batches`＋`video_batch_items` | 陣列拆表；批次狀態不另存，每次查詢由各項目的上傳結果與 `videos.status` 推導（creating／processing／completed／partial／failed），影片重試或刪除後批次狀態自動跟著變。建立批次時先為每個檔案建立一列 pending，逐檔上傳後改成 uploaded／duplicate／failed，已成功的項目不會因後面的檔案失敗而回滾（v0.10） |
| video_segments_text（以字串對應影片、chunkId 不唯一） | `segments`，FK 指向 videos，`UNIQUE(video_id, seq)` | 補上真正的外鍵與唯一性 |
| questions＋conversations＋messages（三者部分重複） | `conversations`＋`questions`（一列＝一問一答）＋`question_sources` | 網頁與 LINE 共用 questions，每日上限可直接計數；引用改為子表 |
| users 內的登入失敗次數與鎖定時間 | 獨立的 `login_attempts`（以 email 為主鍵，與 users 無外鍵） | 手冊規定以「同一 Email」累計，Email 不存在也要計；放在 users 做不到，且可避免從回應差異得知 Email 是否已註冊（v0.2） |
| videos.fileHash 只用來比對 | `videos.file_hash` 部分唯一索引（`WHERE file_hash IS NOT NULL`） | 同一個檔案只處理一次；重複上傳改為把既有影片掛到課程，兩人同時上傳也不會建出兩筆（v0.3） |
| 手冊只處理中文 | `videos.speech_language`（老師上傳時選）、`segments.language`（依片段文字判斷） | 支援英文授課與中英混合授課；影片實際出現哪些語言由 segments 彙總，不在 videos 重複存一份（v0.4） |
| JWT 本身無法撤銷，改密碼後舊憑證會有效到過期 | `users.password_changed_at`（簽進憑證當密碼版本）、`users.must_change_password` | 改密碼後其他裝置立即登出，不需要另建黑名單表；CSV 匯入建立的帳號提醒學生改掉學號密碼（v0.5） |
| feedbacks（內嵌 attachments[] 清單）＋feedbackattachments，分三步寫入、未使用交易 | `feedbacks`＋`feedback_attachments`（1:0..3，截圖存 BYTEA） | 附件清單由子表外鍵表示，不必回填陣列；回報與截圖在同一個交易內寫入，任何一張不合格整筆不留。截圖與回報分表，列表查詢不載入影像（同手冊理由）（v0.8） |
| 刪除影片時在同一段程式依序清快取、刪片段、刪影片、移除各課程的引用，最後呼叫 YouTube（失敗只記錄） | 一個交易內：清快取 → 寫入 `youtube_deletions` → `DELETE videos`（片段、掛載、觀看紀錄、通知由外鍵 CASCADE 一起刪）；提交後由 worker 刪 YouTube 影片 | 外鍵讓「刪影片時一起刪什麼、保留什麼」寫在資料庫裡：`question_sources` 不設外鍵（快照）、`usage_logs` 不連影片，提問與使用紀錄自然保留。遠端刪除用待辦表（outbox）而不是在交易裡呼叫 API：交易回滾不會留下已刪的遠端影片，YouTube 暫時失敗也不會讓影片刪不掉，失敗的列可重試（v0.9） |
| faqs、line_bind_tokens、notifications、usage_logs | 大致保留 | TTL 改為排程刪除；notifications.courseIds[] 簡化為單一 course_id |
| video_segments_parent、video_segments_video、clips、avatars、shortscripts、shortassets | **不做** | 超出方案 C 或屬於驗證支線 |

共 **44 張表＋3 個檢視表**（v0.18；新增 8 張表與核對用檢視表 `v_wallet_audit`，另含工作室與校園的 `studio_rooms`、`studio_artwork`、`campus_presence`）。

## 尚未拍板 / 需要確認

1. ~~**向量維度**~~：已確定 768。Gemini API 文件說明 `gemini-embedding-2` 支援 `output_dimensionality=768`（官方建議值之一）並自動正規化，可建 HNSW 索引；手冊的 3072 維超過 pgvector `vector` 型別的 HNSW 上限。
2. **課程刪除**（使用者決定，2026-12-04）：有提問紀錄的課程禁止刪除（`questions.course_id` 用 RESTRICT，應用層先檢查、資料庫再擋一次），改用「封存」；手冊是連提問紀錄一起刪。可刪除時在同一交易內：鎖住課程 → 刪除只在這門課的影片（同刪除影片，系統上傳的 YouTube 影片寫入 `youtube_deletions`）→ `DELETE courses`，修課、掛載、對話、快取、批次、綁定碼、通知由外鍵 CASCADE 刪除，`line_accounts.active_course_id` 與 `usage_logs.course_id` 為 SET NULL。
3. **刪除對話**（使用者決定，2026-12-04）：學生刪除自己的網頁對話時，同一交易內先 `DELETE questions WHERE conversation_id = …`（`question_sources` CASCADE），再刪 `conversations`——真的刪除，不是隱藏，教師端的最近提問與統計會跟著減少；常見問題快取 `faqs` 存的是答案副本，不受影響。`questions.conversation_id` 的外鍵仍維持 SET NULL，所以刪對話的規則由應用層明確執行；有回答產生中（pending）的問題時拒絕刪除。LINE 提問沒有對話串，改以「本人＋課程＋channel = 'line'」整批刪除（使用者決定，2026-12-04），先取與建立提問相同的 advisory lock；`usage_logs` 的 ask 事件只存 question_id 與管道、不含文字，保留作次數統計。
4. **LINE 多輪對話**：手冊把 LINE 最近幾輪對話存在 users 裡；本設計改成直接從 questions 撈該生 channel='line'、同一門課、`line_accounts.context_since` 之後的最近幾筆。切換課程時只要把 context_since 改成現在，就等於清空對話紀錄，不必刪資料（v0.6）。綁定碼只存 SHA-256。
5. **同一課程不得重複加入同一支 YouTube 影片**：跨兩張表，無法只用 UNIQUE 表達，先由應用層檢查。
6. **updated_at**：先由應用程式更新，要不要改用觸發程序（trigger）自動維護待定。
7. **YouTube refresh token 加密後存在 `youtube_credentials`**（使用者決定，2026-12-04）：以 Fernet（AES-128-CBC＋HMAC-SHA256）加密，欄位存「`fernet:`＋密文」，金鑰 `YOUTUBE_TOKEN_KEY` 只放在主機 `.env`，資料庫與備份檔外流時無法單獨使用。沒有前綴的舊明文仍可讀取，`python -m app.cli encrypt-youtube-token` 轉成密文；金鑰遺失或不符時視為未連線、需重新授權。整個系統只有一筆（`CHECK (credential_id = 1)`），API 回應不會帶出。
8. **YouTube 上傳重試**：送出影片檔之前失敗才標記可重試；送出途中或之後失敗標記不可重試，避免重複上傳，需先到 YouTube Studio 確認。主機重啟時卡在「上傳中」的工作一律改成失敗、不可重試。最多 3 次。
9. **問題回報**（未拍板（candidate））：截圖存在資料庫的 BYTEA（同手冊存 Buffer），備份時一起帶走；量大時再改存檔案系統。每人每天最多 10 筆（`FEEDBACK_DAILY_LIMIT`，手冊沒有規定）。處理狀態四種之間可任意切換，手冊沒有規定轉換規則；狀態變更不另發通知，回報者在「回報問題」頁看到狀態與管理員備註。
10. **忘記密碼驗證碼**：`password_resets` 一位使用者最多一筆（主鍵＝user_id），重新申請時覆寫並把錯誤次數歸零；`requested_at` 同時用來限制 60 秒內不重寄（`ON CONFLICT … DO UPDATE … WHERE requested_at <= now() - 60 秒`，不成立就不寄信）。驗證碼以伺服器金鑰做 HMAC-SHA256 後才存，6 位數無法從資料庫離線反推。過期的列沒有自動清除（未拍板（candidate）：數量極少，下次申請會覆寫）。
11. **影片掛載與刪除**（手冊 FR-11）：解除掛載只刪 `course_videos` 一列，但影片至少要留在一門課（手冊 Course－Video 1..*），所以先 `SELECT … FOR UPDATE` 鎖住影片列再計數，兩門課同時解除最後兩個掛載時第二個會等第一個提交，不會把影片變成孤兒。刪除影片限上傳者或管理員（未拍板（candidate）：掛載這支影片的其他教師只能解除掛載）。系統上傳的 YouTube 影片（`source_type = 'upload'`）刪除時一併刪除遠端影片；手冊是改成「私人」，本實作依使用者決定直接刪除（未拍板（candidate））。
12. **批次上傳**（手冊 FR-09）：手冊用一個請求送出所有檔案，本實作受 nginx 單一請求 520 MB 限制改為逐檔上傳，因此 `video_batch_items` 多一個 `pending` 狀態。瀏覽器中途關閉時項目會停在 pending；沒有另外的排程去改狀態，而是查詢時把「建立超過 2 小時仍 pending」推導為失敗（未拍板（candidate））。同一項目被重複送出時，用 `UPDATE … WHERE upload_status = 'pending'` 只寫入第一次的結果；影片本身由 `file_hash` 唯一索引防止重複。
13. **YouTube 連結與 token 紀錄**（v0.11）：`videos.youtube_video_id` 由系統自動上傳與教師附的連結共用，加上部分唯一索引後同一支 YouTube 影片只對應一支影片，「同課程不重複加入」由 `course_videos` 主鍵自然保證。是不是系統自己上傳的，由有沒有 `youtube_uploads` 紀錄判斷（不另加欄位），刪除影片時只刪系統上傳的那支。`questions.prompt_tokens／output_tokens` 記錄生成回答的用量，快取命中與失敗為 NULL；每日次數只算 `status <> 'failed' AND NOT from_faq`（檢視表 `v_daily_question_count` 同步修改，未拍板（candidate））。
14. **投影片片段**（v0.12）：投影片文字和逐字稿放在同一張 `segments`，以 `source`（speech／slide）區分，共用同一套向量檢索，問答時一起排序；`seq` 接在逐字稿後面，所以 `UNIQUE (video_id, seq)` 不變。引用快照 `question_sources.source` 記錄當下來源。`videos.slides_status`：NULL＝尚未擷取、done、none（畫面沒有投影片文字）、failed（不影響影片完成）。重新辨識語音會清掉投影片片段並重新擷取；「擷取投影片文字」只重做投影片片段、保留逐字稿，且不重複通知學生（以 `completed_at` 判斷是否第一次完成）。
15. **教 AI 學弟**（v0.13）：一次練習一列 `teach_sessions`，對話逐句存 `teach_turns`（主鍵 session_id＋seq，學生與學弟交替），評分依據是開始練習時檢索到的片段快照 `teach_sources`（同 `question_sources`，影片之後被刪也還能顯示引用）。分數與回饋直接存在練習列（`feedback` JSONB 的每一項用 `used` 指向快照的 rank）。學生自己決定是否交給老師：`shared_at` 不為 NULL 教師才看得到，CHECK 限制只有完成的練習能交。AI 回應失敗時不寫入任何回合（先呼叫 AI、再在同一個交易寫入學生與學弟兩句，並檢查回合數沒被別的視窗改過）。建議主題快取在 `courses.teach_topics`，和常見問題快取一起在影片內容改變時清除。
16. **SQL 實作練習**（v0.14）：`practice_sets.kind` 預留給其他課程的練習類型（目前只有 sql）。題目的標準答案驗證過才能上架，以 CHECK `(status = 'draft' OR answer_checked_at IS NOT NULL)` 在資料庫層保證；修改建表 SQL 時重新執行所有標準答案，失敗的清除 `answer_checked_at` 並下架。學生的 SQL 不在正式資料庫執行，而是在 `PRACTICE_DATABASE_URL` 指向的練習資料庫：每次開新連線與交易、建隨機 schema、查詢包成子查詢並用 extended protocol 送出（只能單一 SELECT）、statement_timeout 3 秒、最後一律 ROLLBACK。`practice_attempts` 記錄每次提交（含 SQL 原文與是否答對），答對與否以「欄位數＋每列的值」比對，不比欄位名稱。
17. **逐字稿來源**（v0.15）：處理影片時依序找字幕，找到可用的就不做語音辨識：教師上傳的字幕檔（`videos.subtitle_path`，.srt／.vtt，存在影片目錄、檔名為影片雜湊）→ 影片檔內的文字字幕軌（ffprobe 找 subrip／mov_text／ass／webvtt，依影片語言挑）→ 燒在畫面上的字幕（擷取畫面下方 30%，每秒一張、最多 1800 張，Gemini 辨識；先抽 8 張，至少 3 張有字才繼續）→ 都沒有才用 Whisper。字幕要至少 3 句、20 個字才算可用，簡體一律轉繁體。來源記在 `videos.transcript_source`（speech／track／file／burned）；`transcript_mode`＝speech 時教師指定一律語音辨識。字幕失敗只記錄、改做語音辨識，不讓影片處理失敗。每秒一張與上限 1800 張為暫定值（未拍板（candidate））。YouTube 播放器上的 CC 字幕不在上傳的影片檔裡，系統不從 YouTube 下載（違反 YouTube 服務條款）。
18. **教 AI 學弟老師出題**（v0.16）：`teach_assignments` 一列一題（主題、說明、截止時間 `due_at`、關閉時間 `closed_at`）；學生作答仍是一列 `teach_sessions`，以 `assignment_id` 指回題目。回答老師出的題目時，練習結束在同一個 UPDATE 裡設定 `shared_at`（自動交給老師，學生開始前會被提醒、不能收回）。可重做：教師看每人最高分（`max(score_total)`）與次數；「遲交」不另存，以第一次完成時間 `min(finished_at) > due_at` 查詢時推導。刪除題目時練習保留（`ON DELETE SET NULL`），已交的仍看得到。出題與「提醒還沒做的學生」寫入 `notifications`（type＝teach_assignment）：出題通知 `dedupe_key` 為題目編號（同一題每人一則），提醒則帶時間戳（每按一次都發）。截止日以台灣時間當天 23:59:59 存成 timestamptz。
19. **練習區設定與觀念測驗**（v0.17）：`courses.practice_areas` 用陣列存開啟的練習區，CHECK `practice_areas <@ ARRAY['sql','quiz']` 限制只能是這兩種（陣列而非兩個布林欄位：之後多一種練習區只要改 CHECK）。遷移時已有 SQL 題組的課程自動開啟 sql；之後建立第一個題組或題目也會自動開啟對應練習區。觀念測驗不沿用 `practice_sets`（它的 `schema_sql` 是 SQL 練習專用、NOT NULL），另開 `quiz_questions`：四種題型的標準答案放在各自的欄位，每種題型一條 CHECK 保證該填的有填（例如單選題 `correct_option` 必須小於選項數）；計算題用 `numeric_answer`＋`tolerance` 比對誤差。標準答案不傳給還沒作答的學生（API 層移除欄位）。`quiz_attempts` 每次作答一列，簡答題另存 AI 分數、評語與 token 數；簡答題每題每人每天最多 5 次（`QUIZ_SHORT_DAILY`，未拍板（candidate））。教師試作答會批改但不寫入。
20. **貨幣系統與交流信箱**（v0.18，規劃與數值見 [`currency-plan.md`](currency-plan.md)）：帳本 `coin_transactions` 只新增不修改（觸發程序擋 UPDATE／DELETE），更正一律寫一筆反向紀錄並以 `reverses_txn_id` 指回原紀錄（部分唯一索引：每筆最多被更正一次）。`UNIQUE (user_id, source_type, source_ref)` 讓同一件事只發一次、網路重送不重複扣款；教師發放以前端產生的請求編號當 `source_ref`。`wallets.balance` 是帳本加總的快取，每次變動先 `SELECT … FOR UPDATE` 鎖錢包再寫帳本，`CHECK (balance >= 0)` 保證不透支，檢視表 `v_wallet_audit` 列出餘額與帳本不符的帳號（正常應為空）。獎勵預設值寫在程式（`backend/app/coins.py`），`reward_rules` 只存覆寫：`course_id` 為 NULL 是管理員改的全站值，有值是教師改的課程值，`UNIQUE NULLS NOT DISTINCT (course_id, source_type)` 讓全站值也只有一列（PostgreSQL 15 起支援）。**不設每日上限**（使用者決定，2026-12-13：不限制學習次數），`daily_cap` 預設 NULL，教師需要時可替自己課程設定。發獎包在 SAVEPOINT 裡，出錯只回滾獎勵、不影響影片觀看或提問紀錄。交流信箱的採納以 `peer_questions.accepted_answer_id` 表示，CHECK 保證「已解決」與「有採納的回答」同時成立，觸發程序檢查採納的回答屬於同一題、不是提問者自己寫的、未被隱藏；同一對同學每天只發一次採納獎勵（防串通互刷），回答被教師隱藏時扣回採納與推薦獎勵。帳本的使用者外鍵用 RESTRICT，有交易紀錄的帳號不能被實際刪除（目前系統也沒有刪除帳號的功能）。
21. **刪除商品與家具擺放**（v0.19）：刪除商品時，先對每位擁有者寫一筆退款（反向紀錄），再刪除商品。`coin_transactions.item_id` 的外鍵是 `ON DELETE SET NULL`，所以帳本的觸發程序只放行一種 UPDATE：`item_id` 由有值變 NULL、其他欄位完全不變（以 `to_jsonb(NEW) - 'item_id' = to_jsonb(OLD) - 'item_id'` 比對）；商品名稱在寫入時就存進 `item_title`，商品刪除後紀錄仍看得出買了什麼。CG 與家具商品要先上傳圖片才能上架。工作室版面（`studio_rooms.layout` JSONB）新增 `kind = 'item'` 的物件，以 `item` 指向商品；儲存時略過自己沒擁有的商品，讀取時也濾掉已退款或已刪除的家具。
22. **展覽按讚與留言**（v0.20）：`artwork_likes` 以 `(artwork_id, user_id)` 為主鍵，同一人對同一件作品只能按一次讚；按讚數與留言數在查詢時以子查詢計算，不另存欄位。`artwork_comments` 的內容以 CHECK 限制 1～200 字；作品刪除時兩張表都 `ON DELETE CASCADE`。留言者本人與作品擁有者可以直接刪除留言；管理員則以 `hidden_at`／`hidden_by` 隱藏，保留紀錄、可以恢復。只有參加展覽中的作品可以按讚與留言；有人留言時通知作品擁有者（`notifications.type = 'exhibit'`）。
23. **刪除通知採標記刪除**（v0.21）：使用者刪除通知時只設定 `dismissed_at`，不刪除資料列。原因是 `(recipient_id, dedupe_key)` 的唯一索引負責「同一事件只通知一次」，實體刪除會讓這筆防重複紀錄消失，之後同一事件可能再通知一次。通知清單與未讀數都加上 `dismissed_at IS NULL`，並以部分索引 `idx_notifications_visible` 支援；刪除時一併標為已讀，未讀數才不會算到看不見的通知。
