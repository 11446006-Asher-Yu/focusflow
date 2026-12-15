# FocusFlow 貨幣系統規劃書

> 狀態：草稿，2026-12-13。使用者已決定的事項標「已決定」；所有數值（獎勵、上限、價格）與其餘設計標「未拍板（candidate）」，確認後再定案。
>
> 實作狀態（2026-12-13）：資料庫（遷移 020）、後端 API、四種賺取來源、商店、收藏、教師與管理員後台、交流信箱、學生介面都已完成並有自動測試。家具、服裝、角色動畫、新地圖這四類商品目前只記錄「已解鎖」，要等網頁版與 Unity 版放上對應素材（以 `asset_key` 對應）才會出現在工作室、人物與地圖裡；CG 與劇情買了就能看。
>
> 相關文件：[`db-design.md`](db-design.md)（資料庫設計，本系統為 v0.18）、[`gamification-plan.md`](gamification-plan.md)（遊戲化規劃）。本規劃書獨立一份，第十節說明兩者如何銜接。

## 一、目標與範圍

讓學生透過**學習行為**取得貨幣「學分幣」（名稱未拍板（candidate）），再用學分幣**解鎖個人化資源**。貨幣只用來解鎖外觀與內容，不影響成績、測驗分數或課程權限。

| 項目 | 內容 | 狀態 |
|---|---|---|
| 賺取 | 看完影片、問 AI 問題、教 AI 學弟（小傅）、在交流信箱回答同學問題 | 已決定（交流信箱為本規劃新增的功能） |
| 花用 | 角色動畫、角色 CG 圖、角色劇情、家具、新地圖 | 已決定 |
| 教師權限 | 調整獎勵數值、手動發放或扣回貨幣、上架商品 | 已決定 |
| 規劃書位置 | `docs/currency-plan.md`，進 GitHub | 已決定 |
| 實作範圍 | 本規劃書的全部功能都要實作，不分「上線前／上線後」 | 已決定 |

**設計原則**

1. **伺服器說了算**：獎勵只由後端在「學習紀錄成功寫入」的同一個交易裡發放，前端無法自己加錢。
2. **帳本不可改**：每一筆增減都是一列交易紀錄，只新增、不修改、不刪除；更正用一筆反向紀錄。
3. **不重複、不透支**：資料庫的唯一鍵保證同一件事只領一次獎；CHECK 限制保證餘額不會變負數。
4. **不鼓勵刷分**：同一件事只發一次、每種獎勵有品質門檻（不設每日上限，學習次數不受限制），獎勵對象是「有學到」而不是「點很多次」。

## 二、名詞

| 名詞 | 說明 |
|---|---|
| 錢包 | 每位學生一個，存目前餘額（`wallets`） |
| 交易紀錄（帳本） | 每次增減一列，記錄原因、來源、金額與交易後餘額（`coin_transactions`） |
| 獎勵規則 | 每種賺取方式的金額、門檻、選用的每日上限（預設不限）；可依課程覆寫（`reward_rules`） |
| 商品 | 可購買的資源（`shop_items`） |
| 收藏 | 學生已擁有的商品（`user_items`） |
| 交流信箱 | 同課同學互相提問與回答的地方（`peer_questions`、`peer_answers`） |

## 三、賺取規則

所有數值為**未拍板（candidate）**，教師可在自己的課程覆寫（見第六節）。

**不設每日上限**（已決定，2026-12-13）：學習次數不受限制，學得越多拿得越多。防刷改靠「同一件事只發一次」與品質門檻，不靠數量上限。`reward_rules.daily_cap` 欄位保留、預設 NULL（不限）；教師若發現自己課程有人刷分，可以替該課程設定上限（以台灣日期 `Asia/Taipei` 計算）。

