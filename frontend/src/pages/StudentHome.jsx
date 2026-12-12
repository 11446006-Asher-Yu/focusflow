import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { QUESTION_STATUS, fmtDateTime, pct } from '../labels.js'
import { CourseCover, SectionTitle } from '../ui.jsx'

// 學生儀表板（手冊 FR-19）：每門課的觀看進度、本週提問數與最近的提問
export default function StudentHome() {
  const [params] = useSearchParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api('/api/stats/student').then((res) => {
      if (res.ok) setData(res.data)
      else setError(errorMessage(res))
    })
  }, [])

  const q = (params.get('q') ?? '').trim()
  const courses = (data?.courses ?? []).filter((c) => !q || c.title.toLowerCase().includes(q.toLowerCase()))
  const started = (c) => c.opened_videos > 0 && c.completed_videos < c.total_videos
  const going = q ? [] : courses.filter(started)
  const rest = q ? courses : courses.filter((c) => !started(c))

  return (
    <>
      {error && <p className="error">{error}</p>}
      {!error && data === null && <p className="muted">載入中…</p>}
      {data?.courses.length === 0 && (
        <section className="empty-hero">
          <h2>還沒有課程</h2>
          <p className="muted">教師把你加入課程並發布後，課程會出現在這裡。</p>
        </section>
      )}
      {q && data && (
        <SectionTitle title={`搜尋「${q}」`} sub={`找到 ${courses.length} 門課`} more="清除搜尋" moreTo="/student" />
      )}
      {going.length > 0 && <>
        <SectionTitle title="繼續學習" sub="上次看到一半的課程" />
        <div className="course-grid">{going.map((c) => <CourseCard key={c.course_id} c={c} />)}</div>
      </>}
      {rest.length > 0 && <>
        {!q && <SectionTitle title={going.length ? '其他課程' : '我的課程'} sub="你修的所有課程" />}
        <div className="course-grid">{rest.map((c) => <CourseCard key={c.course_id} c={c} />)}</div>
      </>}
      {q && data && courses.length === 0 && <p className="muted">沒有符合的課程。</p>}
      {!q && data?.recent_questions.length > 0 && (
        <section className="home-section">
          <SectionTitle title="最近的提問" sub="點問題回到對話" />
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

// 課程卡片：上方封面、下方課名、教師、進度與「繼續上課」
function CourseCard({ c }) {
  const p = pct(c.completed_videos, c.total_videos)
  const to = `/courses/${c.course_id}`
  return (
    <article className="course-card">
      <Link to={to} className="course-card-link" aria-label={c.title}>
        <CourseCover courseId={c.course_id} title={c.title} />
      </Link>
      <div className="course-card-body">
        <Link to={to} className="course-card-title">{c.title}</Link>
        <span className="muted small-inline">授課教師・{c.teacher_name}</span>
        <div className="meter" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}
             aria-label={`${c.title} 觀看進度`}>
          <span style={{ width: `${p}%` }} />
        </div>
        <span className="small-inline muted">
          看完 {c.completed_videos}／{c.total_videos} 支影片・{p}%
          {c.questions_7d > 0 && `・近 7 天提問 ${c.questions_7d} 題`}
        </span>
        <Link className="button-link primary block" to={to}>
          {c.total_videos > 0 && c.completed_videos === c.total_videos ? '複習課程' : c.opened_videos > 0 ? '繼續上課' : '開始上課'}
        </Link>
      </div>
    </article>
  )
}
