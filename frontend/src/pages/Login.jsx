import { Link, Navigate, useLocation } from 'react-router-dom'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import LoginForm, { safeFrom } from './LoginForm.jsx'
import { HealthBadge } from './Status.jsx'

export default function Login() {
  const { state, user } = useAuth()
  const { from, notice } = useLocation().state ?? {}
  if (state === 'authenticated') return <Navigate to={safeFrom(from) ?? ROLE_HOME[user.role]} replace />

  return (
    <main className="center">
      <div className="card">
        <h1 className="brand">FocusFlow</h1>
        <p className="muted">課程影片 AI 問答與時間點回溯</p>
        {notice && <p className="ok" role="status">{notice}</p>}
        <LoginForm roles={[{ value: 'student', label: '學生' }, { value: 'teacher', label: '教師' }]} />
        <p className="small"><Link to="/forgot-password">忘記密碼？</Link></p>
        <p className="small">還沒有帳號？<Link to="/register">學生註冊</Link></p>
        <p className="small muted">教師帳號由管理員建立。</p>
        <p className="small"><Link to="/privacy">隱私權政策</Link></p>
      </div>
      <HealthBadge />
    </main>
  )
}