| 來源 | 發放時機（後端判定） | 金額 | 每日上限 | 防刷條件 |
|---|---|---|---|---|
| 看完影片 | `video_views.completed_at` 第一次從 NULL 變成有值的那一刻 | 10 | 不限 | 每支影片每人只領一次；開啟到完成的經過時間至少為影片長度 `videos.duration_sec` 的 50%，否則照常標記完成但不發獎（見第八節） |
| 問 AI 問題 | `questions.status` 變成 `answered` | 2 | 不限（提問本身原有的每日次數限制是控制 AI 費用，與貨幣無關，維持不變） | 不含 `from_faq`（快取命中）、`no_match`、`failed`；同一天同一門課問題文字完全相同只算一次 |
| 教 AI 學弟 | `teach_sessions.status` 變成 `finished` | 總分 60–79：15；80 以上：25；60 以下：5 | 不限 | 同一主題同一天只算分數最高的一次（補差額，不重複發）；老師出的題目第一次完成另加 10 |
| 老師驗收答對（校園地圖） | 教完小傅後，在教學館對話裡答對老師的驗收題（`teach_check`） | 5 | 不限 | 只限自己 3 天內完成的教學練習、同一門課；只算練習結束後這題的第一次作答（答錯後重答不發）；同一次練習只發一次 |
| 交流信箱：回答被採納 | 提問者把回答標為「已解決」 | 15 | 不限 | 不能採納自己的回答；同一對同學每天最多互相採納 1 次（防兩人串通互刷，不限制回答其他同學）；回答被教師隱藏時扣回 |
| 交流信箱：教師推薦 | 教師把回答標為「推薦」 | 10 | 不限 | 每則回答只能推薦一次 |
| 教師手動發放 | 教師在課程後台發放，必須填原因 | 教師輸入 | 單次最多 500 | 只能發給自己課程中狀態為 active 的學生 |

**不發獎的情況**：教師與管理員的操作（本來就不記觀看）、已停用帳號、已取消修課（`enrollments.status = 'revoked'`）的課程、課程未發布。

**上線前的舊紀錄**：不補發（未拍板（candidate））。理由是舊紀錄沒有經過防刷條件，補發會讓早期使用者一開始就有大量貨幣。

## 四、商品與花用

### 商品種類

| 種類 `item_type` | 內容 | 解鎖後的效果 | 資產來源 |
|---|---|---|---|
| `animation` | 角色動畫，例如揮手、跳躍、坐下 | 在角色頁可選用，校園地圖與工作室播放 | 前端內建動畫，以 `asset_key` 對應 |
| `cg` | 角色 CG 圖 | 收藏頁可檢視、可設為工作室畫框內容 | 教師上傳圖片，存 `shop_item_assets` |
| `story` | 角色劇情章節 | 在對話中可觸發該段劇情 | 劇情內容以 JSONB 存在商品（同 `story.js` 的格式） |
| `furniture` | 家具 | 工作室「家具與顏色」面板出現該家具 | 前端內建家具，以 `asset_key` 對應 `FURNITURE` |
| `map` | 新地圖 | 校園地圖多一個可前往的地點 | 前端內建場景，以 `asset_key` 對應 |
| `outfit` | 服裝、配件、顏色 | 角色編輯器可選用 | 前端內建，以 `asset_key` 對應 |

**現有內容維持免費**（未拍板（candidate））：目前的 6 種家具、3 種牆面與地板、現有服裝與動畫都屬於「起始組合」，不需購買，避免已經佈置好的工作室突然失效。之後新增的內容才放上商店。

### 建議價格（未拍板（candidate））

| 種類 | 價格 | 約需多少學習量 |
|---|---|---|
| 家具 | 30–80 | 看 3–8 支影片 |
| 服裝、配件 | 60–100 | |
| 角色動畫 | 120 | 約一週正常學習 |
| 角色 CG 圖 | 150 | |
| 角色劇情章節 | 200 | |
| 新地圖 | 500 | 約一個月持續學習 |

### 購買規則

- 每件商品每人只能擁有一次（全部是「解鎖」，不是消耗品）。
- 價格以購買當下為準，寫進交易紀錄；之後調價不影響已購買的人。
- 商品下架（`retired`）後已擁有的人照常可用，新的人買不到。
- 退款：只有教師或管理員能退，寫一筆反向交易並移除收藏（未拍板（candidate）：學生不能自己退）。

