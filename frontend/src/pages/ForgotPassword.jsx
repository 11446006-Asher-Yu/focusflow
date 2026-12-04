import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, useAuth } from '../auth.jsx'

// 忘記密碼（手冊 FR-03、UC-06 替代流程）：1. 輸入 Email 收 6 位數驗證碼　2. 輸入驗證碼與新密碼
export default function ForgotPassword() {
  const { state, user } = useAuth()
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [email, setEmail] = useState('')
  const [form, setForm] = useState({ code: '', password: '', confirm: '' })
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (state === 'authenticated') return <Navigate to={ROLE_HOME[user.role]} replace />

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function requestCode(e) {
    e?.preventDefault()
    setError('')
    setBusy(true)
    const res = await api('/api/auth/password-reset/request', { method: 'POST', body: { email } })
    setBusy(false)
    if (res.ok) {
      setNotice(res.data.message)
      setStep(2)
    } else {
      setError(errorMessage(res))
    }
  }

  async function confirm(e) {
    e.preventDefault()
    setError('')
    if (!/^\d{6}$/.test(form.code.trim())) return setError('驗證碼是 6 位數字')
    if (form.password.length < 8) return setError('密碼長度須為 8 個字元以上')
    if (form.password !== form.confirm) return setError('兩次輸入的密碼不一致')
    setBusy(true)
    const res = await api('/api/auth/password-reset/confirm', {
      method: 'POST', body: { email, code: form.code.trim(), new_password: form.password },
    })
    setBusy(false)
    if (res.ok) {
      navigate('/login', { replace: true, state: { notice: res.data.message } })
    } else {
      setError(errorMessage(res))
      setForm({ ...form, code: '' })
    }
  }

  return (
    <main className="center">
      <div className="card">
        <h1 className="brand">忘記密碼</h1>
        {step === 1 ? (
          <>
            <p className="muted">輸入註冊時的 Email，我們會寄出 6 位數驗證碼（10 分鐘內有效）。</p>
            <form onSubmit={requestCode} className="form">
              <label>Email
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              {error && <p className="error" role="alert">{error}</p>}
              <button type="submit" disabled={busy}>{busy ? '寄送中…' : '寄送驗證碼'}</button>
            </form>
          </>
        ) : (
          <>
            <p className="ok" role="status">{notice}</p>
            <form onSubmit={confirm} className="form">
              <label>Email<input type="email" value={email} disabled /></label>
              <label>驗證碼（6 位數）
                <input inputMode="numeric" autoComplete="one-time-code" required maxLength={6} pattern="\d{6}"
                       value={form.code} onChange={set('code')} />
              </label>
              <label>新密碼（至少 8 字元）
                <input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
              </label>
              <label>確認新密碼
                <input type="password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
              </label>
              {error && <p className="error" role="alert">{error}</p>}
              <button type="submit" disabled={busy}>{busy ? '設定中…' : '設定新密碼'}</button>
            </form>
            <p className="small">
              沒收到信？先檢查垃圾郵件，或
              <button type="button" className="linkish" disabled={busy} onClick={requestCode}>重新寄送</button>
              （1 分鐘後才會再寄）、<button type="button" className="linkish" onClick={() => { setStep(1); setError('') }}>換一個 Email</button>
            </p>
          </>
        )}
        <p className="small"><Link to="/login">回到登入</Link></p>
      </div>
    </main>
  )
}
