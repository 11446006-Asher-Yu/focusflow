import { useNavigate } from 'react-router-dom'
import { ROLE_LABEL, useAuth } from '../auth.jsx'

// 各角色儀表板的外框；課程、影片、問答等內容之後的步驟再補上
const NEXT = {
  student: '之後這裡會列出你的修課課程，並可針對影片提問。',
  teacher: '之後這裡可以建立課程、匯入修課名單與上傳影片。',
  admin: '之後這裡可以管理使用者、課程與影片。',
}

export default function Dashboard() {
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
      <main>
        <h2>{user.name}，歡迎回來</h2>
        <p className="muted">{NEXT[user.role]}</p>
      </main>
    </>
  )
}