## 五、資料庫設計

新增 **8 張表＋1 個檢視表**，放在遷移檔 `db/migrations/020_currency.sql`，同步更新 `db/schema.sql` 與 `db-design.md`（升為 v0.18）。

### ERD

```mermaid
erDiagram
    users ||--o| wallets : "錢包"
    users ||--o{ coin_transactions : "交易"
    users |o--o{ coin_transactions : "操作者 actor_id"
    courses |o--o{ coin_transactions : "來源課程"
    shop_items |o--o{ coin_transactions : "購買／退款"
    courses |o--o{ reward_rules : "課程覆寫（NULL＝全站預設）"
    courses |o--o{ shop_items : "課程限定商品（NULL＝全站）"
    users ||--o{ shop_items : "上架者 created_by"
    shop_items ||--o| shop_item_assets : "CG 圖片"
    users ||--o{ user_items : "收藏"
    shop_items ||--o{ user_items : ""
    coin_transactions |o--o| user_items : "取得來源"
    courses ||--o{ peer_questions : "交流信箱"
    users ||--o{ peer_questions : "提問"
    peer_questions ||--o{ peer_answers : "回答"
    users ||--o{ peer_answers : "回答者"

    wallets {
        bigint user_id PK,FK
        bigint balance "CHECK >= 0"
        bigint lifetime_earned
        timestamptz updated_at
    }
    coin_transactions {
        bigint txn_id PK
        bigint user_id FK
        int amount "正＝收入，負＝支出，不為 0"
        varchar source_type
        varchar source_ref "UK(user_id, source_type, source_ref)"
        bigint course_id FK
        bigint item_id FK
        bigint actor_id FK "教師操作時"
        varchar reason
        bigint balance_after
        bigint reverses_txn_id FK "反向紀錄指向原紀錄"
        timestamptz created_at
    }
    reward_rules {
        bigint rule_id PK
        bigint course_id FK "NULL＝全站預設"
        varchar source_type "UK(course_id, source_type)"
        int amount
        int daily_cap
        jsonb params "門檻等"
        boolean enabled
        bigint updated_by FK
    }
    shop_items {
        bigint item_id PK
        varchar item_type
        varchar asset_key
        varchar title
        int price "CHECK > 0"
        bigint course_id FK "NULL＝全站"
        varchar status "draft/published/retired"
        jsonb content "劇情內容等"
        bigint created_by FK
    }
    shop_item_assets {
        bigint item_id PK,FK
        bytea image
        varchar mime_type
    }
    user_items {
        bigint user_id PK,FK
        bigint item_id PK,FK
        bigint txn_id FK "NULL＝教師贈送且免費"
        timestamptz acquired_at
    }
    peer_questions {
        bigint peer_question_id PK
        bigint course_id FK
        bigint asker_id FK
        bigint video_id FK "可選，SET NULL"
        numeric start_sec "可選"
        varchar title
        text body
        varchar status "open/resolved/hidden"
        bigint accepted_answer_id FK
    }
    peer_answers {
        bigint answer_id PK
        bigint peer_question_id FK
        bigint author_id FK
        text body
        timestamptz recommended_at "教師推薦"
        timestamptz hidden_at "教師隱藏"
    }
```

### 各表重點

**`wallets`**（每人 0..1 列，第一次有交易時建立）
- `balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0)`：資料庫層保證不透支。
- `lifetime_earned`：累計收入，給排行或成就使用，扣回時不減（未拍板（candidate））。
- 餘額是帳本的快取：每次寫交易時同一個交易更新，另有檢視表核對（見下）。

