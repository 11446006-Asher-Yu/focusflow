import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { announceReward } from '../coins.js'
import { fmtTime } from '../labels.js'
import ClipPlayer from './ClipPlayer.jsx'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'

// 課程問答頁（手冊 UC-04）：左側對話列表，右側一問一答與引用片段；點引用開啟影片並跳到該時間點
export default function AskPage() {
  const { courseId } = useParams()
  const { user } = useAuth()
  const [course, setCourse] = useState(null)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [player, setPlayer] = useState(null)          // { video_id, video_title, start_sec }

  useEffect(() => {
    api(`/api/courses/${courseId}`).then((c) => {
      if (c.ok) setCourse(c.data.course)
      else setError(errorMessage(c))
    })
  }, [courseId])

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}`
  if (error && !course) return <Layout><p className="error">{error}</p><p><Link to={back}>返回</Link></p></Layout>
  if (!course) return <Layout><p className="muted">載入中…</p></Layout>

  return (
    <Layout>
      <p className="small"><Link to={back}>← {user.role === 'student' ? '回到課程' : '回到課程管理'}</Link></p>
      <div className="heading-row">
        <h2>{course.title}：{user.role === 'student' ? 'AI 提問' : '試問 AI'}</h2>
        <span className="spacer" />
        {status?.remaining != null && <span className="muted small-inline">今天還可以問 {status.remaining}／{status.daily_limit} 題（直接由常見問題回覆的不計）</span>}
        {user.role === 'student' && <Link className="button-link" to={`/line?course=${courseId}`}>在 LINE 提問</Link>}
      </div>
      <AskPanel courseId={courseId} onPlay={setPlayer} onStatus={setStatus} />
      {player && <VideoPlayer clip={player} courseId={courseId} onClose={() => setPlayer(null)} />}
    </Layout>
  )
}

// 問答面板：對話列表、一問一答、提問框。問答頁與課程頁（播放器旁）共用。
// compact：放在播放器旁的窄版——對話列表改成下拉選單，對話區自己捲動
// onPlay(source)：點回答裡的影片片段；onStatus(status)：剩餘提問次數更新時通知外層
// starter：地圖對話裡阿棠幫忙起頭的問句 { text, n }；n 變了就開新對話並填入輸入框
export function AskPanel({ courseId, onPlay, onStatus = null, compact = false, starter = null, onAnswer, speaker }) {
  const [status, setStatusState] = useState(null)
  const [conversations, setConversations] = useState([])
  const [active, setActive] = useState(null)          // 目前對話 id；null = 新對話
  const [questions, setQuestions] = useState([])
  const [seenStarter, setSeenStarter] = useState(null)
  if (starter && starter.n !== seenStarter) {      // 阿棠幫忙起頭的問句：開新對話
    setSeenStarter(starter.n)
    setActive(null)
    setQuestions([])
  }
  const [error, setError] = useState('')
  const endRef = useRef(null)

  const onStatusRef = useRef(onStatus)
  onStatusRef.current = onStatus
  const setStatus = useCallback((st) => { setStatusState(st); onStatusRef.current?.(st) }, [])

  const loadList = useCallback(async () => {
    const res = await api(`/api/courses/${courseId}/conversations`)
    if (res.ok) setConversations(res.data.conversations)
  }, [courseId])

  useEffect(() => {
    api(`/api/courses/${courseId}/qa`).then((s) => {
      if (s.ok) setStatus(s.data)
      else setError(errorMessage(s))
    })
    loadList()
  }, [courseId, loadList, setStatus])

  // 窄版：有新回答時捲到對話底部
  useEffect(() => {
    if (compact) endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [questions, compact])

  async function open(conversationId) {
    setError('')
    if (conversationId === null) { setActive(null); setQuestions([]); return }
    const res = await api(`/api/conversations/${conversationId}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setActive(conversationId)
    setQuestions(res.data.questions)
  }

  async function removeConversation() {
    const conv = conversations.find((c) => c.conversation_id === active)
    if (!window.confirm(`永久刪除對話「${conv?.title ?? ''}」？裡面的問題與回答都會刪除，無法復原。`)) return
    const res = await api(`/api/conversations/${active}`, { method: 'DELETE' })
    if (!res.ok) { setError(errorMessage(res)); return }
    setActive(null)
    setQuestions([])
    loadList()
  }

  function onAnswered(question, newStatus) {
    if (question.status === 'answered') {
      sfx('found')
      onAnswer?.()
    }
    setStatus(newStatus)
    setActive(question.conversation_id)
    setQuestions((qs) => {
      const i = qs.findIndex((q) => q.question_id === question.question_id)
      if (i >= 0) { const copy = [...qs]; copy[i] = question; return copy }
      return [...qs, question]
    })
    loadList()
  }

  if (!status) return error ? <p className="error">{error}</p> : <p className="muted">載入中…</p>

  const thread = (
    <>
      {questions.length === 0 && !speaker && (
        <p className="muted">{compact
          ? '邊看邊問：針對課程影片內容提問，回答附上時間點，點了旁邊的播放器就跳過去。'
          : '針對這門課的影片內容提問，回答會附上影片片段與時間點，點擊就能跳到那一段。'}</p>
      )}
      {questions.map((q) => (
        <QuestionItem key={q.question_id} q={q} onPlay={onPlay} onRetried={onAnswered} speaker={speaker} />
      ))}
      {error && <p className="error">{error}</p>}
    </>
  )
  const box = (
    <AskBox courseId={courseId} conversationId={active} status={status} onAnswered={onAnswered} empty={questions.length === 0}
            disabled={!status.ready || status.remaining === 0} starter={starter} speaker={speaker} />
  )

  if (compact) {
    const ConversationPicker = speaker ? 'details' : 'div'
    return (
      <div className="ask-compact">
        <ConversationPicker className="ask-compact-head">
          {speaker && <summary>先前的提問</summary>}
          <select aria-label="選擇對話" value={active ?? ''} onChange={(e) => open(e.target.value ? Number(e.target.value) : null)}>
            <option value="">＋ 新對話</option>
            {conversations.map((c) => (
              <option key={c.conversation_id} value={c.conversation_id}>{c.title}（{c.question_count}）</option>
            ))}
          </select>
          {active !== null && <button className="ghost small-btn" onClick={removeConversation}>刪除</button>}
        </ConversationPicker>
        {!status.ready && <p className="error small">這門課的影片還沒有處理完成，暫時無法提問。</p>}
        <div className="ask-compact-thread">{thread}<div ref={endRef} /></div>
        {box}
        {status.remaining !== null && <span className="muted small-inline ask-left">今天還可以問 {status.remaining}／{status.daily_limit} 題</span>}
      </div>
    )
  }

  return (
    <>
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
          {active !== null && (
            <div className="heading-row">
              <span className="spacer" />
              <button className="ghost" onClick={removeConversation}>刪除這個對話</button>
            </div>
          )}
          {thread}
          {box}
        </section>
      </div>
    </>
  )
}

