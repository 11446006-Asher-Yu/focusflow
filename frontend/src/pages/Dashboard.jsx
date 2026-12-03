import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ROLE_LABEL, useAuth } from '../auth.jsx'
import AdminHome from './AdminHome.jsx'
import StudentHome from './StudentHome.jsx'
import TeacherHome from './TeacherHome.jsx'

// 共用外框：頂部列（身分、姓名、登出）
export function Layout({ children }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  function logout() {
    const wasAdmin = user.role === 'admin'
    signOut()
    navigate(wasAdmin ? '/admin' : '/login', { replace: true })
  }

  return (
    <>
      <header className="topbar">
        <strong>FocusFlow</strong>
        <span className="tag">{ROLE_LABEL[user.role]}</span>
        <span className="spacer" />
        <Link className="user-link" to="/profile" title="個人資料">{user.name}</Link>
        <button className="ghost" onClick={logout}>登出</button>
      </header>
      <main>
        {user.must_change_password && location.pathname !== '/profile' && (
          <p className="notice">
            你的密碼還是教師匯入名單時設定的初始密碼（學號），請盡快<Link to="/profile#password">修改密碼</Link>。
          </p>
        )}
        {children}
      </main>
    </>
  )
}

// 尚未完成的角色首頁先顯示說明
const NEXT = {
  admin: '之後這裡可以管理使用者、課程與影片。',
}

export default function Dashboard() {
  const { user } = useAuth()
  if (user.role === 'teacher') return <Layout><TeacherHome /></Layout>
  if (user.role === 'student') return <Layout><StudentHome /></Layout>
  if (user.role === 'admin') return <Layout><AdminHome /></Layout>
  return (
    <Layout>
      <h2>{user.name}，歡迎回來</h2>
      <p className="muted">{NEXT[user.role]}</p>
    </Layout>
  )
}
