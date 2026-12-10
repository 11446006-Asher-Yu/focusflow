import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { fmtTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'

// 學生課程頁：影片清單與自己的觀看狀態（學習進度：哪些影片還沒看）
export default function StudentCoursePage() {
  const { courseId } = useParams()
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/videos`)]).then(([c, v]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (v.ok) setVideos(v.data.videos)
      else setError(errorMessage(v))
    })
  }, [courseId])

  if (error) return <Layout><p className="error">{error}</p><p><Link to="/student">回到我的課程</Link></p></Layout>
  if (!course || !videos) return <Layout><p className="muted">載入中…</p></Layout>

  const done = videos.filter((v) => v.watched_at).length
  return (
    <Layout>
      <p className="small"><Link to="/student">← 我的課程</Link></p>
      <div className="heading-row">
        <h2>{course.title}</h2>
        <span className="muted small-inline">看完 {done}／{videos.length}</span>
        <span className="spacer" />
        <Link className="button-link" to={`/courses/${courseId}/practice`}>SQL 練習</Link>
        <Link className="button-link" to={`/courses/${courseId}/teach`}>教 AI 學弟</Link>
        <Link className="button-link" to={`/courses/${courseId}/ask`}>提問</Link>
      </div>
      {course.description && <p className="muted">{course.description}</p>}
      {videos.length === 0 && <p className="muted">這門課還沒有可以觀看的影片。</p>}
      <ol className="list video-list">
        {videos.map((v) => (
          <li key={v.video_id}>
            <Link to={`/videos/${v.video_id}?course=${courseId}`}><strong>{v.title}</strong></Link>
            {v.duration_sec && <span className="muted small-inline">{fmtTime(v.duration_sec)}</span>}
            <span className="spacer" />
            {v.watched_at ? <span className="badge completed">已看完</span>
              : v.viewed_at ? <span className="badge processing">看過</span>
                : <span className="badge queued">還沒看</span>}
          </li>
        ))}
      </ol>
      <p className="muted small">看到影片的 80% 或播完就算看完。</p>
    </Layout>
  )
}
