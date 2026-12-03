import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'

// 學生首頁：列出有效修課、已發布的課程
export default function StudentHome() {
  const [courses, setCourses] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api('/api/courses').then((res) => {
      if (res.ok) setCourses(res.data.courses)
      else setError(errorMessage(res))
    })
  }, [])

  return (
    <>
      <div className="heading-row">
        <h2>我的課程</h2>
        <span className="spacer" />
        <Link className="button-link" to="/line">LINE 綁定</Link>
      </div>
      {error && <p className="error">{error}</p>}
      {!error && courses === null && <p className="muted">載入中…</p>}
      {courses?.length === 0 && <p className="muted">目前沒有課程。教師把你加入課程並發布後，課程會出現在這裡。</p>}
      {courses?.length > 0 && (
        <ul className="list">
          {courses.map((c) => (
            <li key={c.course_id}>
              <Link to={`/courses/${c.course_id}/ask`}><strong>{c.title}</strong></Link>
              <span className="muted small-inline">{c.teacher_name}・{c.video_count} 支影片</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
