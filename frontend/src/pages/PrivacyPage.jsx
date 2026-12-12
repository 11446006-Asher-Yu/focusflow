import { Link } from 'react-router-dom'

const REPO = 'https://github.com/11446006-Asher-Yu/focusflow'

// 隱私權政策（公開頁面，不需登入）。Google OAuth 正式版要求提供。
export default function PrivacyPage() {
  return (
    <main className="doc">
      <p className="small"><Link to="/">← FocusFlow</Link></p>
      <h1>FocusFlow 隱私權政策</h1>
      <p className="muted small">最後更新：2026 年 12 月 12 日</p>

      <p>
        FocusFlow 是國立臺北商業大學「資料庫管理」課程的個人實作專案，依學長姐專題手冊從零重新實作，
        提供課程影片的 AI 問答與時間點回溯。本系統為教學展示用途，不做任何商業使用。
      </p>

      <h2>我們蒐集哪些資料</h2>
      <ul>
        <li><strong>帳號資料</strong>：姓名、Email、密碼（只儲存雜湊值，無法還原）。教師以 CSV 匯入學生時，學號只用來設定初始密碼，不另外儲存。</li>
        <li><strong>課程資料</strong>：修課名單、教師上傳的課程影片與字幕檔、影片轉成的逐字稿與投影片文字。</li>
        <li><strong>使用紀錄</strong>：你提出的問題與系統回答、影片觀看進度、登入與提問紀錄（用於課程儀表板與統計）。</li>
        <li><strong>練習紀錄</strong>：「教 AI 學弟」的練習內容（你的解釋、AI 學弟的提問、分數與回饋）；「SQL 練習」中你提交的 SQL 與是否答對；「觀念測驗」中你的每次作答、是否答對，以及簡答題的 AI 分數與評語。</li>
        <li><strong>LINE 綁定</strong>：若你綁定 LINE 官方帳號，會儲存 LINE 提供的使用者識別碼，用來辨識你的帳號；不會取得你的 LINE 好友或聊天內容。</li>
      </ul>

      <h2>資料如何使用與交給誰處理</h2>
      <ul>
        <li><strong>Google Gemini API</strong>：回答問題時，會把你的問題與相關的逐字稿、投影片片段送到 Google Gemini 產生回答與向量。影片的語音辨識在本系統主機上完成，聲音不會送給第三方；為了讀出投影片上的文字，系統會在畫面切換時擷取影片畫面（每支影片最多 60 張）送到 Google Gemini 辨識；影片若有燒在畫面上的字幕，系統會擷取畫面下方約三成的區域（每秒一張，每支影片最多 1800 張）送到 Google Gemini 讀出字幕文字。教師上傳的字幕檔、影片內建的字幕軌只在本系統主機上讀取。</li>
        <li><strong>練習功能</strong>：使用「教 AI 學弟」時，你的解釋與相關的課程片段會送到 Google Gemini 產生追問、分數與回饋；「觀念測驗」的簡答題，你的答案會連同題目與教師的參考答案送到 Google Gemini 評分；單選、是非、填空題在本系統主機上批改，不會送給第三方。教師使用「AI 出題」時，課程片段會送到 Google Gemini 產生 SQL 練習題或觀念測驗題的草稿。你在「SQL 練習」寫的 SQL 只在本系統主機上的練習用資料庫執行，不會送給第三方。</li>
        <li><strong>YouTube</strong>：教師上傳的課程影片處理完成後，系統會以「不公開」方式上傳到專案的 YouTube 頻道，之後改用 YouTube 嵌入播放器播放。學生與教師不需要提供自己的 YouTube 帳號。</li>
        <li><strong>LINE</strong>：透過 LINE 提問時，問題與回答會經由 LINE Messaging API 傳送。</li>
        <li>我們不販售、不出租你的資料，也不用於廣告。</li>
      </ul>

      <h2>教師看得到什麼</h2>
      <ul>
        <li><strong>教 AI 學弟</strong>：你自己選主題的練習，預設只有你自己看得到；你按「交給老師」後，這門課的教師才看得到該次練習的完整對話、分數與回饋（含你的姓名），你可以隨時收回或刪除。<strong>老師出的題目</strong>：開始前會提醒你，練習結束時會自動交給老師（含你的姓名、完整對話、分數與回饋），交出後不能收回；你仍可以刪除該次練習，刪除後老師也看不到。教師也看得到你是否完成、完成時間（是否遲交）與作答次數。</li>
        <li><strong>SQL 練習</strong>：這門課的教師看得到修課學生的作答情形，包括答對題數、提交次數與提交的 SQL（含姓名）。</li>
        <li><strong>觀念測驗</strong>：這門課的教師看得到每一題的作答人數與答對人數。</li>
      </ul>

      <h2>YouTube API 服務</h2>
      <p>
        本系統使用 YouTube API 服務上傳課程影片。只有系統管理員會以 Google 帳號授權一次，授權範圍為「上傳影片」與「讀取頻道名稱」；
        授權憑證加密後只存在本系統的伺服器資料庫，不會提供給其他使用者或第三方。管理員可隨時在管理後台中斷連線，
        或到 <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google 帳戶的第三方存取權設定</a> 撤銷授權。
      </p>
      <p>
        使用本系統即表示你同意 <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube 服務條款</a>；
        Google 如何處理資料，請見 <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google 隱私權政策</a>。
      </p>

      <h2>資料保存</h2>
      <p>
        資料存放在專案自行管理的雲端主機（Google Cloud，台灣區域），以 HTTPS 傳輸。
        提問紀錄（問題與回答）、使用紀錄（登入、觀看、提問事件）與練習紀錄（教 AI 學弟、SQL 練習、觀念測驗）保存 1 年，到期後由管理員手動刪除；帳號、課程與影片資料保留到課程結束。
        你可以隨時在網站上刪除自己的問答對話與教 AI 學弟的練習；SQL 練習與觀念測驗的作答紀錄無法自行刪除，如需刪除請依下方方式聯絡。
        資料庫每天自動備份，備份保留 14 天。
        本專案預計在課程結束後關閉主機並刪除全部資料；如需提前刪除你的帳號與相關紀錄，請依下方方式聯絡。
      </p>

      <h2>聯絡方式</h2>
      <p>
        對本政策或你的資料有任何問題，請到專案的 <a href={REPO} target="_blank" rel="noreferrer">GitHub 頁面</a> 提出 Issue。
      </p>
    </main>
  )
}
