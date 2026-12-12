import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_LANDING, useAuth } from '../auth.jsx'

// roles：可選的身分。只有一個時不顯示切換（管理員入口）
export default function LoginForm({ roles, submitLabel = '登入' }) {
  const { signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [role, setRole] = useState(roles[0].value)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    const res = await api('/api/auth/login', { method: 'POST', body: { email, password, role } })
    setBusy(false)
    if (res.ok) {
      signIn(res.data.access_token, res.data.user)
      navigate(safeFrom(location.state?.from) ?? ROLE_LANDING[res.data.user.role], { replace: true })
    } else {
      setError(errorMessage(res))
      setPassword('')
    }
  }

  return (
    <form onSubmit={onSubmit} className="form">
      {roles.length > 1 && (
        <div className="segmented slider" role="radiogroup" aria-label="登入身分"
             style={{ '--n': roles.length, '--i': Math.max(0, roles.findIndex((r) => r.value === role)) }}>
          {roles.map((r) => (
            <button type="button" key={r.value} role="radio" aria-checked={role === r.value}
              className={role === r.value ? 'on' : ''} onClick={() => setRole(r.value)}>
              {r.label}
            </button>
          ))}
        </div>
      )}
      <label>Email
        <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>密碼
        <input type="password" autoComplete="current-password" required value={password}
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? '登入中…' : submitLabel}</button>
    </form>
  )
}

// 只接受站內路徑，避免被導到別的網站
export function safeFrom(from) {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : null
}
