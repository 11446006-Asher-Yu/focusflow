import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, useAuth } from '../auth.jsx'
import { fmtTime } from '../labels.js'
import ClipPlayer from './ClipPlayer.jsx'
import { Layout } from './Dashboard.jsx'

// 影片跳轉頁：LINE 回答裡的連結 /videos/:id?t=秒數，從該時間點開始播放（權限由後端檢查）
// 顯示影片名稱與所屬課程；沒帶 ?course 時用後端回傳的第一門可見課程
export default function WatchPage() {
  const { videoId } = useParams()
  const [params] = useSearchParams()
  const start = Math.max(0, Number(params.get('t')) || 0)
  const { user } = useAuth()
  const [loaded, setInfo] = useState(null)

  useEffect(() => {
    let alive = true
    api(`/api/videos/${videoId}/info`).then((r) => { if (alive && r.ok) setInfo(r.data) })
    return () => { alive = false }
  }, [videoId])

  const info = String(loaded?.video_id) === String(videoId) ? loaded : null   // 換影片時不顯示上一支的資訊
  const courses = info?.courses ?? []
  const wanted = Number(params.get('course')) || null
  const course = courses.find((c) => c.course_id === wanted) ?? courses[0] ?? null
  const courseId = course?.course_id ?? wanted
  const student = user.role === 'student'
  const courseUrl = course && (student ? `/courses/${course.course_id}` : `/teacher/courses/${course.course_id}`)

  return (
    <Layout>
      <p className="small">
        {courseUrl
          ? <Link to={courseUrl}>← 回到課程</Link>
          : <Link to={ROLE_HOME[user.role]}>← {ROLE_HOME_LABEL[user.role]}</Link>}
      </p>
      <h2>{info?.title ?? '影片'}</h2>
      {(course || start > 0) && (
        <p className="muted">
          {course && <>課程：{course.title}</>}
          {course && start > 0 && '・'}
          {start > 0 && <>從 {fmtTime(start)} 開始播放</>}
        </p>
      )}
      <ClipPlayer videoId={videoId} start={start} className="watch" courseId={courseId} />
      {student && course && (
        <div className="watch-next">
          <span className="muted small-inline">看完之後：</span>
          <Link className="button-link" to={`/courses/${course.course_id}/ask`}>AI 提問</Link>
          <Link className="button-link" to={`/courses/${course.course_id}/teach`}>教 AI 學弟</Link>
          <Link className="button-link" to={courseUrl}>回到課程</Link>
        </div>
      )}
    </Layout>
  )
}
