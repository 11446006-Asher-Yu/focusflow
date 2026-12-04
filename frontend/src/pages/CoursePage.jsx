import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage, upload } from '../api.js'
import {
  COURSE_STATUS, SEGMENT_LANGUAGE, SPEECH_LANGUAGE, SPEECH_LANGUAGE_HINT, VIDEO_STATUS, fmtSize, fmtTime,
} from '../labels.js'
import { Layout } from './Dashboard.jsx'
import CourseStatsPanel from './CourseStatsPanel.jsx'
import RosterPanel from './RosterPanel.jsx'

const MAX_MB = 500
const POLL_MS = 5000

// 教師的課程頁：課程狀態、上傳影片、處理進度、重試、查看逐字稿、修課名單
export default function CoursePage() {
  const { courseId } = useParams()
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [c, v] = await Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/videos`)])
    if (!c.ok) { setError(errorMessage(c)); return }
    setCourse(c.data.course)
    if (v.ok) setVideos(v.data.videos)
    setError('')
  }, [courseId])

  useEffect(() => { load() }, [load])

  // 有影片在排隊或處理中時，每 5 秒更新一次
  const busy = videos.some((v) => v.status === 'queued' || v.status === 'processing'
    || ['pending', 'uploading'].includes(v.youtube_upload?.status))
  const [ytReady, setYtReady] = useState(false)
  useEffect(() => {
    api('/api/youtube/ready').then((res) => { if (res.ok) setYtReady(res.data.ready) })
  }, [])
  useEffect(() => {
    if (!busy) return undefined
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [busy, load])

  async function setStatus(status) {
    const res = await api(`/api/courses/${courseId}`, { method: 'PATCH', body: { status } })
    if (res.ok) setCourse(res.data.course)
    else setError(errorMessage(res))
  }

  if (error && !course) {
    return <Layout><p className="error">{error}</p><p><Link to="/teacher">回到我的課程</Link></p></Layout>
  }
  if (!course) return <Layout><p className="muted">載入中…</p></Layout>

  return (
    <Layout>
      <p className="small"><Link to="/teacher">← 我的課程</Link></p>
      <div className="heading-row">
        <h2>{course.title}</h2>
        <span className={`badge ${course.status}`}>{COURSE_STATUS[course.status]}</span>
        <span className="spacer" />
        <Link className="button-link" to={`/courses/${courseId}/ask`}>問答測試</Link>
        {course.status !== 'published' && <button className="ghost" onClick={() => setStatus('published')}>發布</button>}
        {course.status === 'published' && <button className="ghost" onClick={() => setStatus('draft')}>改回草稿</button>}
      </div>
      {course.description && <p className="muted">{course.description}</p>}
      {error && <p className="error">{error}</p>}

      <UploadPanel courseId={courseId} onUploaded={load} />

      <h3>影片</h3>
      {videos.length === 0 && <p className="muted">還沒有影片。</p>}
      <ul className="list videos">
        {videos.map((v) => <VideoRow key={v.video_id} video={v} onChanged={load} ytReady={ytReady} />)}
      </ul>

      <CourseStatsPanel courseId={courseId} />
      <RosterPanel courseId={courseId} />
    </Layout>
  )
}

function UploadPanel({ courseId, onUploaded }) {
  const fileRef = useRef(null)
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [language, setLanguage] = useState('zh')
  const [progress, setProgress] = useState(null)
  const [message, setMessage] = useState(null)

  function pick(e) {
    const f = e.target.files[0] || null
    setMessage(null)
    if (f && f.size > MAX_MB * 1024 * 1024) {
      setMessage({ error: true, text: `檔案 ${fmtSize(f.size)}，超過 ${MAX_MB} MB 上限` })
      e.target.value = ''
      setFile(null)
      return
    }
    setFile(f)
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''))
  }

  async function submit(e) {
    e.preventDefault()
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    fd.append('title', title)
    fd.append('speech_language', language)
    setProgress(0)
    setMessage(null)
    const res = await upload(`/api/courses/${courseId}/videos`, fd, setProgress)
    setProgress(null)
    if (res.ok) {
      setMessage({ error: false, text: res.data.duplicate
          ? '這支影片之前上傳過，已直接加入本課程，不會重新處理（語言沿用之前的設定，可在影片列表更改）。'
          : '上傳完成，已排入處理。' })
      setFile(null)
      setTitle('')
      if (fileRef.current) fileRef.current.value = ''
      onUploaded()
    } else {
      setMessage({ error: true, text: errorMessage(res) })
    }
  }

  return (
    <section className="panel">
      <h3>上傳影片</h3>
      <form onSubmit={submit} className="form">
        <label>影片檔（{MAX_MB} MB 以內）
          <input ref={fileRef} type="file" accept="video/*" onChange={pick} disabled={progress !== null} />
        </label>
        <label>標題<input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={progress !== null} /></label>
        <label>影片語言
          <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={progress !== null}>
            {Object.entries(SPEECH_LANGUAGE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <span className="muted small">{SPEECH_LANGUAGE_HINT[language]}</span>
        </label>
        {progress !== null && (
          <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
            <div style={{ width: `${progress * 100}%` }} />
            <span>{progress < 1 ? `上傳中 ${Math.round(progress * 100)}%` : '檢查影片中…'}</span>
          </div>
        )}
        {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
        <div><button type="submit" disabled={!file || progress !== null}>上傳</button></div>
      </form>
    </section>
  )
}

function VideoRow({ video: v, onChanged, ytReady }) {
  const [segments, setSegments] = useState(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  async function retry() {
    const res = await api(`/api/videos/${v.video_id}/retry`, { method: 'POST' })
    if (res.ok) onChanged()
    else setError(errorMessage(res))
  }

  // 重新辨識：可選同一種語言（套用新的辨識設定），也可改語言（上傳時選錯）
  async function retranscribe(e) {
    const lang = e.target.value
    e.target.value = ''
    if (!lang) return
    const what = lang === v.speech_language ? `以「${SPEECH_LANGUAGE[lang]}」重新辨識` : `改成「${SPEECH_LANGUAGE[lang]}」並重新辨識`
    if (!window.confirm(`${what}？目前的逐字稿會被刪除。`)) return
    const res = await api(`/api/videos/${v.video_id}`, { method: 'PATCH', body: { speech_language: lang } })
    if (res.ok) { setSegments(null); setOpen(false); setError(''); onChanged() }
    else setError(errorMessage(res))
  }

  async function toggle() {
    if (!open && segments === null) {
      const res = await api(`/api/videos/${v.video_id}/segments`)
      if (!res.ok) { setError(errorMessage(res)); return }
      setSegments(res.data.segments)
    }
    setOpen(!open)
  }

  return (
    <li>
      <div className="video-head">
        <strong>{v.title}</strong>
        <span className={`badge ${v.status}`}>{VIDEO_STATUS[v.status]}</span>
        {v.duration_sec && <span className="muted small-inline">{fmtTime(v.duration_sec)}</span>}
        <span className="muted small-inline">
          {SPEECH_LANGUAGE[v.speech_language]}
          {v.detected_languages?.length > 0 && `（辨識出：${v.detected_languages.map((l) => SEGMENT_LANGUAGE[l]).join('、')}）`}
        </span>
        <span className="spacer" />
        {(v.status === 'completed' || v.status === 'failed') && (
          <select aria-label="重新辨識" defaultValue="" onChange={retranscribe} className="compact">
            <option value="">重新辨識…</option>
            {Object.entries(SPEECH_LANGUAGE).map(([k, label]) => (
              <option key={k} value={k}>{k === v.speech_language ? `以${label}重新辨識（目前）` : `改為${label}`}</option>
            ))}
          </select>
        )}
        {v.segment_count > 0 && (
          <button className="ghost" onClick={toggle}>{open ? '收起逐字稿' : `逐字稿（${v.segment_count} 段）`}</button>
        )}
        {v.status === 'failed' && <button onClick={retry}>重試</button>}
      </div>
      {v.status === 'processing' && <p className="muted small">正在辨識語音與建立索引，長影片需要數分鐘。</p>}
      {v.status === 'failed' && <p className="error small">{v.error_message || '處理失敗'}</p>}
      {v.segment_count > 0 && v.embedded_count < v.segment_count && v.status !== 'processing' && (
        <p className="muted small">已向量化 {v.embedded_count}／{v.segment_count} 段</p>
      )}
      <YouTubeStatus video={v} ready={ytReady} onChanged={onChanged} onError={setError} />
      {error && <p className="error small">{error}</p>}
      {open && segments && (
        <ol className="transcript">
          {segments.map((s) => (
            <li key={s.seq}>
              <span className="ts">{fmtTime(s.start_sec)}</span>
              {v.speech_language === 'mixed' && s.language && <span className="lang">{SEGMENT_LANGUAGE[s.language]}</span>}
              {s.text}
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

// YouTube 自動上傳狀態（手冊圖 7-4-9）：上傳結果不影響影片處理狀態，網站在上傳完成前播放主機上的檔案
const YT_MAX_ATTEMPTS = 3

function YouTubeStatus({ video: v, ready, onChanged, onError }) {
  const yu = v.youtube_upload
  const [busy, setBusy] = useState(false)

  async function upload() {
    setBusy(true)
    const res = await api(`/api/videos/${v.video_id}/youtube`, { method: 'POST' })
    setBusy(false)
    if (res.ok) onChanged()
    else onError(errorMessage(res))
  }

  if (v.youtube_video_id) {
    return (
      <p className="small yt-line">
        YouTube：已上傳{yu?.privacy_status === 'unlisted' && '（不公開）'}{' '}
        <a href={`https://youtu.be/${v.youtube_video_id}`} target="_blank" rel="noreferrer">開啟</a>
        {yu?.privacy_status === 'private' && (
          <span className="error">　YouTube 把影片設成「私人」，無法嵌入播放，網站會繼續播放主機上的檔案。</span>
        )}
      </p>
    )
  }
  if (yu?.status === 'pending') return <p className="muted small yt-line">YouTube：等待上傳</p>
  if (yu?.status === 'uploading') return <p className="muted small yt-line">YouTube：上傳中…</p>
  if (yu?.status === 'failed') {
    const canRetry = ready && yu.retryable && yu.attempt_count < YT_MAX_ATTEMPTS
    return (
      <p className="small yt-line">
        <span className="error">YouTube 上傳失敗：{yu.error}</span>{' '}
        {canRetry && <button className="ghost small-btn" onClick={upload} disabled={busy}>重試上傳</button>}
        {!yu.retryable && <span className="muted">（需由管理員到 YouTube Studio 確認）</span>}
      </p>
    )
  }
  if (ready && v.status === 'completed' && v.source_type === 'upload') {
    return (
      <p className="small yt-line">
        <button className="ghost small-btn" onClick={upload} disabled={busy}>{busy ? '排入中…' : '上傳到 YouTube'}</button>
        <span className="muted">　以「不公開」上傳，學生在網站上用 YouTube 播放</span>
      </p>
    )
  }
  return null
}