**`coin_transactions`**（帳本）
- `amount INT NOT NULL CHECK (amount <> 0)`。
- `source_type` 的 CHECK 清單：`video_complete`、`ask`、`teach`、`teach_assignment_bonus`、`teach_check`、`peer_accepted`、`peer_recommended`、`purchase`、`refund`、`teacher_grant`、`teacher_revoke`、`reward_reversal`。
- **防重複領獎**：`UNIQUE (user_id, source_type, source_ref)`。`source_ref` 是來源事件的識別字串，例如看影片是 `video:{video_id}`、問 AI 是 `question:{question_id}`、教學弟是 `teach:{session_id}`。「同主題同日只算最高分」的做法：發放金額＝該次分數對應的金額－同一天同一主題已領的金額，結果小於等於 0 就不寫入，所以重做拿到更高分時只補差額。教師手動發放用前端產生的一次性編號，避免按兩下發兩次。
- `balance_after`：交易後餘額，方便查歷史，也用來核對。
- `reverses_txn_id`：扣回、退款時指向原紀錄；部分唯一索引 `UNIQUE (reverses_txn_id) WHERE reverses_txn_id IS NOT NULL` 保證同一筆只能被反轉一次。
- 只新增不修改：應用帳號對這張表只有 `INSERT, SELECT` 權限（`REVOKE UPDATE, DELETE`），並以觸發程序擋下 UPDATE／DELETE（雙重保險）。
- 外鍵：`user_id` 為 `ON DELETE RESTRICT`（有交易紀錄的帳號不能直接刪，比照 `questions`）；`course_id`、`item_id` 為 `SET NULL`（課程或商品刪除後紀錄保留）。
- 索引：`(user_id, created_at DESC)` 給個人紀錄頁；`(user_id, source_type, created_at)` 給教師設定的每日上限計算；`(course_id, created_at DESC)` 給教師後台。

**`reward_rules`**
- `UNIQUE NULLS NOT DISTINCT (course_id, source_type)`（PostgreSQL 15 以上支援，本專案是 16）：每門課每種來源最多一條，全站預設也只能一條。
- 生效規則：先找該課程的規則，沒有就用全站預設（`course_id IS NULL`）。
- `params JSONB`：放各來源特有的門檻，例如教學弟的分數級距 `{"tiers":[[80,25],[60,15],[0,5]]}`、看影片的最低觀看比例 `{"min_watch_ratio":0.5}`。
- 修改紀錄：`updated_by`、`updated_at`；歷史版本不另存（未拍板（candidate）），已發出的獎勵金額已記在帳本。

**`shop_items`**
- `item_type` CHECK 六種；`(item_type, asset_key)` 唯一（同一個資產不重複上架）。
- 上架檢查：`status = 'published'` 時 `price > 0`，`cg` 類必須有 `shop_item_assets`，`story` 類 `content` 必須通過格式檢查（應用層）。
- `course_id`：NULL 為全站商品（管理員上架）；有值為課程限定商品（該課教師上架，只有修課學生買得到）。

**`shop_item_assets`**：CG 圖片存 BYTEA（同 `studio_artwork` 與 `feedback_attachments` 的做法），列表查詢不載入圖片；上傳時轉成 WebP、限制 2 MB。

**`user_items`**：主鍵 `(user_id, item_id)` 保證一件商品只擁有一次。

**`peer_questions`／`peer_answers`**（交流信箱）
- 只有同一門課 active 的學生與該課教師看得到。
- `accepted_answer_id` 只能指向同一題的回答、且作者不是提問者（應用層檢查＋觸發程序）。
- 教師隱藏：設定 `hidden_at`，已發的獎勵寫一筆 `reward_reversal` 扣回。

**檢視表 `v_wallet_audit`**：比對每人 `wallets.balance` 與 `SUM(coin_transactions.amount)`，不一致的列就是錯誤；排程每天檢查一次，有問題寄信給管理員。

### 交易流程（以 SQL 表示）

**發放獎勵**（在原本的學習紀錄交易裡一起執行）

