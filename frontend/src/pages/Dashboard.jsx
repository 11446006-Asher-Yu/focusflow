import { useNavigate } from 'react-router-dom'
import { ROLE_LABEL, useAuth } from '../auth.jsx'
import StudentHome from './StudentHome.jsx'
import TeacherHome from './TeacherHome.jsx'

// 共用外框：頂部列（身分、姓名、登出）
export function Layout({ children }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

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
        <span className="muted">{user.name}</span>
        <button className="ghost" onClick={logout}>登出</button>
      </header>
      <main>{children}</main>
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
  return (
    <Layout>
      <h2>{user.name}，歡迎回來</h2>
      <p className="muted">{NEXT[user.role]}</p>
    </Layout>
  )
}
