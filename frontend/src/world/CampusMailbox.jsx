import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { refreshCoins } from '../coins.js'
import { fmtDateTime, fmtTime } from '../labels.js'
import ClipPlayer from '../pages/ClipPlayer.jsx'
import { recallCampus, rememberCampus } from './campusMemory.js'

// 信箱狀態（看到哪一題、篩選、打到一半的內容）存在瀏覽器裡：離開地圖再回來可以接著做
const memoryKey = (courseId) => `ff-campus-mailbox:${courseId}`
const recallMail = (courseId) => recallCampus(memoryKey(courseId))
const rememberMail = (courseId, changes) => rememberCampus(memoryKey(courseId), changes)
function rememberDraft(courseId, field, key, text) {
  const drafts = { ...(recallMail(courseId)[field] ?? {}) }
  if (text) drafts[key] = text
  else delete drafts[key]
  rememberMail(courseId, { [field]: drafts })
}

const FILTERS = [['open', '待解決'], ['', '全部'], ['resolved', '已解決'], ['mine', '我問的']]

function StatusTag({ status }) {
  if (status === 'resolved') return <span className="mail-tag good">已解決</span>
  if (status === 'hidden') return <span className="mail-tag warn">已隱藏</span>
  return <span className="mail-tag">待解決</span>
}

