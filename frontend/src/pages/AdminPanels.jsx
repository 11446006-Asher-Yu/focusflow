import { Fragment, useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { ROLE_LABEL, useAuth } from '../auth.jsx'
import {
  COURSE_STATUS, FEEDBACK_CATEGORY, FEEDBACK_SEVERITY, FEEDBACK_STATUS, USAGE_EVENT, VIDEO_STATUS, fmtDateTime,
} from '../labels.js'
import { AuthImage } from './FeedbackPage.jsx'

// ---------------------------------------------------------------- 全站統計、服務狀態、近期事件

const SERVICES = [
  ['database', '資料庫'], ['worker', '影片處理程式'], ['gemini', 'Gemini（問答）'],
  ['line', 'LINE Bot'], ['youtube', 'YouTube 上傳'],
]

function counts(obj, labels) {
  const entries = Object.entries(obj ?? {})
  if (entries.length === 0) return '0'
  return entries.map(([k, n]) => `${labels[k] ?? k} ${n}`).join('、')
}

export function OverviewPanel() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const res = await api('/api/admin/stats')
    if (res.ok) { setData(res.data); setError('') } else setError(errorMessage(res))
  }, [])
  useEffect(() => { load() }, [load])

  if (error) return <section className="panel"><h3>全站概況</h3><p className="error">{error}</p></section>
  if (!data) return <section className="panel"><h3>全站概況</h3><p className="muted">載入中…</p></section>
  const { totals: t, services: s } = data
  const q = s.queue

  return (
    <section className="panel">
      <div className="heading-row">
        <h3>全站概況</h3>
        <span className="spacer" />
        <button className="ghost" onClick={load}>重新整理</button>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="kpi-n">{t.questions_today}</span><span>今天提問</span></div>
        <div className="kpi"><span className="kpi-n">{t.questions_7d}</span><span>近 7 天提問</span></div>
        <div className="kpi"><span className="kpi-n">{t.users_by_role.student ?? 0}</span><span>啟用中的學生</span></div>
        <div className="kpi"><span className="kpi-n">{t.line_bound}</span><span>已綁定 LINE</span></div>
        <div className="kpi"><span className="kpi-n">{t.feedback_pending}</span><span>未結案回報</span></div>
      </div>
      <ul className="facts small">
        <li>使用者（啟用中）：{counts(t.users_by_role, ROLE_LABEL)}；停用 {t.inactive_users}</li>
        <li>課程：{counts(t.courses_by_status, COURSE_STATUS)}</li>
        <li>影片：{counts(t.videos_by_status, VIDEO_STATUS)}；已上傳 YouTube {t.youtube_uploaded}</li>
        <li>提問累計：{t.questions_total}</li>
        <li>本月 AI 生成回答：{t.month_generated} 次（另有 {t.month_faq_hits} 次由常見問題直接回覆）；
          用量 輸入 {(t.month_prompt_tokens ?? 0).toLocaleString()}／輸出 {(t.month_output_tokens ?? 0).toLocaleString()} tokens
          <span className="muted">（12/4 之後才開始記錄）</span></li>
      </ul>

      <h4>系統服務狀態</h4>
      <ul className="services">
        {SERVICES.map(([k, label]) => (
          <li key={k} className={s[k] ? 'up' : 'down'}>
            <span className="dot" aria-hidden="true" />{label}：{s[k] ? '正常' : (k === 'worker' ? '未連線' : '未設定')}
          </li>
        ))}
      </ul>
      <p className="muted small-inline">
        影片佇列：待處理 {q.queued}、處理中 {q.processing}、失敗 {q.failed}
        {q.oldest_queued_sec > 600 && <strong className="warn-text">（最早的已等待 {Math.round(q.oldest_queued_sec / 60)} 分鐘）</strong>}
      </p>

      <h4>近期事件</h4>
      {data.recent_events.length === 0 ? <p className="muted small-inline">目前沒有紀錄。</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>時間</th><th>使用者</th><th>事件</th><th>課程</th></tr></thead>
            <tbody>
              {data.recent_events.map((e) => (
                <tr key={e.log_id}>
                  <td>{fmtDateTime(e.created_at)}</td>
                  <td>{e.user_name}<span className="muted small-inline">（{ROLE_LABEL[e.user_role]}）</span></td>
                  <td>{USAGE_EVENT[e.event] ?? e.event}</td>
                  <td>{e.course_title ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- 系統公告

export function AnnouncementPanel() {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)        // { ok, text }
  const [list, setList] = useState([])

  const load = useCallback(async () => {
    const res = await api('/api/admin/announcements')
    if (res.ok) setList(res.data.announcements)
  }, [])
  useEffect(() => { load() }, [load])

  async function send(e) {
    e.preventDefault()
    if (!window.confirm(`確定要把「${title.trim()}」發給所有啟用中的學生？送出後無法收回。`)) return
    setBusy(true)
    setMsg(null)
    const res = await api('/api/admin/announcements', { method: 'POST', body: { title, content } })
    setBusy(false)
    if (res.ok) {
      setMsg({ ok: true, text: `已發送給 ${res.data.recipients} 位學生。` })
      setTitle(''); setContent(''); load()
    } else setMsg({ ok: false, text: errorMessage(res) })
  }

  return (
    <section className="panel">
      <h3>系統公告</h3>
      <p className="muted small-inline">公告會成為每位啟用中學生的站內通知。</p>
      <div className={list.length > 0 ? 'split-2 in-panel' : 'narrow-form'}>
      <form className="form" onSubmit={send}>
        <label>標題<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>內容
          <textarea required maxLength={2000} rows={3} value={content} onChange={(e) => setContent(e.target.value)} />
        </label>
        <span className="muted small-inline">{content.length}／2000 字</span>
        {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
        <div><button type="submit" disabled={busy || !title.trim() || !content.trim()}>{busy ? '發送中…' : '發送公告'}</button></div>
      </form>
      {list.length > 0 && (
        <div>
          <h4>最近的公告</h4>
          <ul className="list compact">
            {list.map((a) => (
              <li key={`${a.sent_at}-${a.title}`}>
                <strong>{a.title}</strong>
                <span className="muted small-inline">{fmtDateTime(a.sent_at)}・{a.read_count}／{a.recipients} 人已讀</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- 使用者管理

export function UsersPanel() {
  const { user: me } = useAuth()
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const [users, setUsers] = useState(null)
  const [next, setNext] = useState(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)      // { user_id, name }

  const load = useCallback(async (cursor = null) => {
    const p = new URLSearchParams({ q, role, limit: '30' })
    if (cursor) p.set('cursor', cursor)
    const res = await api(`/api/admin/users?${p}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setError('')
    setUsers((old) => (cursor ? [...(old ?? []), ...res.data.users] : res.data.users))
    setNext(res.data.next_cursor)
  }, [q, role])

  useEffect(() => { load() }, [role])      // eslint-disable-line react-hooks/exhaustive-deps

  async function patch(u, body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return
    const res = await api(`/api/admin/users/${u.user_id}`, { method: 'PATCH', body })
    if (!res.ok) { setError(errorMessage(res)); return }
    setError('')
    setUsers((list) => list.map((x) => (x.user_id === u.user_id ? res.data.user : x)))
    setEditing(null)
  }

  return (
    <section className="panel">
      <h3>使用者管理</h3>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); load() }}>
        <input value={q} maxLength={100} placeholder="搜尋姓名或 Email" aria-label="搜尋姓名或 Email"
               onChange={(e) => setQ(e.target.value)} />
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="角色">
          <option value="">全部角色</option>
          <option value="student">學生</option>
          <option value="teacher">教師</option>
          <option value="admin">管理員</option>
        </select>
        <button type="submit">搜尋</button>
      </form>
      {error && <p className="error">{error}</p>}
      {users === null && !error && <p className="muted">載入中…</p>}
      {users?.length === 0 && <p className="muted">找不到符合的使用者。</p>}
      {users?.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>姓名</th><th>Email</th><th>角色</th><th>狀態</th><th>建立時間</th><th /></tr></thead>
            <tbody>
              {users.map((u) => {
                const self = u.user_id === me.user_id
                return (
                  <tr key={u.user_id} className={u.is_active ? '' : 'inactive'}>
                    <td>
                      {editing?.user_id === u.user_id ? (
                        <form className="inline-edit" onSubmit={(e) => { e.preventDefault(); patch(u, { name: editing.name }) }}>
                          <input autoFocus required maxLength={100} value={editing.name} aria-label="姓名"
                                 onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                          <button type="submit" className="small-btn">儲存</button>
                          <button type="button" className="ghost small-btn" onClick={() => setEditing(null)}>取消</button>
                        </form>
                      ) : (
                        <button className="linkish" onClick={() => setEditing({ user_id: u.user_id, name: u.name })}
                                title="修改姓名">{u.name}</button>
                      )}
                    </td>
                    <td className="mono">{u.email}</td>
                    <td>
                      <select value={u.role} disabled={self} aria-label={`${u.name} 的角色`}
                              onChange={(e) => patch(u, { role: e.target.value },
                                `確定把 ${u.name} 的角色改成「${ROLE_LABEL[e.target.value]}」？`)}>
                        <option value="student">學生</option>
                        <option value="teacher">教師</option>
                        <option value="admin">管理員</option>
                      </select>
                    </td>
                    <td>{u.is_active ? <span className="badge completed">啟用</span> : <span className="badge failed">停用</span>}</td>
                    <td>{fmtDateTime(u.created_at)}</td>
                    <td>
                      {!self && (u.is_active
                        ? <button className="ghost small-btn" onClick={() => patch(u, { is_active: false },
                            `確定停用 ${u.name}？停用後立即無法登入與使用。`)}>停用</button>
                        : <button className="ghost small-btn" onClick={() => patch(u, { is_active: true })}>啟用</button>)}
                      {self && <span className="muted small-inline">（你自己）</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {next && <button className="ghost" onClick={() => load(next)}>載入更多</button>}
    </section>
  )
}

// ---------------------------------------------------------------- 問題回報（手冊 FR-23、UC-09 步驟 5）

export function FeedbackPanel() {
  const [filter, setFilter] = useState('open')
  const [rows, setRows] = useState(null)
  const [counts, setCounts] = useState({})
  const [next, setNext] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)          // 展開的回報詳細資料
  const [edit, setEdit] = useState({ status: '', admin_note: '' })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const load = useCallback(async (cursor = null) => {
    const p = new URLSearchParams({ status: filter, limit: '20' })
    if (cursor) p.set('cursor', cursor)
    const res = await api(`/api/admin/feedback?${p}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setError('')
    setRows((old) => (cursor ? [...(old ?? []), ...res.data.feedback] : res.data.feedback))
    setCounts(res.data.counts)
    setNext(res.data.next_cursor)
  }, [filter])
  useEffect(() => { setOpen(null); load() }, [load])

  async function toggle(f) {
    if (open?.feedback_id === f.feedback_id) { setOpen(null); return }
    const res = await api(`/api/admin/feedback/${f.feedback_id}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setOpen(res.data.feedback)
    setSaved(false)
    setEdit({ status: res.data.feedback.status, admin_note: res.data.feedback.admin_note ?? '' })
  }

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    const res = await api(`/api/admin/feedback/${open.feedback_id}`, { method: 'PATCH', body: edit })
    setSaving(false)
    if (!res.ok) { setError(errorMessage(res)); return }
    setOpen(res.data.feedback)
    setSaved(true)
    // 更新列表中的這一筆與各狀態數量；改成別的狀態時保留在畫面上，重新整理後才依篩選移除
    setRows((list) => list.map((x) => (x.feedback_id === open.feedback_id ? { ...x, ...res.data.feedback } : x)))
    const r2 = await api(`/api/admin/feedback?status=${filter}&limit=1`)
    if (r2.ok) setCounts(r2.data.counts)
  }

  const total = Object.values(counts).reduce((a, n) => a + n, 0)
  const tabs = [['', `全部 ${total}`], ...Object.entries(FEEDBACK_STATUS).map(([k, l]) => [k, `${l} ${counts[k] ?? 0}`])]

  return (
    <section className="panel">
      <div className="heading-row">
        <h3>問題回報</h3>
        <span className="spacer" />
        <button className="ghost" onClick={() => { setOpen(null); load() }}>重新整理</button>
      </div>
      <div className="tabs" role="group" aria-label="依狀態篩選">
        {tabs.map(([k, label]) => (
          <button key={k || 'all'} type="button" className="ghost small-btn" aria-pressed={filter === k}
                  onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {rows === null && !error && <p className="muted">載入中…</p>}
      {rows?.length === 0 && <p className="muted small-inline">沒有符合的回報。</p>}
      {rows?.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>時間</th><th>回報者</th><th>分類</th><th>影響</th><th>描述</th><th>狀態</th></tr></thead>
            <tbody>
              {rows.map((f) => (
                <Fragment key={f.feedback_id}>
                  <tr className={open?.feedback_id === f.feedback_id ? 'selected' : ''}>
                    <td>{fmtDateTime(f.created_at)}</td>
                    <td>{f.reporter_name}<span className="muted small-inline">（{ROLE_LABEL[f.reporter_role]}）</span></td>
                    <td>{FEEDBACK_CATEGORY[f.category]}</td>
                    <td><span className={`badge sev-${f.severity}`}>{FEEDBACK_SEVERITY[f.severity]}</span></td>
                    <td>
                      <button className="linkish" onClick={() => toggle(f)} aria-expanded={open?.feedback_id === f.feedback_id}>
                        {f.description.length > 30 ? `${f.description.slice(0, 30)}…` : f.description}
                      </button>
                      {f.attachment_count > 0 && <span className="muted small-inline">（{f.attachment_count} 張截圖）</span>}
                    </td>
                    <td><span className={`badge fb-${f.status}`}>{FEEDBACK_STATUS[f.status]}</span></td>
                  </tr>
                  {open?.feedback_id === f.feedback_id && (
                    <tr className="selected">
                      <td colSpan={6}>
                        <div className="fb-detail">
                          <p className="pre">{open.description}</p>
                          <ul className="facts small">
                            <li>回報者 Email：<span className="mono">{open.reporter_email}</span></li>
                            {open.page_context && <li>發生頁面：<span className="mono">{open.page_context}</span></li>}
                            {open.course_video_name && <li>相關課程或影片：{open.course_video_name}</li>}
                            {open.handled_by_name && <li>最後處理：{open.handled_by_name}・{fmtDateTime(open.updated_at)}</li>}
                          </ul>
                          {open.attachments.length > 0 && (
                            <div className="thumbs">
                              {open.attachments.map((a) => <AuthImage key={a.attachment_id} attachmentId={a.attachment_id} alt={a.original_name} />)}
                            </div>
                          )}
                          <form className="form" onSubmit={save}>
                            <label>處理狀態
                              <select value={edit.status} onChange={(e) => { setSaved(false); setEdit({ ...edit, status: e.target.value }) }}>
                                {Object.entries(FEEDBACK_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                              </select>
                            </label>
                            <label>備註（回報者看得到）
                              <textarea rows={3} maxLength={2000} value={edit.admin_note}
                                        onChange={(e) => { setSaved(false); setEdit({ ...edit, admin_note: e.target.value }) }} />
                            </label>
                            {saved && <p className="ok">已儲存。</p>}
                            <div><button type="submit" disabled={saving}>{saving ? '儲存中…' : '儲存'}</button></div>
                          </form>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && <button className="ghost" onClick={() => load(next)}>載入更多</button>}
    </section>
  )
}
