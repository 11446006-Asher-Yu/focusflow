import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { fmtTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'

// 課程問答頁（手冊 UC-04）：左側對話列表，右側一問一答與引用片段；點引用開啟影片並跳到該時間點
export default function AskPage() {
  const { courseId } = useParams()
  const { user } = useAuth()
  const [course, setCourse] = useState(null)
  const [status, setStatus] = useState(null)
  const [conversations, setConversations] = useState([])
  const [active, setActive] = useState(null)          // 目前對話 id；null = 新對話
  const [questions, setQuestions] = useState([])
  const [error, setError] = useState('')
  const [player, setPlayer] = useState(null)          // { video_id, video_title, start_sec }

  const loadList = useCallback(async () => {
    const res = await api(`/api/courses/${courseId}/conversations`)
    if (res.ok) setConversations(res.data.conversations)
  }, [courseId])

  useEffect(() => {
    (async () => {
      const [c, s] = await Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/qa`)])
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (s.ok) setStatus(s.data)
      loadList()
    })()
  }, [courseId, loadList])

  async function open(conversationId) {
    setError('')
    if (conversationId === null) { setActive(null); setQuestions([]); return }
    const res = await api(`/api/conversations/${conversationId}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setActive(conversationId)
    setQuestions(res.data.questions)
  }

  function onAnswered(question, newStatus) {
    setStatus(newStatus)
    setActive(question.conversation_id)
    setQuestions((qs) => {
      const i = qs.findIndex((q) => q.question_id === question.question_id)
      if (i >= 0) { const copy = [...qs]; copy[i] = question; return copy }
      return [...qs, question]
    })
    loadList()
  }

  const back = user.role === 'student' ? '/student' : `/teacher/courses/${courseId}`
  if (error && !course) return <Layout><p className="error">{error}</p><p><Link to={back}>返回</Link></p></Layout>
  if (!course || !status) return <Layout><p className="muted">載入中…</p></Layout>

  return (
    <Layout>
      <p className="small"><Link to={back}>← {user.role === 'student' ? '我的課程' : '回到課程管理'}</Link></p>
      <div className="heading-row">
        <h2>{course.title}：課程問答</h2>
        <span className="spacer" />
        {status.remaining !== null && <span className="muted small-inline">今天還可以問 {status.remaining}／{status.daily_limit} 題</span>}
        {status.remaining === null && <span className="muted small-inline">教師測試不限次數</span>}
        {user.role === 'student' && <Link className="button-link" to={`/line?course=${courseId}`}>在 LINE 提問</Link>}
      </div>
      {!status.ready && <p className="error">這門課的影片還沒有處理完成，暫時無法提問。</p>}

      <div className="qa">
        <aside className="qa-side">
          <button className={active === null ? 'conv on' : 'conv'} onClick={() => open(null)}>＋ 新對話</button>
          {conversations.map((c) => (
            <button key={c.conversation_id} className={active === c.conversation_id ? 'conv on' : 'conv'}
                    onClick={() => open(c.conversation_id)} title={c.title}>
              {c.title}<span className="muted small-inline">（{c.question_count}）</span>
            </button>
          ))}
        </aside>

        <section className="qa-main">
          {questions.length === 0 && (
            <p className="muted">針對這門課的影片內容提問，回答會附上影片片段與時間點，點擊就能跳到那一段。</p>
          )}
          {questions.map((q) => (
            <QuestionItem key={q.question_id} q={q} onPlay={setPlayer} onRetried={onAnswered} />
          ))}
          {error && <p className="error">{error}</p>}
          <AskBox courseId={courseId} conversationId={active} status={status} onAnswered={onAnswered}
                  disabled={!status.ready || status.remaining === 0} />
        </section>
      </div>

      {player && <VideoPlayer clip={player} onClose={() => setPlayer(null)} />}
    </Layout>
  )
}

function AskBox({ courseId, conversationId, status, onAnswered, disabled }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const max = status.max_chars

  async function submit(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/courses/${courseId}/questions`, {
      method: 'POST', body: { question: text.trim(), conversation_id: conversationId },
    })
    setBusy(false)
    if (res.ok) { setText(''); onAnswered(res.data.question, res.data.status) }
    else setError(errorMessage(res))
  }

  return (
    <form className="askbox" onSubmit={submit}>
      <div className="askrow">
        <input value={text} maxLength={max} onChange={(e) => setText(e.target.value)} disabled={disabled || busy}
               placeholder={conversationId ? '接著追問…' : '輸入問題，例如：什麼是外鍵？'} aria-label="問題" />
        <button type="submit" disabled={disabled || busy || !text.trim()}>{busy ? '回答中…' : '送出'}</button>
      </div>
      <span className="muted small-inline">{text.length}／{max} 字{status.remaining === 0 && '　今天的提問次數已用完'}</span>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

function QuestionItem({ q, onPlay, onRetried }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function retry() {
    setBusy(true)
    const res = await api(`/api/questions/${q.question_id}/retry`, { method: 'POST' })
    setBusy(false)
    if (res.ok) onRetried(res.data.question, res.data.status)
    else setError(errorMessage(res))
  }

  return (
    <div className="qa-item">
      <div className="bubble me">{q.question_text}</div>
      <div className={`bubble bot ${q.status}`}>
        {q.status === 'failed' ? (
          <>
            <span>{q.error_message}</span>{' '}
            <button className="ghost" onClick={retry} disabled={busy}>{busy ? '產生中…' : '重新產生'}</button>
          </>
        ) : (
          <>
            <p>{q.answer_text}</p>
            {q.status === 'no_match' && <p className="muted small">可以換個說法，或問課程影片裡講過的內容。</p>}
            {q.from_faq && <span className="tag">常見問題</span>}
          </>
        )}
        {q.sources?.length > 0 && (
          <div className="sources">
            {q.sources.map((s) => (
              <button key={s.rank} className="source" onClick={() => onPlay(s)} disabled={!s.video_id}>
                <span className="ts">▶ {fmtTime(s.start_sec)}</span>
                <strong>{s.video_title}</strong>
                <span className="excerpt">{s.excerpt}</span>
              </button>
            ))}
          </div>
        )}
        {error && <p className="error small">{error}</p>}
      </div>
    </div>
  )
}

function VideoPlayer({ clip, onClose }) {
  const ref = useRef(null)
  const [url, setUrl] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api(`/api/videos/${clip.video_id}/play`).then((res) => {
      if (!alive) return
      if (res.ok) setUrl(res.data.url)
      else setError(errorMessage(res))
    })
    return () => { alive = false }
  }, [clip.video_id])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function seek() {
    if (ref.current) {
      ref.current.currentTime = Number(clip.start_sec) || 0
      ref.current.play().catch(() => { /* 瀏覽器不允許自動播放時由使用者按播放 */ })
    }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={clip.video_title} onClick={onClose}>
      <div className="modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="heading-row">
          <strong>{clip.video_title}</strong>
          <span className="muted small-inline">從 {fmtTime(clip.start_sec)} 開始</span>
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>關閉</button>
        </div>
        {error && <p className="error">{error}</p>}
        {url && <video ref={ref} src={url} controls preload="metadata" onLoadedMetadata={seek} />}
      </div>
    </div>
  )
}
