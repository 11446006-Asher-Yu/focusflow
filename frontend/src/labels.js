export const COURSE_STATUS = { draft: '草稿', published: '已發布', archived: '已封存' }
export const VIDEO_STATUS = { queued: '待處理', processing: '處理中', completed: '完成', failed: '失敗' }

// 秒數 → mm:ss 或 h:mm:ss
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
