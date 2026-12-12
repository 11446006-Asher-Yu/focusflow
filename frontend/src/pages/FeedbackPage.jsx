import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, errorMessage, fetchImage, upload } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, useAuth } from '../auth.jsx'
import { FEEDBACK_CATEGORY, FEEDBACK_SEVERITY, FEEDBACK_STATUS, fmtDateTime, fmtSize } from '../labels.js'
import { Layout } from './Dashboard.jsx'
import { FileInput } from '../ui.jsx'

const MAX_FILES = 3
const MAX_BYTES = 10 * 1024 * 1024
const ACCEPT = ['image/jpeg', 'image/png', 'image/webp']
const CATEGORIES = Object.keys(FEEDBACK_CATEGORY).filter((k) => k !== 'shorts')   // 短影音本實作未開放

// 需要登入才能讀的截圖：抓成 blob 後顯示，離開時釋放
export function AuthImage({ attachmentId, alt }) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    let url = null
    let alive = true
    fetchImage(`/api/feedback/attachments/${attachmentId}`).then((u) => {
      if (alive) { url = u; setSrc(u) } else if (u) URL.revokeObjectURL(u)
    })
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [attachmentId])
  if (!src) return <span className="thumb placeholder">載入中</span>
  return <a href={src} target="_blank" rel="noreferrer"><img className="thumb" src={src} alt={alt} /></a>
}

// 問題回報（手冊 FR-23、UC-06 步驟 6）：學生與教師填寫分類、影響程度、描述，可附最多 3 張截圖
export default function FeedbackPage() {
  const { user } = useAuth()
  const location = useLocation()
  const from = location.state?.from ?? ''          // 從哪一頁按「回報問題」進來
  const [form, setForm] = useState({ category: '', severity: '', description: '', course_video_name: '' })
  const [files, setFiles] = useState([])
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [mine, setMine] = useState(null)
  const fileInput = useRef(null)

  const load = useCallback(async () => {
    const res = await api('/api/feedback')
    if (res.ok) setMine(res.data.feedback)
  }, [])
  useEffect(() => { load() }, [load])

  if (user.role === 'admin') {
    return <Layout><h2>問題回報</h2><p className="muted">管理員不提交回報，請到管理後台的「問題回報」處理。</p></Layout>
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  function pickFiles(e) {
    const list = [...e.target.files]
    setFileError('')
    if (list.length > MAX_FILES) { setFileError(`最多只能附 ${MAX_FILES} 張截圖`); e.target.value = ''; setFiles([]); return }
    const bad = list.find((f) => !ACCEPT.includes(f.type))
    if (bad) { setFileError(`「${bad.name}」不是 JPEG、PNG 或 WebP 圖片`); e.target.value = ''; setFiles([]); return }
    const big = list.find((f) => f.size > MAX_BYTES)
    if (big) { setFileError(`「${big.name}」超過 10 MiB`); e.target.value = ''; setFiles([]); return }
    setFiles(list)
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const fd = new FormData()
    Object.entries(form).forEach(([k, v]) => fd.append(k, v))
    fd.append('page_context', from)
    files.forEach((f) => fd.append('files', f))
    const res = await upload('/api/feedback', fd)
    setBusy(false)
    if (res.ok) {
      setMsg({ ok: true, text: '已送出，管理員處理後狀態會更新在下方。謝謝你的回報！' })
      setForm({ category: '', severity: '', description: '', course_video_name: '' })
      setFiles([])
      if (fileInput.current) fileInput.current.value = ''
      load()
    } else {
      setMsg({ ok: false, text: res.status === 413 && !res.data?.detail?.message ? '截圖太大（每張 10 MiB 以內）' : errorMessage(res) })
    }
  }

  const ready = form.category && form.severity && form.description.trim()

  return (
    <Layout>
      <p className="small"><Link to={ROLE_HOME[user.role]}>← {ROLE_HOME_LABEL[user.role]}</Link></p>
      <h2>回報問題</h2>
      <div className="split-2">
      <section className="panel">
        <p className="muted small-inline">遇到錯誤或有建議都可以告訴我們。附上截圖能幫助我們更快找到問題。</p>
        <form className="form" onSubmit={submit}>
          <label>問題分類
            <select required value={form.category} onChange={set('category')}>
              <option value="" disabled>請選擇</option>
              {CATEGORIES.map((k) => <option key={k} value={k}>{FEEDBACK_CATEGORY[k]}</option>)}
            </select>
          </label>
          <fieldset className="radios">
            <legend>影響程度</legend>
            {Object.entries(FEEDBACK_SEVERITY).map(([k, label]) => (
              <label key={k} className="radio">
                <input type="radio" name="severity" value={k} checked={form.severity === k} onChange={set('severity')} required />
                {label}
              </label>
            ))}
          </fieldset>
          <label>問題描述
            <textarea required rows={5} maxLength={2000} value={form.description} onChange={set('description')}
                      placeholder="發生了什麼事？你原本預期會怎樣？" />
          </label>
          <span className="muted small-inline">{form.description.length}／2000 字</span>
          <label>相關課程或影片（選填）
            <input maxLength={200} value={form.course_video_name} onChange={set('course_video_name')} />
          </label>
          <label>截圖（選填，最多 3 張，JPEG／PNG／WebP，每張 10 MiB 以內）
            <FileInput inputRef={fileInput} multiple accept={ACCEPT.join(',')} onChange={pickFiles} chosen={files} buttonLabel="選擇截圖" />
          </label>
          {files.length > 0 && (
            <span className="muted small-inline">{files.map((f) => `${f.name}（${fmtSize(f.size)}）`).join('、')}</span>
          )}
          {fileError && <p className="error">{fileError}</p>}
          {from && <span className="muted small-inline">發生頁面：{from}</span>}
          {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
          <div><button type="submit" disabled={busy || !ready}>{busy ? '送出中…' : '送出回報'}</button></div>
        </form>
      </section>

      <section className="panel">
        <h3>我的回報</h3>
        {mine === null && <p className="muted">載入中…</p>}
        {mine?.length === 0 && <p className="muted small-inline">還沒有回報紀錄。</p>}
        {mine?.length > 0 && (
          <ul className="list feedback-list">
            {mine.map((f) => (
              <li key={f.feedback_id}>
                <div className="heading-row">
                  <strong>{FEEDBACK_CATEGORY[f.category]}</strong>
                  <span className={`badge fb-${f.status}`}>{FEEDBACK_STATUS[f.status]}</span>
                  <span className="muted small-inline">{FEEDBACK_SEVERITY[f.severity]}・{fmtDateTime(f.created_at)}</span>
                </div>
                <p className="pre">{f.description}</p>
                {f.attachments.length > 0 && (
                  <div className="thumbs">
                    {f.attachments.map((a) => <AuthImage key={a.attachment_id} attachmentId={a.attachment_id} alt={a.original_name} />)}
                  </div>
                )}
                {f.admin_note && <p className="admin-note"><strong>管理員回覆：</strong>{f.admin_note}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
    </Layout>
  )
}
