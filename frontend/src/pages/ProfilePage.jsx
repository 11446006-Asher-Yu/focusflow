import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_LABEL, useAuth } from '../auth.jsx'
import { Layout } from './Dashboard.jsx'

// 個人資料頁（手冊 UC-06）：改姓名不需密碼；改 Email 與密碼需輸入目前密碼
export default function ProfilePage() {
  const { user } = useAuth()
  const { hash } = useLocation()
  useEffect(() => {          // 從提醒連結（#password）進來時捲到變更密碼
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  return (
    <Layout>
      {!user.must_change_password && <p className="small"><Link to={ROLE_HOME[user.role]}>← 回首頁</Link></p>}
      <h2>個人資料</h2>
      <p className="muted">身分：{ROLE_LABEL[user.role]}</p>
      {!user.must_change_password && <ProfileForm />}
      <PasswordForm />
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
      updateUser(res.data.user)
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
  const { signIn } = useAuth()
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
