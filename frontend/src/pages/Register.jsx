import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_LANDING, useAuth } from '../auth.jsx'

export default function Register() {
  const { state, user, signIn } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (state === 'authenticated') return <Navigate to={ROLE_LANDING[user.role]} replace />

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function onSubmit(e) {
    e.preventDefault()
    setError('')
    if (form.password.length < 8) return setError('密碼長度須為 8 個字元以上')
    if (form.password !== form.confirm) return setError('兩次輸入的密碼不一致')
    setBusy(true)
    const res = await api('/api/auth/register', {
      method: 'POST', body: { name: form.name, email: form.email, password: form.password },
    })
    setBusy(false)
    if (res.ok) {
      signIn(res.data.access_token, res.data.user)
      navigate(ROLE_LANDING.student, { replace: true })
    } else {
      setError(errorMessage(res))
    }
  }

  return (
    <main className="center">
      <div className="card">
        <h1 className="brand">學生註冊</h1>
        <p className="muted">註冊後，需由教師把你加入修課名單才能看到課程。</p>
        <form onSubmit={onSubmit} className="form">
          <label>姓名<input required maxLength={100} autoComplete="name" value={form.name} onChange={set('name')} /></label>
          <label>Email<input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></label>
          <label>密碼（至少 8 字元）
            <input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
          </label>
          <label>確認密碼
            <input type="password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? '建立中…' : '註冊'}</button>
        </form>
        <p className="small muted">註冊即表示你同意<Link to="/privacy">隱私權政策</Link>。</p>
        <p className="small">已經有帳號？<Link to="/login">登入</Link></p>
      </div>
    </main>
  )
}
