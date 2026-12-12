import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { COURSE_STATUS, QUESTION_STATUS, fmtDateTime } from '../labels.js'

export default function TeacherHome() {
  const [courses, setCourses] = useState(null)
  const [stats, setStats] = useState(null)            // 儀表板統計（FR-19）
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  async function load() {
    const [res, st] = await Promise.all([api('/api/courses'), api('/api/stats/teacher')])
    if (res.ok) { setCourses(res.data.courses); setError('') } else setError(errorMessage(res))
    if (st.ok) setStats(st.data)
  }
  useEffect(() => { load() }, [])

  async function create(e) {
    e.preventDefault()
    setFormError('')
    setBusy(true)
    const res = await api('/api/courses', { method: 'POST', body: { title, description } })
    setBusy(false)
    if (res.ok) { setTitle(''); setDescription(''); load() } else setFormError(errorMessage(res))
  }

  const active = courses?.filter((c) => c.status !== 'archived') ?? []
  const archived = courses?.filter((c) => c.status === 'archived') ?? []   // 封存的課收到最下方

  return (
    <>
      <h2>我的課程</h2>
      {error && <p className="error">{error} <button className="ghost" onClick={load}>重試</button></p>}
      {!error && courses === null && <p className="muted">載入中…</p>}
      {courses?.length === 0 && <p className="muted">還沒有課程，先在下方建立一門。</p>}
      {active.length > 0 && <CourseList items={active} stats={stats} />}
      {archived.length > 0 && <>
        <h3 className="muted">已封存</h3>
        <CourseList items={archived} stats={stats} />
      </>}

      {stats?.recent_questions.length > 0 && (
        <section className="panel">
          <h3>學生最近的提問</h3>
          <ul className="list compact">
            {stats.recent_questions.map((q) => (
              <li key={q.question_id}>
                <span>{q.question_text}</span>
                <span className={`badge ${q.status}`}>{QUESTION_STATUS[q.status]}</span>
                <span className="muted small-inline">{q.course_title}・{q.channel === 'line' ? 'LINE' : '網頁'}・{fmtDateTime(q.asked_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel narrow">
        <h3>建立課程</h3>
        <form onSubmit={create} className="form">
          <label>課程名稱<input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label>說明（選填）
            <textarea maxLength={2000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {formError && <p className="error">{formError}</p>}
          <div><button type="submit" disabled={busy}>{busy ? '建立中…' : '建立課程'}</button></div>
        </form>
      </section>
    </>
  )
}

// 課程清單一列：課名、狀態、影片數與近況
function CourseList({ items, stats }) {
  return (
    <ul className="list">
      {items.map((c) => {
        const s = stats?.courses.find((x) => x.course_id === c.course_id)
        return (
          <li key={c.course_id}>
            <Link to={`/teacher/courses/${c.course_id}`}><strong>{c.title}</strong></Link>
            <span className={`badge ${c.status}`}>{COURSE_STATUS[c.status]}</span>
            <span className="muted small-inline">{c.video_count} 支影片</span>
            {s && (
              <span className="muted small-inline">
                ・{s.students} 位學生・平均看完 {s.avg_progress_pct}%・近 7 天提問 {s.questions_7d} 題
                {s.no_match_7d > 0 && <>（{s.no_match_7d} 題無法回答）</>}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
