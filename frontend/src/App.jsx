import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, ROLE_HOME, useAuth } from './auth.jsx'
import AdminEntry from './pages/AdminEntry.jsx'
import AskPage from './pages/AskPage.jsx'
import CoursePage from './pages/CoursePage.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Login from './pages/Login.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import Register from './pages/Register.jsx'
import { Unavailable, Loading } from './pages/Status.jsx'

// 只允許特定角色進入；未登入導回登入頁，角色不符導回自己的首頁
function RequireRole({ role, children }) {
  const { state, user } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state !== 'authenticated') return <Navigate to="/login" replace />
  if (user.role !== role) return <Navigate to={ROLE_HOME[user.role]} replace />
  return children
}

// 任何已登入的角色都可進入（權限由後端逐一檢查）
function RequireAuth({ children }) {
  const { state } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state !== 'authenticated') return <Navigate to="/login" replace />
  return children
}

function Home() {
  const { state, user } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state === 'authenticated') return <Navigate to={ROLE_HOME[user.role]} replace />
  return <Navigate to="/login" replace />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/admin" element={<AdminEntry />} />
          <Route path="/student" element={<RequireRole role="student"><Dashboard /></RequireRole>} />
          <Route path="/teacher" element={<RequireRole role="teacher"><Dashboard /></RequireRole>} />
          <Route path="/teacher/courses/:courseId" element={<RequireRole role="teacher"><CoursePage /></RequireRole>} />
          <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
          <Route path="/courses/:courseId/ask" element={<RequireAuth><AskPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
