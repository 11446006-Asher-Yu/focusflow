export const COURSE_STATUS = { draft: '草稿', published: '已發布', archived: '已封存' }
export const VIDEO_STATUS = { queued: '待處理', processing: '處理中', completed: '完成', failed: '失敗' }
export const BATCH_STATUS = { creating: '上傳中', processing: '處理中', completed: '全部完成', partial: '部分失敗', failed: '失敗' }
export const BATCH_ITEM_STATE = { waiting: '等待上傳', processing: '處理中', completed: '完成', failed: '失敗', removed: '已刪除' }
// 影片語言（老師上傳時選）與片段實際辨識出的語言
export const SPEECH_LANGUAGE = { zh: '中文', en: '英文', mixed: '中英混合' }
export const SPEECH_LANGUAGE_HINT = {
  zh: '以中文授課，可夾英文術語',
  en: '全程英文授課',
  mixed: '中文、英文整段交替（逐段偵測語言，處理較慢）',
}
export const SEGMENT_LANGUAGE = { zh: '中', en: '英', other: '其他' }

// 秒數 → mm:ss 或 h:mm:ss
// AI 產生的解析常帶「根據片段[9]，」這類內部引用編號，學生看不懂，顯示時拿掉
export function stripCitations(text) {
  return String(text ?? '')
    .replace(/(根據|依據|參考)?\s*片段\s*[\[［]\s*\d+(\s*[,，、]\s*\d+)*\s*[\]］]\s*[，,、：:]?\s*/g, '')
    .replace(/\s*[\[［]\s*\d+(\s*[,，、]\s*\d+)*\s*[\]］]/g, '')
    .trim()
}

export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

export function fmtSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

export const QUESTION_STATUS = { pending: '回答中', answered: '已回答', no_match: '無法回答', failed: '失敗' }
export const USAGE_EVENT = { login: '登入', video_open: '開啟影片', video_complete: '看完影片', ask: '提問', line_bind: '綁定 LINE', teach: '教 AI 學弟', practice: 'SQL 練習' }

// 時間顯示（台灣時間）
export function fmtDateTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
                                                 hour: '2-digit', minute: '2-digit', hour12: false })
}

export function pct(n, total) {
  return total > 0 ? Math.round((100 * n) / total) : 0
}

// 問題回報（手冊 FR-23、表 8-2-22）；短影音本實作未開放，表單不列出
export const FEEDBACK_CATEGORY = {
  login_account: '登入與帳號', course_video: '課程與影片', ai_qa: 'AI 問答', line_bot: 'LINE Bot',
  ui_operation: '畫面操作', other: '其他', shorts: '短影音',
}
export const FEEDBACK_SEVERITY = { blocking: '完全卡住', partial: '部分受影響', minor: '小問題或建議' }
export const FEEDBACK_STATUS = { open: '待處理', in_progress: '處理中', resolved: '已解決', closed: '已關閉' }