// 地圖上的交流信箱：在視窗裡就能看問題、提問、回答、採納（老師的推薦／隱藏在課程頁的「交流信箱」分頁）
// initialQuestion：從地圖對話（阿棠邀請回答）進來時，直接打開那一題
export default function CampusMailbox({ courseId, initialQuestion = null }) {
  const { user } = useAuth()
  const [view, setView] = useState(() => {        // list | ask | question
    if (initialQuestion) return { name: 'question', id: initialQuestion }
    const saved = recallMail(courseId).view
    return saved?.name === 'question' || saved?.name === 'ask' ? saved : { name: 'list' }
  })
  const [filter, setFilter] = useState(() => recallMail(courseId).filter ?? 'open')
  useEffect(() => { rememberMail(courseId, { view, filter }) }, [courseId, view, filter])
  const [list, setList] = useState(null)
  const [message, setMessage] = useState(null)

  const load = useCallback(() => api(`/api/courses/${courseId}/peer-questions${filter ? `?status=${filter}` : ''}`).then((r) => {
    if (r.ok) setList(r.data.questions)
    else setMessage({ error: true, text: errorMessage(r) })
  }), [courseId, filter])
  useEffect(() => { load() }, [load])

  const isStudent = user?.role === 'student'
  const manage = user?.role === 'teacher' ? `/teacher/courses/${courseId}/mailbox` : `/courses/${courseId}/mailbox`

  if (view.name === 'ask') {
    return <AskForm courseId={courseId} onCancel={() => { rememberDraft(courseId, 'ask', 'new', ''); setView({ name: 'list' }) }}
      onDone={(id) => { setMessage({ text: '已送出問題，同學回答時你會收到通知。' }); load(); setView({ name: 'question', id }) }} />
  }
  if (view.name === 'question') {
    return <QuestionView id={view.id} courseId={courseId} onBack={() => { setMessage(null); setView({ name: 'list' }); load() }} manage={manage}
      note={message} />
  }

  return (
    <div className="campus-mailbox">
      <div className="mail-toolbar">
        <div className="mail-filters" role="group" aria-label="篩選">
          {FILTERS.filter(([k]) => k !== 'mine' || isStudent).map(([k, label]) => (
            <button key={k} type="button" className={filter === k ? 'mail-chip on' : 'mail-chip'} aria-pressed={filter === k}
              onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        {isStudent && <button type="button" className="mail-primary" onClick={() => { setMessage(null); setView({ name: 'ask' }) }}>我要提問</button>}
      </div>
      {message && <p className={message.error ? 'mail-error' : 'mail-ok'} role="status">{message.text}</p>}
      {list === null && <p role="status">載入中…</p>}
      {list && list.length === 0 && <p>{filter === 'open' ? '目前沒有待解決的問題。' : '沒有符合的問題。'}</p>}
      {list && list.length > 0 && <ul className="campus-mail-list">
        {list.map((q) => <li key={q.peer_question_id}>
          <button type="button" className="mail-item" onClick={() => { setMessage(null); setView({ name: 'question', id: q.peer_question_id }) }}>
            <b>{q.title}</b>
            <span><StatusTag status={q.status} />{q.has_recommended && <span className="mail-tag gold">老師推薦</span>}
              {q.mine ? '我' : q.asker_name}・{q.answer_count} 則回答</span>
          </button>
        </li>)}
      </ul>}
      <p className="campus-mail-hint">
        {isStudent ? '回答被提問者採納或被老師推薦，可以拿到學分幣。' : '推薦好的回答、隱藏不當內容，請到課程頁的「交流信箱」分頁。'}
        {' '}<Link to={manage}>開啟完整頁面</Link>
      </p>
    </div>
  )
}

function AskForm({ courseId, onCancel, onDone }) {
  const draft = recallMail(courseId).ask?.new ?? {}
  const [title, setTitle] = useState(draft.title ?? '')
  const [body, setBody] = useState(draft.body ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { rememberDraft(courseId, 'ask', 'new', title || body ? { title, body } : '') }, [courseId, title, body])
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const r = await api(`/api/courses/${courseId}/peer-questions`, { method: 'POST', body: { title, body } })
    setBusy(false)
    if (r.ok) { rememberDraft(courseId, 'ask', 'new', ''); onDone(r.data.peer_question_id) }
    else setError(errorMessage(r))
  }
  return (
    <form className="campus-mailbox mail-form" onSubmit={submit}>
      <button type="button" className="mail-back" onClick={onCancel}>← 問題清單</button>
      <label>標題<input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：外鍵可以是 NULL 嗎？" /></label>
      <label><span>問題內容 <small>{body.length} / 2000</small></span>
        <textarea required maxLength={2000} rows={4} value={body} onChange={(e) => setBody(e.target.value)}
          placeholder="說明你卡在哪裡、已經試過什麼，同學比較好回答" /></label>
      {error && <p className="mail-error" role="alert">{error}</p>}
      <div className="mail-actions">
        <button type="button" className="ghost" onClick={onCancel}>取消</button>
        <button type="submit" className="mail-primary" disabled={busy || !title.trim() || !body.trim()}>{busy ? '送出中…' : '送出問題'}</button>
      </div>
    </form>
  )
}

function QuestionView({ id, courseId, onBack, manage, note }) {
  const [q, setQ] = useState(null)
  const [reply, setReply] = useState(() => recallMail(courseId).replies?.[id] ?? '')
  const [playing, setPlaying] = useState(false)      // 相關影片在信箱裡展開播放，不離開地圖
  useEffect(() => { rememberDraft(courseId, 'replies', String(id), reply) }, [courseId, id, reply])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(note)

  const load = useCallback(() => api(`/api/peer-questions/${id}`).then((r) => {
    if (r.ok) setQ(r.data)
    else setMessage({ error: true, text: errorMessage(r) })
  }), [id])
  useEffect(() => { load() }, [load])

  async function act(path, body, done) {
    setBusy(true)
    const r = await api(path, { method: 'POST', body })
    setBusy(false)
    if (!r.ok) { setMessage({ error: true, text: errorMessage(r) }); return false }
    setMessage({ text: typeof done === 'function' ? done(r.data) : done })
    refreshCoins()
    load()
    return true
  }

  async function answer(e) {
    e.preventDefault()
    if (await act(`/api/peer-questions/${id}/answers`, { body: reply }, '已送出回答，提問者會收到通知。')) setReply('')
  }

  if (!q) return <div className="campus-mailbox"><button type="button" className="mail-back" onClick={onBack}>← 問題清單</button>
    {message ? <p className="mail-error">{message.text}</p> : <p role="status">載入中…</p>}</div>
  const canAnswer = q.status !== 'hidden' && !q.mine

  return (
    <div className="campus-mailbox">
      <button type="button" className="mail-back" onClick={onBack}>← 問題清單</button>
      <article className="mail-question">
        <h3>{q.title} <StatusTag status={q.status} /></h3>
        <span className="mail-meta">{q.mine ? '我' : q.asker_name}・{fmtDateTime(q.created_at)}
          {q.video_id && <>・<button type="button" className="linkish mail-video-toggle" aria-expanded={playing}
            onClick={() => setPlaying((on) => !on)}>
            {playing ? '收起影片' : `▶ ${q.video_title}${q.start_sec != null ? ` · ${fmtTime(q.start_sec)}` : ''}`}</button></>}</span>
        <p>{q.body}</p>
        {playing && q.video_id && (
          <div className="mail-video">
            <ClipPlayer key={`${q.video_id}:${q.start_sec ?? 0}`} videoId={q.video_id} courseId={q.course_id}
              start={Number(q.start_sec) || 0} />
          </div>
        )}
      </article>
      {message && <p className={message.error ? 'mail-error' : 'mail-ok'} role="status">{message.text}</p>}
      <h4>{q.answers.length} 則回答</h4>
      {q.answers.length === 0 && <p>還沒有人回答，來當第一個吧。</p>}
      <div className="mail-answers">
        {q.answers.filter((a) => !a.hidden_at || q.can_manage).map((a) => (
          <div key={a.answer_id} className={`mail-answer${a.accepted ? ' accepted' : ''}`}>
            <div className="mail-meta">
              <b>{a.mine ? '我' : a.author_name}</b>
              {a.author_role === 'teacher' && <span className="mail-tag">老師</span>}
              {a.accepted && <span className="mail-tag good">提問者採納</span>}
              {a.recommended_at && <span className="mail-tag gold">老師推薦</span>}
              <span>{fmtDateTime(a.created_at)}</span>
            </div>
            <p>{a.body}</p>
            {q.mine && q.status === 'open' && !a.hidden_at && (
              <button type="button" className="mail-primary small" disabled={busy}
                onClick={() => act(`/api/peer-questions/${id}/accept`, { answer_id: a.answer_id },
                  (d) => (d.rewarded ? '已採納，回答的同學拿到學分幣。' : a.author_role === 'teacher' ? '已採納老師的回答。（老師的回答不發學分幣）' : '已採納。（今天已經採納過這位同學，這次不另發學分幣）'))}>採納這則回答</button>
            )}
          </div>
        ))}
      </div>
      {canAnswer && (
        <form className="mail-form" onSubmit={answer}>
          <label><span>我的回答 <small>{reply.length} / 2000</small></span>
            <textarea required maxLength={2000} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="用自己的話說明，附上影片時間點會更清楚" /></label>
          <div className="mail-actions"><button type="submit" className="mail-primary" disabled={busy || !reply.trim()}>送出回答</button></div>
        </form>
      )}
      {q.can_manage && <p className="campus-mail-hint">要推薦或隱藏回答，請到 <Link to={manage}>課程頁的交流信箱</Link>。</p>}
    </div>
  )
}