function AskBox({ courseId, conversationId, status, onAnswered, disabled, empty, starter = null, speaker }) {
  const { user } = useAuth()
  const [text, setText] = useState('')
  const input = useRef(null)
  const [seenStarter, setSeenStarter] = useState(null)
  if (starter && starter.n !== seenStarter) {      // 帶入問句開頭
    setSeenStarter(starter.n)
    setText(starter.text)
  }
  useEffect(() => {          // 游標放在「」中間，讓學生直接補上名詞
    if (!starter && !speaker) return
    const frame = requestAnimationFrame(() => {
      const node = input.current
      if (!node) return
      const at = starter?.text.indexOf('」') ?? -1
      node.focus({ preventScroll: true })
      if (at >= 0) node.setSelectionRange(at, at)
    })
    return () => cancelAnimationFrame(frame)
  }, [starter, speaker])
  const [topics, setTopics] = useState(null)
  // 還沒問過時，用課程整理出的主題當起頭（點了只填入輸入框，不會直接送出、不扣次數）
  const showStarters = empty && !conversationId && !disabled
  useEffect(() => {
    if (!showStarters || topics !== null) return
    api(`/api/courses/${courseId}/teach/topics`).then((r) => setTopics(r.ok ? r.data.topics.slice(0, 4) : []))
  }, [showStarters, courseId, topics])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const max = status.max_chars
  const Field = speaker ? 'textarea' : 'input'

  async function submit(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/courses/${courseId}/questions`, {
      method: 'POST', body: { question: text.trim(), conversation_id: conversationId },
    })
    setBusy(false)
    if (res.ok) {
      setText('')
      onAnswered(res.data.question, res.data.status)
      if (res.data.reward) announceReward(res.data.reward)     // 問 AI 的學分幣
    }
    else setError(errorMessage(res))
  }

  return (
    <form className="askbox" onSubmit={submit}>
      <div className="askrow" data-multiline={speaker ? 'true' : undefined}>
        {/* 地圖對話裡改用兩行的輸入框，手機上帶入的問句才看得完整；Enter 送出、Shift＋Enter 換行 */}
        <Field ref={input} value={text} maxLength={max} onChange={(e) => setText(e.target.value)} disabled={disabled || busy}
               rows={speaker ? 2 : undefined}
               onKeyDown={speaker ? (e) => {
                 if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form.requestSubmit() }
               } : undefined}
               placeholder={speaker ? `跟${speaker}說說你想問什麼…`
                 : conversationId ? '接著追問…' : '輸入問題，例如：這支影片的重點是什麼？'} aria-label="問題" />
        <button type="submit" disabled={disabled || busy || !text.trim()}>{busy ? '回答中…' : '送出'}</button>
      </div>
      <span className="muted small-inline">{text.length}／{max} 字{status.remaining === 0 && '　今天的提問次數已用完'}
        {user?.role === 'student' && !speaker && '　・老師可以看到提問與 AI 的回答（不會顯示你的姓名）'}</span>
      {showStarters && topics?.length > 0 && !text && (
        <div className="chips">
          <span className="muted small-inline">不知道從哪問起？</span>
          {topics.map((t) => (
            <button type="button" key={t} className="chip" onClick={() => setText(`請說明「${t}」的重點`)}>{t}</button>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </form>
  )
}

function QuestionItem({ q, onPlay, onRetried, speaker }) {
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
        {speaker && <strong className="who">{speaker}</strong>}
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
                {s.source === 'slide' && <span className="tag">投影片</span>}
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

export function VideoPlayer({ clip, courseId, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={clip.video_title} onClick={onClose}>
      <div className="modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="heading-row">
          <strong>{clip.video_title}</strong>
          <span className="muted small-inline">從 {fmtTime(clip.start_sec)} 開始</span>
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>關閉</button>
        </div>
        <ClipPlayer videoId={clip.video_id} start={Number(clip.start_sec) || 0} courseId={courseId} />
      </div>
    </div>
  )
}
