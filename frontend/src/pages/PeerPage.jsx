import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { refreshCoins } from '../coins.js'
import { fmtDateTime, fmtTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'
import '../coins.css'

const FILTERS = [['', '全部'], ['open', '待解決'], ['resolved', '已解決'], ['mine', '我問的']]

// 交流信箱：同一門課的同學互相提問與回答（回答被採納、被老師推薦可以拿學分幣）
export default function PeerMailboxPage() {
  const { courseId } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState([])
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/courses/${courseId}`).then((r) => (r.ok ? setCourse(r.data.course) : setError(errorMessage(r))))
    api(`/api/courses/${courseId}/videos`).then((r) => { if (r.ok) setVideos(r.data.videos ?? []) })
  }, [courseId])

  async function ask(e) {
    e.preventDefault()
    setBusy(true)
    const body = { title: form.title, body: form.body }
    if (form.video_id) {
      body.video_id = Number(form.video_id)
      const [m, s] = form.at.split(/[:：]/).map(Number)
      if (form.at && Number.isFinite(m)) body.start_sec = (Number.isFinite(s) ? m * 60 + s : m * 60)
    }
    const r = await api(`/api/courses/${courseId}/peer-questions`, { method: 'POST', body })
    setBusy(false)
    if (!r.ok) { setError(errorMessage(r)); return }
    navigate(`/mailbox/${r.data.peer_question_id}`)
  }

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}`
  if (user.role === 'teacher') return <Navigate to={`/teacher/courses/${courseId}/mailbox`} replace />
  if (error && !course) return <Layout><p className="error">{error}</p><p><Link to={back}>返回</Link></p></Layout>

  return (
    <Layout>
      <p className="small"><Link to={back}>← {user.role === 'student' ? '回到課程' : '回到課程管理'}</Link></p>
      <div className="heading-row">
        <h2>{course?.title ?? '…'}：交流信箱</h2>
        <span className="spacer" />
        {user.role === 'student' && !form && <button onClick={() => setForm({ title: '', body: '', video_id: '', at: '' })}>我要提問</button>}
      </div>
      <p className="muted small">
        {user.role === 'student'
          ? '看不懂的地方問問同學；你的回答被提問者採納或被老師推薦，可以拿到學分幣。'
          : '老師可以推薦好的回答（學生會拿到學分幣），也可以隱藏不當內容（已發的學分幣會扣回）。'}
      </p>
      {error && <p className="error">{error}</p>}
      {form && (
        <form className="panel peer-form" onSubmit={ask}>
          <h3>提出問題</h3>
          <label className="peer-field">
            <span>標題</span>
            <input required maxLength={80} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：外鍵可以是 NULL 嗎？" />
          </label>
          <label className="peer-field">
            <span>問題內容 <small>{form.body.length} / 2000</small></span>
            <textarea required maxLength={2000} rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="說明你卡在哪裡、已經試過什麼，同學比較好回答" />
          </label>
          <div className="peer-form-row">
            <label className="peer-field">
              <span>相關影片（選填）</span>
              <select value={form.video_id} onChange={(e) => setForm({ ...form, video_id: e.target.value, at: e.target.value ? form.at : '' })}>
                <option value="">不指定</option>
                {videos.map((v) => <option key={v.video_id} value={v.video_id}>{v.title}</option>)}
              </select>
            </label>
            <label className="peer-field peer-time">
              <span>時間點（分:秒）</span>
              <input value={form.at} disabled={!form.video_id} onChange={(e) => setForm({ ...form, at: e.target.value })}
                placeholder="3:20" pattern="\d{1,3}([:：]\d{1,2})?" />
            </label>
          </div>
          <div className="peer-form-actions">
            <button type="button" className="ghost" onClick={() => setForm(null)}>取消</button>
            <button disabled={busy}>{busy ? '送出中…' : '送出問題'}</button>
          </div>
        </form>
      )}
      <PeerQuestionList courseId={courseId} role={user.role} onError={setError} />
    </Layout>
  )
}

// 問題清單＋篩選（學生的交流信箱頁、老師課程頁的「交流信箱」分頁共用）
export function PeerQuestionList({ courseId, role, onError, initialFilter = '', onLoaded }) {
  const [data, setData] = useState(null)
  const [filter, setFilter] = useState(initialFilter)
  const load = useCallback(() => api(`/api/courses/${courseId}/peer-questions${filter ? `?status=${filter}` : ''}`).then((r) => {
    if (r.ok) { setData(r.data); onLoaded?.(filter, r.data.questions) }
    else onError?.(errorMessage(r))
  }), [courseId, filter, onError, onLoaded])
  useEffect(() => { load() }, [load])

  return (
    <>
      <div className="shop-filter" role="group" aria-label="篩選">
        {FILTERS.filter(([k]) => k !== 'mine' || role === 'student').map(([k, label]) => (
          <button key={k} className={filter === k ? 'chip on' : 'chip'} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {!data && <p className="muted">載入中…</p>}
      {data && data.questions.length === 0 && <p className="muted">{filter ? '沒有符合的問題。' : '還沒有人提問。'}</p>}
      {data && data.questions.length > 0 && (
        <ul className="peer-list">
          {data.questions.map((q) => (
            <li key={q.peer_question_id}>
              <Link to={`/mailbox/${q.peer_question_id}`}>
                <strong>{q.title}</strong>
                <span className="meta">
                  {q.status === 'resolved' ? <span className="tag good">已解決</span>
                    : q.status === 'hidden' ? <span className="tag warn">已隱藏</span> : <span className="tag">待解決</span>}
                  {q.has_recommended && <span className="tag gold">老師推薦</span>}
                  <span>{q.mine ? '我' : q.asker_name}・{fmtDateTime(q.created_at)}</span>
                  <span>{q.answer_count} 則回答</span>
                  {q.video_title && <span>{q.video_title}{q.start_sec != null ? ` ${fmtTime(q.start_sec)}` : ''}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// 單一問題：內容、回答、採納、老師推薦／隱藏
export function PeerQuestionPage() {
  const { questionId } = useParams()
  const { user } = useAuth()
  const [q, setQ] = useState(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = useCallback(() => api(`/api/peer-questions/${questionId}`).then((r) => {
    if (r.ok) setQ(r.data)
    else setMessage({ error: true, text: errorMessage(r) })
  }), [questionId])
  useEffect(() => { load() }, [load])

  async function act(path, body, done) {
    setBusy(true)
    const r = await api(path, { method: 'POST', body })
    setBusy(false)
    if (!r.ok) { setMessage({ error: true, text: errorMessage(r) }); return null }
    if (done) setMessage({ text: typeof done === 'function' ? done(r.data) : done })
    refreshCoins()
    load()
    return r.data
  }

  async function answer(e) {
    e.preventDefault()
    if (await act(`/api/peer-questions/${questionId}/answers`, { body: reply }, '已送出回答，提問者會收到通知。')) setReply('')
  }

  if (!q) return <Layout>{message ? <p className="error">{message.text}</p> : <p className="muted">載入中…</p>}</Layout>
  const canAnswer = q.status !== 'hidden' && !q.mine

  return (
    <Layout>
      <p className="small"><Link to={user.role === 'teacher' ? `/teacher/courses/${q.course_id}/mailbox` : `/courses/${q.course_id}/mailbox`}>← 交流信箱</Link></p>
      <div className="heading-row">
        <h2>{q.title}</h2>
        {q.status === 'resolved' ? <span className="tag good">已解決</span> : q.status === 'hidden' ? <span className="tag warn">已隱藏</span> : <span className="tag">待解決</span>}
        <span className="spacer" />
        {q.can_manage && q.status !== 'hidden' &&
          <button className="ghost" disabled={busy} onClick={() => act(`/api/peer-questions/${questionId}/hide`, undefined, '已隱藏這個問題。')}>隱藏問題</button>}
      </div>
      <section className="panel">
        <p className="muted small">{q.mine ? '我' : q.asker_name}・{fmtDateTime(q.created_at)}
          {q.video_id && <>・<Link to={`/videos/${q.video_id}?course=${q.course_id}${q.start_sec != null ? `&t=${Math.floor(q.start_sec)}` : ''}`}>
            {q.video_title}{q.start_sec != null ? ` ${fmtTime(q.start_sec)}` : ''}</Link></>}
        </p>
        <p className="peer-body">{q.body}</p>
      </section>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      <h3>{q.answers.length} 則回答</h3>
      {q.answers.length === 0 && <p className="muted">還沒有人回答。</p>}
      <div className="list">
        {q.answers.map((a) => (
          <article key={a.answer_id} className={`peer-answer${a.accepted ? ' accepted' : ''}${a.hidden_at ? ' hidden' : ''}`}>
            <div className="head">
              <strong>{a.mine ? '我' : a.author_name}</strong>
              {a.author_role === 'teacher' && <span className="tag">老師</span>}
              {a.accepted && <span className="tag good">提問者採納</span>}
              {a.recommended_at && <span className="tag gold">老師推薦</span>}
              {a.hidden_at && <span className="tag warn">已隱藏</span>}
              <span>{fmtDateTime(a.created_at)}</span>
            </div>
            <p>{a.body}</p>
            <div className="row-actions">
              {q.mine && q.status === 'open' && !a.hidden_at && (
                <button disabled={busy} onClick={() => act(`/api/peer-questions/${questionId}/accept`, { answer_id: a.answer_id },
                  (d) => (d.rewarded ? '已採納，回答的同學拿到學分幣。' : a.author_role === 'teacher' ? '已採納老師的回答。（老師的回答不發學分幣）' : '已採納。（今天已經採納過這位同學，這次不另發學分幣）'))}>採納這則回答</button>
              )}
              {q.can_manage && !a.hidden_at && !a.recommended_at && (
                <button className="ghost" disabled={busy} onClick={() => act(`/api/peer-answers/${a.answer_id}/recommend`, undefined,
                  (d) => (d.rewarded ? '已推薦，回答的學生拿到學分幣。' : '已推薦。'))}>推薦</button>
              )}
              {q.can_manage && !a.hidden_at && (
                <button className="ghost" disabled={busy} onClick={() => act(`/api/peer-answers/${a.answer_id}/hide`, undefined,
                  (d) => (d.reversed > 0 ? `已隱藏，扣回 ${d.reversed} 學分幣。` : '已隱藏。'))}>隱藏</button>
              )}
              {q.can_manage && a.hidden_at && (
                <button className="ghost" disabled={busy} onClick={() => act(`/api/peer-answers/${a.answer_id}/unhide`, undefined,
                  '已取消隱藏（扣回的學分幣不會自動補回，需要的話可在「學分幣」分頁手動發放）。')}>取消隱藏</button>
              )}
            </div>
          </article>
        ))}
      </div>
      {canAnswer && (
        <form className="panel peer-form" onSubmit={answer}>
          <label className="peer-field">
            <span>我的回答 <small>{reply.length} / 2000</small></span>
            <textarea required maxLength={2000} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="用自己的話說明，附上影片時間點會更清楚" />
          </label>
          <div className="peer-form-actions">
            <button disabled={busy || !reply.trim()}>送出回答</button>
          </div>
        </form>
      )}
      {q.mine && q.status === 'open' && <p className="muted small">收到滿意的回答時按「採納這則回答」，回答的同學會拿到學分幣。</p>}
    </Layout>
  )
}