```sql
-- 1. 原本的動作，例如標記影片看完（completed_now 為真才繼續）
UPDATE video_views SET completed_at = now()
 WHERE student_id = $1 AND video_id = $2 AND completed_at IS NULL;
-- 2. 查生效規則與今日已領金額
SELECT ... FROM reward_rules WHERE source_type = 'video_complete'
   AND (course_id = $3 OR course_id IS NULL) ORDER BY course_id NULLS LAST LIMIT 1;
SELECT COALESCE(SUM(amount), 0) FROM coin_transactions
 WHERE user_id = $1 AND source_type = 'video_complete'
   AND created_at >= (今天台灣 0 點);
-- 3. 鎖錢包、寫帳本（衝突＝已領過，什麼都不做）
INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT DO NOTHING;
SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE;
INSERT INTO coin_transactions (user_id, amount, source_type, source_ref, course_id, balance_after)
VALUES ($1, $amount, 'video_complete', 'video:' || $2, $3, $balance + $amount)
ON CONFLICT (user_id, source_type, source_ref) DO NOTHING RETURNING txn_id;
-- 4. 有寫入才更新餘額
UPDATE wallets SET balance = balance + $amount, lifetime_earned = lifetime_earned + $amount,
       updated_at = now() WHERE user_id = $1;
```

先鎖錢包再寫入，同一個學生同時開兩個分頁也不會重複領獎；課程有設定每日上限時，在鎖住錢包後才計算今日已領金額，所以也不會超過上限。獎勵失敗不會讓原本的學習紀錄失敗（未拍板（candidate）：獎勵包在 SAVEPOINT 裡，出錯只回滾獎勵部分並記錄錯誤）。

**購買商品**（單一交易）

```sql
SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE;
SELECT price, status, course_id FROM shop_items WHERE item_id = $2 FOR SHARE;
-- 檢查：已發布、課程限定時有修課、尚未擁有、餘額足夠
INSERT INTO coin_transactions (user_id, amount, source_type, source_ref, item_id, balance_after)
VALUES ($1, -$price, 'purchase', 'item:' || $2, $2, $balance - $price) RETURNING txn_id;
INSERT INTO user_items (user_id, item_id, txn_id) VALUES ($1, $2, $txn_id);
UPDATE wallets SET balance = balance - $price, updated_at = now() WHERE user_id = $1;
```

`user_items` 主鍵與帳本的唯一鍵都會擋下重複購買；`balance >= 0` 的 CHECK 是最後一道防線。

**教師扣回**：扣回金額不能超過目前餘額（未拍板（candidate）：不足時只扣到 0，並在紀錄的 `reason` 註明實扣金額），寫 `teacher_revoke`，必須填原因。

## 六、教師與管理員功能

| 功能 | 誰可以 | 範圍 |
|---|---|---|
| 調整獎勵數值 | 教師（自己的課程）、管理員（全站預設與所有課程） | 金額、每日上限、門檻、開關；改了只影響之後的獎勵 |
| 手動發放、扣回 | 教師（自己課程的 active 學生）、管理員 | 必填原因；學生會收到站內通知 |
| 查看帳本 | 教師（只看 `course_id` 是自己課程的紀錄）、管理員（全部） | 可依學生、來源、日期篩選；可匯出本課彙總數字，不匯出含個人資料的名單檔 |
| 上架商品 | 教師（課程限定商品）、管理員（全站商品） | 新增、編輯、預覽、發布、下架；CG 上傳圖片；劇情用表單編輯對話 |
| 退款 | 教師（自己上架的商品）、管理員 | 寫反向交易並移除收藏 |
| 管理交流信箱 | 教師（自己的課程） | 推薦回答、隱藏不當內容（自動扣回相關獎勵） |

教師操作全部記錄在帳本的 `actor_id`，學生可以看到「誰在什麼時候因為什麼原因」調整了自己的貨幣。

**錢包是全站共用的一個**（未拍板（candidate））：學生修多門課也只有一個餘額；每筆紀錄保留 `course_id`，所以教師仍能看自己課程發了多少。若改成每門課各自一個錢包，商品也要依課程分開，購買體驗會比較複雜。

## 七、學生端介面

