import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { QUESTION_STATUS, fmtDateTime, pct } from '../labels.js'

// 學生儀表板（手冊 FR-19）：每門課的觀看進度、本週提問數與最近的提問
export default function StudentHome() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api('/api/stats/student').then((res) => {
      if (res.ok) setData(res.data)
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
      {!error && data === null && <p className="muted">載入中…</p>}
      {data?.courses.length === 0 && <p className="muted">目前沒有課程。教師把你加入課程並發布後，課程會出現在這裡。</p>}
      {data?.courses.length > 0 && (
        <div className="cards">
          {data.courses.map((c) => {
            const p = pct(c.completed_videos, c.total_videos)
            return (
              <section key={c.course_id} className="stat-card">
                <Link to={`/courses/${c.course_id}`}><strong>{c.title}</strong></Link>
                <span className="muted small-inline">{c.teacher_name}</span>
                <div className="meter" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}
                     aria-label={`${c.title} 觀看進度`}>
                  <span style={{ width: `${p}%` }} />
                </div>
                <span className="small-inline">
                  看完 {c.completed_videos}／{c.total_videos} 支影片
                  {c.total_videos - c.opened_videos > 0 && <span className="muted">（{c.total_videos - c.opened_videos} 支還沒開啟）</span>}
                </span>
                <span className="muted small-inline">近 7 天提問 {c.questions_7d} 題</span>
                <div className="row-actions">
                  <Link className="button-link" to={`/courses/${c.course_id}`}>看影片</Link>
                  <Link className="button-link" to={`/courses/${c.course_id}/ask`}>提問</Link>
                  <Link className="button-link" to={`/courses/${c.course_id}/teach`}>教 AI 學弟</Link>
                  <Link className="button-link" to={`/courses/${c.course_id}/practice`}>SQL 練習</Link>
                </div>
              </section>
            )
          })}
        </div>
      )}
      {data?.recent_questions.length > 0 && (
        <section className="panel">
          <h3>最近的提問</h3>
          <ul className="list compact">
            {data.recent_questions.map((q) => (
              <li key={q.question_id}>
                {q.can_open
                  ? <Link to={`/courses/${q.course_id}/ask`}>{q.question_text}</Link>
                  : <span>{q.question_text}<span className="muted small-inline">（課程已封存或已退選）</span></span>}
                <span className={`badge ${q.status}`}>{QUESTION_STATUS[q.status]}</span>
                <span className="muted small-inline">{q.course_title}・{q.channel === 'line' ? 'LINE' : '網頁'}・{fmtDateTime(q.asked_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
