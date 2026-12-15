import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api.js'
import { ROLE_HOME, ROLE_LABEL, useAuth } from '../auth.jsx'
import AdminHome from './AdminHome.jsx'
import StudentHome from './StudentHome.jsx'
import TeacherHome from './TeacherHome.jsx'
import { IconBell, IconDown, IconSearch } from '../icons.jsx'
import { CoinBadge, CoinToast } from './CoinBadge.jsx'
import { SoundMenuItem } from '../audio/SoundToggle.jsx'
import { sfx } from '../audio/index.js'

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
export function Layout({ children, hideNavigation = false }) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const { unread: count } = useUnread()
  // 學生有新通知時響一聲（第一次載入的數字不算）
  const lastCount = useRef(null)
  useEffect(() => {
    if (lastCount.current !== null && count > lastCount.current && user?.role === 'student') sfx('notify')
    lastCount.current = count
  }, [count, user?.role])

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
      {!hideNavigation && <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand-link" to={ROLE_HOME[user.role] ?? '/'}><span className="logo-mark" aria-hidden="true">F</span><strong>FocusFlow</strong></Link>
          {user.role === 'student' && <TopSearch />}
          <span className="spacer" />
          {user.role === 'student' && !user.must_change_password && <CoinBadge />}
          <Link className="bell" to="/notifications" aria-label={`通知，${count} 則未讀`} title="通知">
            <IconBell size={22} />{count > 0 && <span className="count">{count > 99 ? '99+' : count}</span>}
          </Link>
          <UserMenu user={user} from={location.pathname} onLogout={logout} />
        </div>
      </header>}
      <main>
        {user.must_change_password && (
          <p className="notice">
            你的密碼還是教師匯入名單時設定的初始密碼（學號），別人只要知道學號就能登入。
            請先<Link to="/profile#password">修改密碼</Link>，改完才能使用其他功能。
          </p>
        )}
        {children}
      </main>
      {user.role === 'student' && <CoinToast />}
    </>
  )
}

// 頂部搜尋（學生）：搜尋自己的課程，結果顯示在首頁
function TopSearch() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const location = useLocation()
  const [q, setQ] = useState(location.pathname === '/student' ? params.get('q') ?? '' : '')
  useEffect(() => { if (location.pathname !== '/student') setQ('') }, [location.pathname])
  function submit(e) {
    e.preventDefault()
    navigate(q.trim() ? `/student?q=${encodeURIComponent(q.trim())}` : '/student')
  }
  return (
    <form className="top-search" role="search" onSubmit={submit}>
      <IconSearch size={18} />
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋課程" aria-label="搜尋我的課程" />
    </form>
  )
}

// 頭像選單：校園地圖、聲音、個人資料、LINE 綁定、回報問題、登出
function UserMenu({ user, from, onLogout }) {
  const [open, setOpenRaw] = useState(false)
  const [closing, setClosing] = useState(false)
  const ref = useRef(null)
  const timer = useRef(null)
  const location = useLocation()
  // 關閉時先播 0.14 秒淡出再移除選單；淡出途中再打開就取消關閉
  function setOpen(v) {
    clearTimeout(timer.current)
    if (v) { setClosing(false); setOpenRaw(true); return }
    setClosing(true)
    timer.current = setTimeout(() => { setOpenRaw(false); setClosing(false) }, 140)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { setOpenRaw(false); setClosing(false) }, [location.pathname])
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div className="user-menu" ref={ref}>
      <button className="avatar-btn" onClick={() => setOpen(!open || closing)} aria-haspopup="menu" aria-expanded={open && !closing} title={user.name}>
        <span className="avatar-name">{user.name}</span>
        <IconDown size={16} />
      </button>
      {open && (
        <div className={`menu${closing ? ' closing' : ''}`} role="menu">
          <div className="menu-head"><strong>{user.name}</strong><span className="tag">{ROLE_LABEL[user.role]}</span></div>
          {!user.must_change_password && ['student', 'teacher'].includes(user.role) && <Link role="menuitem" to="/campus">校園地圖</Link>}
          {!user.must_change_password && ['student', 'teacher'].includes(user.role) && <SoundMenuItem />}
          <Link role="menuitem" to="/profile">個人資料</Link>
          {!user.must_change_password && ['teacher', 'student'].includes(user.role) &&
            <Link role="menuitem" to="/character">我的人物</Link>}
          {user.role === 'student' && !user.must_change_password && <Link role="menuitem" to="/shop">商店</Link>}
          {user.role === 'student' && <Link role="menuitem" to="/line">LINE 綁定</Link>}
          {user.role !== 'admin' && <Link role="menuitem" to="/feedback" state={{ from }}>回報問題</Link>}
          <button role="menuitem" className="menu-logout" onClick={onLogout}>登出</button>
        </div>
      )}
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const Home = { teacher: TeacherHome, student: StudentHome, admin: AdminHome }[user.role]
  return <Layout><Home /></Layout>
}
