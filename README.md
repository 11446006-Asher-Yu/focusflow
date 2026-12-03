# FocusFlow（個人實作版）

課程影片 AI 問答與時間點回溯系統。教師上傳課程影片，系統自動轉成逐字稿、切段並向量化；學生用網頁或 LINE Bot 提問，系統回答並附上可跳轉的影片時間點，找不到依據時明確拒答。

依據學長姐「FocusFlow AI」系統手冊的需求，由本人從零實作（資料庫管理課期末作業）。

> 開發中。目前完成：專案骨架、資料庫綱要草稿。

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
db/         schema.sql（資料庫綱要）
docs/       設計文件（資料庫設計與 ERD）
```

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

4. 驗證：開啟 http://localhost:5173，頁面顯示「後端：ok／資料庫：up」。

金鑰只放在 `backend/.env`，不提交到 GitHub。
