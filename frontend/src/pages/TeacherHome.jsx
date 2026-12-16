import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { COURSE_STATUS, QUESTION_STATUS, fmtDateTime, fmtTime } from '../labels.js'

// 學生最近的提問：點一下展開 AI 的回答與引用的影片時間點（不顯示學生姓名）
function RecentQuestion({ q }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState(null)
  async function toggle() {
    setOpen(!open)
    if (!open && !detail) {
      const r = await api(`/api/stats/teacher/questions/${q.question_id}`)
      setDetail(r.ok ? r.data : { error: errorMessage(r) })
    }
  }
  return (
    <li className={`recent-q${open ? ' open' : ''}`}>
      <button type="button" className="recent-q-head" aria-expanded={open} onClick={toggle}>
        <span className="recent-q-text">{q.question_text}</span>
        <span className={`badge ${q.status}`}>{QUESTION_STATUS[q.status]}</span>
        <span className="muted small-inline">{q.course_title}・{q.channel === 'line' ? 'LINE' : '網頁'}・{fmtDateTime(q.asked_at)}</span>
        <span className="recent-q-toggle" aria-hidden="true">{open ? '收起' : '看回答'}</span>
      </button>
      {open && (
        <div className="recent-q-body">
          {!detail && <p className="muted small">載入中…</p>}
          {detail?.error && <p className="error">{detail.error}</p>}
          {detail && !detail.error && <>
            {detail.answer_text
              ? <p className="recent-q-answer">{detail.answer_text}</p>
              : <p className="muted small">{detail.status === 'no_match' ? 'AI 在課程影片裡找不到相關內容，沒有回答。' : '沒有回答內容。'}</p>}
            {detail.from_faq && <p className="muted small">（這題命中常見問題快取）</p>}
            {detail.sources.length > 0 && <div className="recent-q-sources">
              <span className="muted small-inline">引用的影片片段：</span>
              {detail.sources.map((s) => s.video_id
                ? <Link key={s.rank} className="chip" to={`/videos/${s.video_id}?course=${detail.course_id}&t=${Math.floor(Number(s.start_sec))}`}>
                    {s.video_title} {fmtTime(Number(s.start_sec))}{s.source === 'slide' ? '（投影片）' : ''}</Link>
                : <span key={s.rank} className="chip">{s.video_title} {fmtTime(Number(s.start_sec))}</span>)}
            </div>}
          </>}
        </div>
      )}
    </li>
  )
}

// 學生提問清單：依狀態、課程篩選，一次 20 題，「看更多」接著載入更舊的（提問再多也找得到）
const STATUS_FILTERS = [
  { key: '', label: '全部' },
  { key: 'no_match', label: '無法回答' },
  { key: 'answered', label: '已回答' },
]

function QuestionBrowser({ courses }) {
  const [status, setStatus] = useState('')
  const [courseId, setCourseId] = useState('')
  const [page, setPage] = useState(null)        // { questions, has_more, counts }
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const fetchPage = useCallback((before) => {
    const query = new URLSearchParams({ limit: '20' })
    if (status) query.set('status', status)
    if (courseId) query.set('course_id', courseId)
    if (before) query.set('before', String(before))
    return api(`/api/stats/teacher/questions?${query}`)
  }, [status, courseId])

  useEffect(() => {
    let alive = true
    fetchPage(null).then((r) => {
      if (!alive) return
      if (r.ok) { setPage(r.data); setError('') } else setError(errorMessage(r))
    })
    return () => { alive = false }
  }, [fetchPage])

  async function more() {
    const last = page.questions[page.questions.length - 1]
    setLoading(true)
    const r = await fetchPage(last.question_id)
    setLoading(false)
    if (r.ok) setPage((old) => ({ ...r.data, questions: [...old.questions, ...r.data.questions] }))
    else setError(errorMessage(r))
  }

  const counts = page?.counts ?? {}
  const total = Object.values(counts).reduce((sum, n) => sum + Number(n), 0)
  return (
    <section className="panel">
      <div className="question-browser-head">
        <h3>學生的提問</h3>
        {counts.no_match > 0 && status !== 'no_match' && (
          <button type="button" className="question-alert" onClick={() => setStatus('no_match')}>
            有 {counts.no_match} 題 AI 無法回答，看看是不是教材沒講到 →</button>
        )}
      </div>
      <div className="question-filters">
        <div className="segmented" role="group" aria-label="依回答狀態篩選">
          {STATUS_FILTERS.map((f) => (
            <button key={f.key} type="button" className={status === f.key ? 'on' : ''} aria-pressed={status === f.key}
              onClick={() => setStatus(f.key)}>
              {f.label}{page && ` ${f.key ? Number(counts[f.key] ?? 0) : total}`}
            </button>
          ))}
        </div>
        <label className="question-course">課程
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">全部課程</option>
            {courses.map((c) => <option key={c.course_id} value={c.course_id}>{c.title}{c.status === 'archived' ? '（已封存）' : ''}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {page && page.questions.length === 0 && <p className="muted">{status || courseId ? '沒有符合條件的提問。' : '學生還沒有提問。'}</p>}
      {page && page.questions.length > 0 && (
        <ul className="list compact">
          {page.questions.map((q) => <RecentQuestion key={q.question_id} q={q} />)}
        </ul>
      )}
      {!page && !error && <p className="muted small">載入中…</p>}
      {page?.has_more && (
        <div className="question-more">
          <button type="button" className="ghost" disabled={loading} onClick={more}>{loading ? '載入中…' : '看更多'}</button>
          <span className="muted small-inline">已顯示 {page.questions.length} 題</span>
        </div>
      )}
    </section>
  )
}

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

      {stats?.recent_questions.length > 0 && courses && <QuestionBrowser courses={courses} />}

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
