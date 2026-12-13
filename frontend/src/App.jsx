import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, ROLE_HOME, ROLE_LANDING, useAuth } from './auth.jsx'
import AdminEntry from './pages/AdminEntry.jsx'
import AskPage from './pages/AskPage.jsx'
import CoursePage from './pages/CoursePage.jsx'
import CourseWorldPage, { CampusLandingPage } from './world/CourseWorldPage.jsx'
import CharacterPage from './character/CharacterEditor.jsx'
import Dashboard from './pages/Dashboard.jsx'
import FeedbackPage from './pages/FeedbackPage.jsx'
import ForgotPassword from './pages/ForgotPassword.jsx'
import LinePage from './pages/LinePage.jsx'
import NotificationsPage from './pages/NotificationsPage.jsx'
import Login from './pages/Login.jsx'
import PrivacyPage from './pages/PrivacyPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import WatchPage from './pages/WatchPage.jsx'
import Register from './pages/Register.jsx'
import StudentCoursePage from './pages/StudentCoursePage.jsx'
import TeachHome, { TeachSession } from './pages/TeachPage.jsx'
import PracticeHome, { PracticeSetPage } from './pages/PracticePage.jsx'
import QuizHome from './pages/QuizPage.jsx'
import WalletPage, { ShopPage } from './pages/CoinsPage.jsx'
import PeerMailboxPage, { PeerQuestionPage } from './pages/PeerPage.jsx'
import { Unavailable, Loading } from './pages/Status.jsx'

const StudioPage = lazy(() => import('./world/StudioPage.jsx'))

// 只允許特定角色進入；未登入導回登入頁，角色不符導回自己的首頁
// 未登入時記下原本要去的頁面，登入後回到那裡（例如從 LINE 回答點進影片連結）
function ToLogin() {
  const location = useLocation()
  return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />
}

function RequireRole({ role, children }) {
  const { state, user } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state !== 'authenticated') return <ToLogin />
  if (user.role !== role) return <Navigate to={ROLE_HOME[user.role]} replace />
  if (user.must_change_password) return <Navigate to="/profile#password" replace />
  return children
}

// 任何已登入的角色都可進入（權限由後端逐一檢查）
function RequireAuth({ children }) {
  const { state, user } = useAuth()
  const location = useLocation()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state !== 'authenticated') return <ToLogin />
  // 初始密碼（學號）還沒改：只能停在個人資料頁改密碼（後端也會擋其他 API）
  if (user.must_change_password && location.pathname !== '/profile') return <Navigate to="/profile#password" replace />
  return children
}

function Home() {
  const { state, user } = useAuth()
  if (state === 'initializing') return <Loading />
  if (state === 'unavailable') return <Unavailable />
  if (state === 'authenticated') return <Navigate to={ROLE_LANDING[user.role]} replace />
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
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/admin" element={<AdminEntry />} />
          <Route path="/admin/youtube" element={<AdminEntry />} />
          <Route path="/student" element={<RequireRole role="student"><Dashboard /></RequireRole>} />
          <Route path="/teacher" element={<RequireRole role="teacher"><Dashboard /></RequireRole>} />
          <Route path="/teacher/courses/:courseId" element={<RequireRole role="teacher"><CoursePage /></RequireRole>} />
          <Route path="/teacher/courses/:courseId/:tab" element={<RequireRole role="teacher"><CoursePage /></RequireRole>} />
          <Route path="/line" element={<RequireRole role="student"><LinePage /></RequireRole>} />
          <Route path="/videos/:videoId" element={<RequireAuth><WatchPage /></RequireAuth>} />
          <Route path="/campus" element={<RequireAuth><CampusLandingPage /></RequireAuth>} />
          <Route path="/studio" element={<RequireAuth><Suspense fallback={<Loading />}><StudioPage /></Suspense></RequireAuth>} />
          <Route path="/studio/:ownerId" element={<RequireAuth><Suspense fallback={<Loading />}><StudioPage /></Suspense></RequireAuth>} />
          <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
          <Route path="/character" element={<RequireAuth><CharacterPage /></RequireAuth>} />
          <Route path="/feedback" element={<RequireAuth><FeedbackPage /></RequireAuth>} />
          <Route path="/notifications" element={<RequireAuth><NotificationsPage /></RequireAuth>} />
          <Route path="/courses/:courseId" element={<RequireRole role="student"><StudentCoursePage /></RequireRole>} />
          <Route path="/courses/:courseId/world" element={<RequireAuth><CourseWorldPage /></RequireAuth>} />
          <Route path="/courses/:courseId/ask" element={<RequireAuth><AskPage /></RequireAuth>} />
          <Route path="/courses/:courseId/teach" element={<RequireAuth><TeachHome /></RequireAuth>} />
          <Route path="/teach/:sessionId" element={<RequireAuth><TeachSession /></RequireAuth>} />
          <Route path="/courses/:courseId/practice" element={<RequireAuth><PracticeHome /></RequireAuth>} />
          <Route path="/practice/:setId" element={<RequireAuth><PracticeSetPage /></RequireAuth>} />
          <Route path="/courses/:courseId/quiz" element={<RequireAuth><QuizHome /></RequireAuth>} />
          <Route path="/courses/:courseId/mailbox" element={<RequireAuth><PeerMailboxPage /></RequireAuth>} />
          <Route path="/mailbox/:questionId" element={<RequireAuth><PeerQuestionPage /></RequireAuth>} />
          <Route path="/wallet" element={<RequireRole role="student"><WalletPage /></RequireRole>} />
          <Route path="/shop" element={<RequireRole role="student"><ShopPage /></RequireRole>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