| 位置 | 內容 |
|---|---|
| 頁首、校園地圖 HUD | 顯示目前餘額；獲得貨幣時跳出「＋10 看完影片」的小提示 |
| 校園地圖新地點「商店」 | 依種類分頁瀏覽商品、預覽（動畫可播放、家具可看樣子）、購買確認 |
| 收藏頁 | 已擁有的商品，可直接套用（換動畫、去工作室擺家具） |
| 交易紀錄頁 | 每一筆收入與支出、原因、交易後餘額 |
| 交流信箱 | 課程頁與校園地圖都有入口；提問可附影片時間點；回答、採納、看到教師推薦 |
| 工作室、角色編輯器 | 未擁有的家具與動畫顯示鎖頭與價格，點一下前往商店 |

**套用時的權限檢查**：儲存工作室時後端檢查 `layout.objects` 裡的每種家具都屬於起始組合或已擁有；儲存角色時檢查動畫與服裝同理。前端隱藏未擁有的選項只是方便，真正的檢查在後端。

## 八、防刷與公平性

| 風險 | 對策 |
|---|---|
| 前端直接回報「影片看完了」 | 目前 `record_view` 只要前端送 `completed=true` 就標記完成。獎勵另外要求「完成時間－首次開啟時間 ≥ 影片長度 × 50%」（未拍板（candidate））；標記完成的規則不變，只影響發不發獎。之後可加上播放心跳紀錄提高準確度 |
| 大量問無意義的 AI 問題 | 快取命中不算、同一天同題不重複算；問題字數上限本來就有 |
| 教小傅亂答拿基本分 | 60 分以下只給 5；同主題同日只算最高分一次 |
| 同學互相採納洗分 | 同一對同學每日最多互相採納 1 次；不能採納自己；教師可隱藏並自動扣回 |
| 開多分頁同時領獎、同時購買 | 先 `FOR UPDATE` 鎖錢包；帳本唯一鍵；餘額 CHECK |
| 網路重送造成重複 | 帳本唯一鍵讓重送變成「已領過」，回應照常成功 |
| 教師誤發 | 單次上限 500、必填原因、可扣回；全部留紀錄 |
| 帳本被改 | 應用帳號沒有 UPDATE／DELETE 權限，觸發程序再擋一次；每日核對檢視表 |

## 九、API 規劃

| 方法與路徑 | 用途 |
|---|---|
| `GET /api/wallet` | 我的餘額與今日各來源剩餘額度 |
| `GET /api/wallet/transactions?cursor=` | 我的交易紀錄（分頁） |
| `GET /api/shop/items?type=` | 商品列表（含是否已擁有） |
| `POST /api/shop/items/{id}/purchase` | 購買（請求帶一次性編號防重送） |
| `GET /api/me/items` | 我購買的商品 |
| `GET/POST /api/courses/{id}/peer-questions` | 交流信箱列表、提問 |
| `POST /api/peer-questions/{id}/answers` | 回答 |
| `POST /api/peer-questions/{id}/accept` | 採納回答 |
| `GET/PUT /api/courses/{id}/reward-rules` | 教師：查看與調整本課獎勵 |
| `POST /api/courses/{id}/coins/grant`、`/revoke` | 教師：手動發放、扣回 |
| `GET /api/courses/{id}/coins/transactions` | 教師：本課帳本 |
| `POST/PUT /api/shop/items`、`POST /api/shop/items/{id}/publish` | 教師、管理員：上架與編輯商品 |
| `POST /api/shop/transactions/{id}/refund` | 教師、管理員：退款 |
| `POST /api/peer-answers/{id}/recommend`、`/hide` | 教師：推薦、隱藏回答 |

既有的 `record_view`、提問、教學弟結束等路由，在原本的交易裡呼叫共用的 `award(cur, user_id, source_type, source_ref, course_id, …)`，回應多帶一個 `reward` 欄位（`null` 或 `{amount, source_type, balance}`），前端用它跳出獲得提示。

## 十、與遊戲化規劃的銜接

