import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, ROLE_LABEL, ROLE_LANDING, useAuth } from '../auth.jsx'
import { Layout } from './Dashboard.jsx'

// 個人資料頁（手冊 UC-06）：改姓名不需密碼；改 Email 與密碼需輸入目前密碼
export default function ProfilePage() {
  const { user } = useAuth()
  const { hash } = useLocation()
  useEffect(() => {          // 從提醒連結（#password）進來時捲到變更密碼
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  if (hash === '#character' && !user.must_change_password && ['teacher', 'student'].includes(user.role)) {
    return <Navigate to="/character" replace />
  }
  return (
    <Layout>
      {!user.must_change_password && <p className="small"><Link to={ROLE_HOME[user.role]}>← {ROLE_HOME_LABEL[user.role]}</Link></p>}
      <h2>個人資料</h2>
      <p className="muted">身分：{ROLE_LABEL[user.role]}</p>
      <div className="narrow-page">
        {!user.must_change_password && <ProfileForm />}
        <PasswordForm />
        {!user.must_change_password && <MyConversations />}
      </div>
    </Layout>
  )
}

function ProfileForm() {
  const { user, updateUser } = useAuth()
  const [form, setForm] = useState({ name: user.name, email: user.email, current: '' })
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const emailChanged = form.email.trim().toLowerCase() !== user.email

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const body = { name: form.name, email: form.email.trim() }
    if (emailChanged) body.current_password = form.current
    const res = await api('/api/auth/me', { method: 'PATCH', body })
    setBusy(false)
    if (res.ok) {
      const { name, email } = res.data.user
      updateUser((current) => ({ ...current, name, email }))
      setForm({ name: res.data.user.name, email: res.data.user.email, current: '' })
      setMsg({ ok: true, text: '已儲存' })
    } else setMsg({ ok: false, text: errorMessage(res) })
  }

  return (
    <section className="panel">
      <h3>基本資料</h3>
      <form className="form" onSubmit={submit}>
        <label>姓名<input required maxLength={100} autoComplete="name" value={form.name} onChange={set('name')} /></label>
        <label>Email<input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></label>
        {emailChanged && (
          <label>目前密碼（變更 Email 需要）
            <input type="password" required autoComplete="current-password" value={form.current} onChange={set('current')} />
          </label>
        )}
        {msg && <p className={msg.ok ? 'ok' : 'error'} role="alert">{msg.text}</p>}
        <button type="submit" disabled={busy}>{busy ? '儲存中…' : '儲存'}</button>
      </form>
    </section>
  )
}

function PasswordForm() {
  const { signIn, user } = useAuth()
  const navigate = useNavigate()
  const empty = { current: '', next: '', confirm: '' }
  const [form, setForm] = useState(empty)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    setMsg(null)
    if (form.next.length < 8) return setMsg({ ok: false, text: '新密碼長度須為 8 個字元以上' })
    if (form.next !== form.confirm) return setMsg({ ok: false, text: '兩次輸入的新密碼不一致' })
    if (form.next === form.current) return setMsg({ ok: false, text: '新密碼不能與目前密碼相同' })
    setBusy(true)
    const res = await api('/api/auth/password', {
      method: 'POST', body: { current_password: form.current, new_password: form.next },
    })
    setBusy(false)
    if (res.ok) {
      signIn(res.data.access_token, res.data.user)     // 換成新憑證；其他裝置的登入已失效
      if (user.must_change_password) {
        navigate(ROLE_LANDING[user.role], { replace: true })
        return
      }
      setForm(empty)
      setMsg({ ok: true, text: '密碼已更新。其他裝置上的登入已失效，需要用新密碼重新登入。' })
    } else setMsg({ ok: false, text: errorMessage(res) })
  }

  return (
    <section className="panel" id="password">
      <h3>變更密碼</h3>
      <form className="form" onSubmit={submit}>
        <label>目前密碼
          <input type="password" required autoComplete="current-password" value={form.current} onChange={set('current')} />
        </label>
        <label>新密碼（至少 8 字元）
          <input type="password" required minLength={8} autoComplete="new-password" value={form.next} onChange={set('next')} />
        </label>
        <label>再輸入一次新密碼
          <input type="password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
        </label>
        {msg && <p className={msg.ok ? 'ok' : 'error'} role="alert">{msg.text}</p>}
        <button type="submit" disabled={busy}>{busy ? '更新中…' : '更新密碼'}</button>
      </form>
    </section>
  )
}


// 我的對話：自己在所有課程的網頁對話，可逐一刪除（課程封存後也能刪；LINE 提問不分對話，不在此列）
function MyConversations() {
  const [list, setList] = useState(null)
  const [lineGroups, setLineGroups] = useState([])
  const [error, setError] = useState('')

  async function load() {
    const res = await api('/api/conversations')
    if (res.ok) { setList(res.data.conversations); setLineGroups(res.data.line_questions) }
    else setError(errorMessage(res))
  }

  async function removeLine(g) {
    if (!window.confirm(`永久刪除你在「${g.course_title}」的 ${g.question_count} 則 LINE 提問與回答？無法復原。`)) return
    setError('')
    const res = await api(`/api/courses/${g.course_id}/line-questions`, { method: 'DELETE' })
    if (!res.ok) setError(errorMessage(res))
    load()
  }
  useEffect(() => { load() }, [])

  async function remove(c) {
    if (!window.confirm(`永久刪除對話「${c.title}」？裡面的 ${c.question_count} 個問題與回答都會刪除，無法復原。`)) return
    setError('')
    const res = await api(`/api/conversations/${c.conversation_id}`, { method: 'DELETE' })
    if (!res.ok) setError(errorMessage(res))
    load()
  }

  if (list === null && !error) return null
  return (
    <section className="panel" id="conversations">
      <h3>我的對話</h3>
      <p className="muted small">網頁問答的對話與 LINE 提問紀錄；刪除後問題與回答一起永久刪除，無法復原。</p>
      {list?.length === 0 && lineGroups.length === 0 && <p className="muted">目前沒有對話紀錄。</p>}
      {list?.length > 0 && (
        <ul className="list compact">
          {list.map((c) => (
            <li key={c.conversation_id}>
              {c.can_open
                ? <Link to={`/courses/${c.course_id}/ask`}>{c.title}</Link>
                : <span>{c.title}</span>}
              <span className="muted small-inline">
                {c.course_title}{!c.can_open && '（課程已封存或已退選）'}・{c.question_count} 題・{new Date(c.updated_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
              </span>
              {' '}<button className="ghost" onClick={() => remove(c)}>刪除</button>
            </li>
          ))}
        </ul>
      )}
      {lineGroups.length > 0 && (
        <ul className="list compact">
          {lineGroups.map((g) => (
            <li key={g.course_id}>
              <span>LINE 提問</span>
              <span className="muted small-inline">
                {g.course_title}{g.course_status !== 'published' && '（課程已封存）'}・{g.question_count} 題・最後 {new Date(g.last_asked_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
              </span>
              {' '}<button className="ghost" onClick={() => removeLine(g)}>全部刪除</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}
