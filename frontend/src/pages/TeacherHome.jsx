import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { COURSE_STATUS } from '../labels.js'

export default function TeacherHome() {
  const [courses, setCourses] = useState(null)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  async function load() {
    const res = await api('/api/courses')
    if (res.ok) { setCourses(res.data.courses); setError('') } else setError(errorMessage(res))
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

  return (
    <>
      <h2>我的課程</h2>
      {error && <p className="error">{error} <button className="ghost" onClick={load}>重試</button></p>}
      {!error && courses === null && <p className="muted">載入中…</p>}
      {courses?.length === 0 && <p className="muted">還沒有課程，先在下方建立一門。</p>}
      {courses?.length > 0 && (
        <ul className="list">
          {courses.map((c) => (
            <li key={c.course_id}>
              <Link to={`/teacher/courses/${c.course_id}`}><strong>{c.title}</strong></Link>
              <span className={`badge ${c.status}`}>{COURSE_STATUS[c.status]}</span>
              <span className="muted small-inline">{c.video_count} 支影片</span>
            </li>
          ))}
        </ul>
      )}

      <section className="panel">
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
