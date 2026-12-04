import { useEffect, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import { ROLE_LABEL, useAuth } from '../auth.jsx'
import AdminHome from './AdminHome.jsx'
import StudentHome from './StudentHome.jsx'
import TeacherHome from './TeacherHome.jsx'

// 未讀通知數：各頁面共用（通知中心標記已讀後，頂部列的數字同步更新）
let unread = 0
const listeners = new Set()
function setUnread(n) { unread = n; listeners.forEach((f) => f()) }
function subscribe(f) { listeners.add(f); return () => listeners.delete(f) }
export function useUnread() {
  return { unread: useSyncExternalStore(subscribe, () => unread), setUnread }
}

const POLL_MS = 60_000

// 共用外框：頂部列（身分、通知、姓名、登出）
export function Layout({ children }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const { unread: count } = useUnread()

  useEffect(() => {
    if (user.must_change_password) return undefined     // 改密碼前後端不開放其他 API
    let alive = true
    const poll = () => api('/api/notifications/unread-count').then((res) => {
      if (alive && res.ok) setUnread(res.data.unread_count)
    })
    poll()
    const id = setInterval(() => { if (!document.hidden) poll() }, POLL_MS)
    return () => { alive = false; clearInterval(id) }
  }, [user.must_change_password])

  function logout() {
    const wasAdmin = user.role === 'admin'
    signOut()
    setUnread(0)
    navigate(wasAdmin ? '/admin' : '/login', { replace: true })
  }

  return (
    <>
      <header className="topbar">
        <Link className="brand-link" to="/"><strong>FocusFlow</strong></Link>
        <span className="tag">{ROLE_LABEL[user.role]}</span>
        <span className="spacer" />
        <Link className="bell" to="/notifications" aria-label={`通知，${count} 則未讀`}>
          通知{count > 0 && <span className="count">{count > 99 ? '99+' : count}</span>}
        </Link>
        {user.role !== 'admin' && (
          <Link className="feedback-link" to="/feedback" state={{ from: location.pathname }}>回報問題</Link>
        )}
        <Link className="user-link" to="/profile" title="個人資料">{user.name}</Link>
        <button className="ghost" onClick={logout}>登出</button>
      </header>
      <main>
        {user.must_change_password && (
          <p className="notice">
            你的密碼還是教師匯入名單時設定的初始密碼（學號），別人只要知道學號就能登入。
            請先<Link to="/profile#password">修改密碼</Link>，改完才能使用其他功能。
          </p>
        )}
        {children}
      </main>
    </>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const Home = { teacher: TeacherHome, student: StudentHome, admin: AdminHome }[user.role]
  return <Layout><Home /></Layout>
}
