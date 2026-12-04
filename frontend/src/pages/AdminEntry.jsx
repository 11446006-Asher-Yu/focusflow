import { Link } from 'react-router-dom'
import { useAuth } from '../auth.jsx'
import Dashboard from './Dashboard.jsx'
import LoginForm from './LoginForm.jsx'
import { Loading, Unavailable } from './Status.jsx'

// 管理員入口（手冊 FR-04）：非管理員顯示無權限，但不清除登入，仍可回一般入口使用
export default function AdminEntry() {
  const { state, user } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state === 'authenticated' && user.role === 'admin') return <Dashboard />
  if (state === 'authenticated') {
    return (
      <main className="center">
        <div className="card">
          <h2>此入口僅供管理員使用</h2>
          <p className="muted">你目前以 {user.name} 的身分登入。</p>
          <Link to="/">回到我的首頁</Link>
        </div>
      </main>
    )
  }
  return (
    <main className="center">
      <div className="card admin">
        <h1 className="brand">FocusFlow 管理後台</h1>
        <LoginForm roles={[{ value: 'admin', label: '管理員' }]} submitLabel="登入管理後台" />
        <p className="small"><Link to="/forgot-password">忘記密碼？</Link></p>
      </div>
    </main>
  )
}
