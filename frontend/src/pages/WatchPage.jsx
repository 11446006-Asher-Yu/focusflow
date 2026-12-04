import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import { fmtTime } from '../labels.js'
import ClipPlayer from './ClipPlayer.jsx'
import { Layout } from './Dashboard.jsx'

// 影片跳轉頁：LINE 回答裡的連結 /videos/:id?t=秒數，從該時間點開始播放（權限由後端檢查）
export default function WatchPage() {
  const { videoId } = useParams()
  const [params] = useSearchParams()
  const start = Math.max(0, Number(params.get('t')) || 0)
  const courseId = params.get('course')
  const { user } = useAuth()

  return (
    <Layout>
      <p className="small">
        {courseId && user.role === 'student'
          ? <Link to={`/courses/${courseId}`}>← 課程影片</Link>
          : <Link to={ROLE_HOME[user.role]}>← 回首頁</Link>}
      </p>
      <h2>影片</h2>
      {start > 0 && <p className="muted">從 {fmtTime(start)} 開始播放</p>}
      <ClipPlayer videoId={videoId} start={start} className="watch" courseId={courseId} />
    </Layout>
  )
}