- [`gamification-plan.md`](gamification-plan.md) 的「個人布置用章節取得的固定獎勵挑選擺設」改由本系統提供：章節完成可以發一筆貨幣（新增 `source_type = 'chapter_complete'`），或直接把指定商品放進收藏（`user_items.txn_id` 為 NULL）。
- 劇情：遊戲化規劃的主線劇情維持免費；商店的「角色劇情」是額外的支線章節，不影響主線進度。
- 新地圖：對應遊戲化規劃的「課程場景」。教學用的場景依修課權限開放、不收費；商店販售的是純探索、裝飾性質的地點（未拍板（candidate））。
- 另一個工作階段正在製作 Unity 版地圖。商品的 `asset_key` 同時對應網頁版與 Unity 版的資產，兩邊都要能用同一份收藏判斷是否解鎖。

## 十一、實作順序

全部功能都要實作，以下是建議的實作順序（彼此有相依關係），不是分期上線。

1. **資料庫**：`020_currency.sql`（8 張表、檢視表、權限、觸發程序、全站預設獎勵規則種子資料），更新 `schema.sql` 與 `db-design.md`。
2. **核心後端**：共用的 `award()` 與購買、扣回、退款函式；錢包與交易紀錄 API。
3. **接上四種賺取來源**：看影片、問 AI、教學弟、交流信箱（含交流信箱本身的提問與回答功能）。
4. **商店與收藏**：商品 API、購買、收藏；工作室與角色儲存時檢查擁有權。
5. **教師與管理員後台**：獎勵規則、手動發放扣回、帳本查詢、商品上架（含 CG 上傳、劇情編輯）、交流信箱管理。
6. **學生介面**：餘額顯示與獲得提示、商店、收藏、交易紀錄、交流信箱、鎖頭提示。
7. **內容**：準備第一批商品（家具、動畫、服裝、CG、劇情章節、地圖），設定價格。
8. **驗收**：見第十二節。

## 十二、驗收與測試

**自動測試（pytest）**

- 同一支影片完成兩次只發一次；觀看時間不足只標記完成、不發獎。
- 預設不限次數：同一天看 20 支不同影片都有獎勵；課程設定每日上限時，超過上限不再發，跨過台灣午夜重新計算（以 UTC 16:00 前後各一筆測試）。
- 兩個連線同時購買最後一筆錢能買的兩件商品：只有一件成功，餘額不為負。
- 重送購買請求：第二次回傳「已擁有」，不重複扣款。
- 教師只能對自己課程的學生發放、扣回、查看帳本；跨課操作回 403。
- 扣回超過餘額時只扣到 0；退款後收藏移除、餘額回復。
- 帳本 UPDATE／DELETE 被拒絕；`v_wallet_audit` 在正常流程後沒有不一致的列。
- 儲存工作室時放入未擁有的家具被拒絕；起始組合不受影響。
- 交流信箱：不能採納自己的回答；同一對同學第二次採納不發獎；隱藏回答自動扣回。

**手動驗收**

- 手機與電腦：獲得提示、商店購買、套用家具與動畫、交易紀錄頁。
- 教師：調整規則後下一筆獎勵依新數值；上架 CG 與劇情商品、預覽、發布、下架。

## 十三、尚未拍板（candidate）

1. 貨幣名稱（暫定「學分幣」）與圖示。
2. 第三節所有獎勵金額、門檻；第四節所有價格。
3. 現有家具、服裝、動畫列為免費起始組合。
4. 上線前的舊學習紀錄不補發。
5. 看影片的獎勵要求觀看時間達影片長度 50%。
6. 錢包全站共用一個，而不是每門課一個。
7. 扣回不足時只扣到 0。
8. 學生不能自己退款。
9. 獎勵寫入失敗時只回滾獎勵、不影響學習紀錄。
10. 獎勵規則的歷史版本不另存。
11. `lifetime_earned` 扣回時不減。
12. 商店販售的地圖只做探索、裝飾用途，教學場景不收費。
13. 交流信箱是否允許匿名提問（目前設計為實名，教師可看到提問者）。
14. 老師驗收答對給 5 學分幣、同一次練習只發一次（migration 024）。
