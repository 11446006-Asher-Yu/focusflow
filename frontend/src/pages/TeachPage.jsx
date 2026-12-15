import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { announceReward } from '../coins.js'
import { fmtDateTime, fmtTime } from '../labels.js'
import { SectionTitle } from '../ui.jsx'
import { VideoPlayer } from './AskPage.jsx'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'
import '../coins.css'
import './teach-layout.css'

const JUNIOR = '小傅'

// 教 AI 學弟（v0.13）：選主題 → 講給學弟聽 → 學弟追問 → 依老師影片內容給回饋
export default function TeachHome({ embeddedCourseId, onOpenSession, inDialogue = false } = {}) {
  const { courseId: routeCourseId } = useParams()
  const courseId = embeddedCourseId ?? routeCourseId
  const Frame = embeddedCourseId ? Fragment : Layout
  const { user } = useAuth()
  const navigate = useNavigate()
  const [course, setCourse] = useState(null)
  const [data, setData] = useState(null)
  const [topics, setTopics] = useState(null)
  const [assignments, setAssignments] = useState([])
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/teach`)]).then(([c, t]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (t.ok) setData(t.data)
      else setError(errorMessage(t))
    })
    api(`/api/courses/${courseId}/teach/topics`).then((r) => setTopics(r.ok ? r.data.topics : []))
    if (user.role === 'student') {
      api(`/api/courses/${courseId}/teach/assignments`).then((r) => setAssignments(r.ok ? r.data.assignments : []))
    }
  }, [courseId, user.role])

  async function start(e, chosen) {
    e?.preventDefault()
    const t = (chosen ?? topic).trim()
    if (!t || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/courses/${courseId}/teach`, { method: 'POST', body: { topic: t } })
    setBusy(false)
    if (res.ok) openSession(res.data.session_id)
    else setError(errorMessage(res))
  }

  function openSession(id) {
    if (onOpenSession) onOpenSession(id)
    else navigate(`/teach/${id}`)
  }

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}/teach`
  if (error && !data) return <Frame><p className="error">{error}</p>{!embeddedCourseId && <p><Link to={back}>返回</Link></p>}</Frame>
  if (!course || !data) return <Frame><p className="muted">載入中…</p></Frame>

  return (
    <Frame>
      {!embeddedCourseId && <><p className="small"><Link to={back}>← {user.role === 'student' ? '回到課程' : '回到課程管理'}</Link></p><h2>{course.title}：教 AI 學弟</h2></>}
      {assignments.length > 0 && (
        <section className="panel assign-card">
          <SectionTitle as="h3" title="老師出的題目" sub="完成後會自動交給老師（含姓名、完整對話、分數與回饋），可以重做，老師看最高分" />
          <AssignmentList courseId={courseId} items={assignments} onOpenSession={onOpenSession} inDialogue={inDialogue} />
        </section>
      )}
      <section className={inDialogue ? 'novel-teach-start' : 'panel'}>
        {!inDialogue && <><h3>講給學弟聽，看自己懂多少</h3>
        <p className="muted small">
          選一個主題，用自己的話教學弟「{JUNIOR}」。{JUNIOR}會追問你沒講清楚的地方，
          最多 {data.max_rounds} 輪，結束後依老師影片的內容告訴你講對、漏掉和講錯的地方，並附影片時間點。
          練習只有你看得到；看完回饋後，可以自己決定要不要交給老師。
        </p></>}
        {!data.ready && <p className="error">這門課的影片還沒有處理完成，暫時無法練習。</p>}
        <form className="askrow" onSubmit={start} style={{ marginTop: 12 }}>
          <input value={topic} maxLength={60} onChange={(e) => setTopic(e.target.value)} disabled={!data.ready || busy}
                 placeholder={inDialogue ? '你今天想教小傅什麼？'
                   : topics?.length ? `想教的主題，例如：${topics[0]}` : '想教的主題，例如：這週影片教的一個觀念'} aria-label="主題" />
          <button type="submit" disabled={!data.ready || busy || !topic.trim()}>{busy ? '準備中…' : '開始'}</button>
        </form>
        {topics === null && data.ready && <p className="muted small">正在整理這門課的建議主題…</p>}
        {topics?.length > 0 && (
          <div className="chips">
            <span className="muted small-inline">建議主題：</span>
            {topics.map((t) => (
              <button key={t} className="chip" disabled={!data.ready || busy} onClick={() => start(null, t)}>{t}</button>
            ))}
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      <h3>我的練習</h3>
      {data.sessions.length === 0 && <p className="muted">還沒有練習紀錄。</p>}
      <ul className="list">
        {data.sessions.map((s) => (
          <li key={s.session_id}>
            {onOpenSession ? <button className="linkish" onClick={() => openSession(s.session_id)}>{s.topic}</button>
              : <Link to={`/teach/${s.session_id}`}><strong>{s.topic}</strong></Link>}
            {s.status === 'finished'
              ? <span className={`badge ${scoreClass(s.score_total)}`}>{s.score_total} 分</span>
              : <span className="badge processing">進行中</span>}
            {s.assignment_id && <span className="tag">老師出的題目</span>}
            {s.shared_at && <span className="tag">已交給老師</span>}
            <span className="spacer" />
            <span className="muted small-inline">{fmtDateTime(s.created_at)}</span>
          </li>
        ))}
      </ul>
    </Frame>
  )
}

// 學生看到的「老師出的題目」清單：開始前提醒會自動交給老師；進行中的可以繼續，完成的可以重做
export function AssignmentList({ courseId, items, onOpenSession, inDialogue = false }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(null)

  function openSession(id) {
    if (onOpenSession) onOpenSession(id)
    else navigate(`/teach/${id}`)
  }

  async function begin(a, confirmed = false) {
    if (a.active_session_id) { openSession(a.active_session_id); return }
    if (inDialogue && !confirmed) { setPending(a); return }
    if (!inDialogue && !window.confirm(`開始「${a.topic}」？\n\n這是老師出的題目：練習結束、看完回饋時，會自動交給老師（老師看得到你的姓名、完整對話、分數與回饋），交出後不能收回。可以重做，老師看你的最高分。`)) return
    setBusy(a.assignment_id)
    setError('')
    const res = await api(`/api/courses/${courseId}/teach`, { method: 'POST', body: { assignment_id: a.assignment_id } })
    setBusy(null)
    if (res.ok) { setPending(null); openSession(res.data.session_id) }
    else setError(errorMessage(res))
  }

  return (
    <>
      <ul className="list assign-list">
        {items.map((a) => {
          const late = a.due_at && new Date(a.due_at) < new Date()
          return (
            <li key={a.assignment_id}>
              <div className="assign-main">
                <strong>{a.topic}</strong>
                {a.instructions && <span className="muted small-inline">{a.instructions}</span>}
                <span className="small-inline">
                  {a.due_at
                    ? <span className={late && !a.attempts ? 'error' : 'muted'}>截止：{fmtDateTime(a.due_at)}{late && !a.attempts ? '（已過，仍可作答，會標示遲交）' : ''}</span>
                    : <span className="muted">沒有截止時間</span>}
                </span>
              </div>
              <span className="spacer" />
              {a.attempts > 0 && <span className={`badge ${scoreClass(a.best_score)}`}>最高 {a.best_score} 分・{a.attempts} 次</span>}
              <button className={a.attempts > 0 ? 'ghost' : ''} disabled={busy !== null} onClick={() => begin(a)}>
                {busy === a.assignment_id ? '準備中…' : a.active_session_id ? '繼續' : a.attempts > 0 ? '再練一次' : '開始'}
              </button>
            </li>
          )
        })}
      </ul>
      {pending && (
        <div className="novel-consent">
          <p>要開始「{pending.topic}」嗎？完成後會自動把姓名、完整對話、分數與回饋交給老師。交出後不能收回，可以重做，老師看最高分。</p>
          <button type="button" disabled={busy !== null} onClick={() => begin(pending, true)}>開始這次解說</button>
          <button type="button" className="ghost" disabled={busy !== null} onClick={() => setPending(null)}>再等等</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </>
  )
}

function scoreClass(n) {
  if (n === null || n === undefined) return ''
  return n >= 80 ? 'completed' : n >= 60 ? 'queued' : 'failed'
}

// 單一練習：學生進行中／看回饋；教師檢視學生交來的練習（唯讀）
export function TeachSession({ embeddedSessionId, onBack, onPlayClip, onFinished, inDialogue = false } = {}) {
  const { sessionId: routeSessionId } = useParams()
  const sessionId = embeddedSessionId ?? routeSessionId
  const Frame = embeddedSessionId ? Fragment : Layout
  const navigate = useNavigate()
  const [s, setS] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')            // '' | 'turn' | 'finish' | 'share'
  const [error, setError] = useState('')
  const [player, setPlayer] = useState(null)
  const bottom = useRef(null)

  useEffect(() => {
    api(`/api/teach/${sessionId}`).then((r) => (r.ok ? setS(r.data) : setError(errorMessage(r))))
  }, [sessionId])

  // 進行中才捲到最新一句；已完成的練習從上方的回饋開始看
  useEffect(() => {
    if (s?.status === 'active') bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [s?.status, s?.turns?.length, busy])

  async function call(kind, path, body) {
    setBusy(kind)
    setError('')
    const res = await api(path, { method: 'POST', body })
    setBusy('')
    if (!res.ok) { setError(errorMessage(res)); return null }
    if ((kind === 'turn' || kind === 'finish') && res.data?.status === 'finished') onFinished?.()
    if (res.data?.status === 'finished' && res.data.coins_earned > 0) {
      announceReward({ amount: res.data.coins_earned, label: '教 AI 學弟' })    // 評分完成的學分幣
    }
    return res.data
  }

  async function send(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    const data = await call('turn', `/api/teach/${sessionId}/turns`, { content: text.trim() })
    if (data) {
      setText('')
      setS(data)
      if (data.status === 'finished') sfx('score')
    }
  }

  async function finish() {
    const data = await call('finish', `/api/teach/${sessionId}/finish`)
    if (data) { setS(data); sfx('score') }
  }

  async function toggleShare() {
    const sharing = !s.shared_at
    const msg = sharing
      ? '交給老師？老師會看到這次練習的完整對話、分數與回饋（含你的姓名）。之後仍可收回或刪除。'
      : '收回這次練習？老師將看不到它。'
    if (!window.confirm(msg)) return
    const data = await call('share', `/api/teach/${sessionId}/share`, { shared: sharing })
    if (data) setS({ ...s, shared_at: data.shared_at })
  }

  async function remove() {
    if (!window.confirm(`永久刪除「${s.topic}」這次練習？對話、分數與回饋都會刪除${s.shared_at ? '，老師也看不到' : ''}，無法復原。`)) return
    const res = await api(`/api/teach/${sessionId}`, { method: 'DELETE' })
    if (!res.ok) setError(errorMessage(res))
    else if (onBack) onBack()
    else navigate(`/courses/${s.course_id}/teach`)
  }

  if (!s) return <Frame>{error ? <p className="error">{error}</p> : <p className="muted">載入中…</p>}{error && onBack && <button className="ghost" onClick={onBack}>回到我的練習</button>}</Frame>

  const owner = s.viewer === 'owner'
  const active = s.status === 'active'
  const back = owner ? `/courses/${s.course_id}/teach` : `/teacher/courses/${s.course_id}/teach`
  const lastRound = s.rounds_used + 1 >= s.max_rounds

  return (
    <Frame>
      {onBack ? <button className="linkish teach-back" onClick={onBack}>← 我的練習</button>
        : <p className="small"><Link to={back}>← {owner ? '我的練習' : '回到課程管理'}</Link></p>}
      <div className="heading-row teach-heading">
        {inDialogue ? <strong className="teach-topic">{s.topic}</strong> : <h2>教 AI 學弟：{s.topic}</h2>}
        <span className="spacer" />
        {owner && !active && !s.assignment_id && (
          <button className={s.shared_at ? 'ghost' : ''} onClick={toggleShare} disabled={!!busy}>
            {s.shared_at ? '收回（不給老師看）' : '交給老師'}
          </button>
        )}
      </div>
      {!owner && <p className="muted small">學生：{s.student_name}　交給老師：{fmtDateTime(s.shared_at)}</p>}
      {owner && s.assignment_id && active && <p className="muted small">這是老師出的題目：結束並看完回饋時會自動交給老師。</p>}
      {owner && s.shared_at && <p className="muted small">已在 {fmtDateTime(s.shared_at)} 交給老師{s.assignment_id ? '（老師出的題目，不能收回；想重做可以回到題目再練一次）' : ''}。</p>}

      {!active && s.feedback && <Feedback s={s} onPlay={onPlayClip ?? setPlayer} />}

      {/* 練習中：對話直接展開；已評分：先看回饋，對話紀錄收起來，要看再點開 */}
      {active ? <>
        {!inDialogue && <h3>對話</h3>}
        <Transcript turns={s.turns} busy={busy} lastRound={lastRound} bottom={bottom} />
      </> : (
        <details className="teach-transcript">
          <summary>對話紀錄（{s.turns.length} 則）</summary>
          <Transcript turns={s.turns} busy={busy} lastRound={lastRound} bottom={bottom} />
        </details>
      )}

      {owner && active && (
        <form className="askbox" onSubmit={send}>
          <textarea rows={inDialogue ? 2 : 4} value={text} maxLength={s.max_chars} onChange={(e) => setText(e.target.value)}
                    disabled={!!busy} placeholder={`用自己的話解釋給${JUNIOR}聽…`} aria-label="你的解釋" />
          <div className="row-actions" style={{ marginTop: 0 }}>
            <button type="submit" disabled={!!busy || !text.trim()}>
              {lastRound ? '送出並看回饋' : '送出'}
            </button>
            <button type="button" className="ghost" onClick={finish} disabled={!!busy || s.rounds_used === 0}>
              結束並看回饋
            </button>
            <span className="muted small-inline">
              第 {Math.min(s.rounds_used + 1, s.max_rounds)}／{s.max_rounds} 次解釋　{text.length}／{s.max_chars} 字
            </span>
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {owner && !active && <div className="teach-danger">
        <button type="button" className="linkish" onClick={remove} disabled={!!busy}>刪除這次練習</button>
      </div>}
      {player && <VideoPlayer clip={player} courseId={s.course_id} onClose={() => setPlayer(null)} />}
    </Frame>
  )
}

function Transcript({ turns, busy, lastRound, bottom }) {
  return (
    <div className="qa-main teach-turns">
      {turns.map((t) => (
        <div key={t.seq} className={t.role === 'student' ? 'bubble me' : 'bubble bot'}>
          <strong className="who">{t.role === 'junior' ? `${JUNIOR}：` : '你：'}</strong>
          <p className="pre">{t.content}</p>
        </div>
      ))}
      {busy === 'turn' && <div className="bubble bot muted">{lastRound ? '評分中…' : `${JUNIOR}思考中…`}</div>}
      {busy === 'finish' && <div className="bubble bot muted">評分中…</div>}
      <div ref={bottom} />
    </div>
  )
}

function Feedback({ s, onPlay }) {
  const fb = s.feedback
  const byRank = Object.fromEntries(s.sources.map((x) => [x.rank, x]))
  // 片段都來自同一支影片時，標籤只寫時間，影片名稱在下面寫一次；來自多支影片才在標籤加上簡短片名
  const titles = [...new Set(s.sources.map((x) => x.video_title).filter(Boolean))]
  const short = (title) => (title.length > 10 ? `${title.slice(0, 10)}…` : title)
  const refs = (used) => (
    <span className="refs">
      {used.map((n) => byRank[n] && (
        <button key={n} type="button" className="ref" onClick={() => onPlay(byRank[n])} disabled={!byRank[n].video_id}
                title={`${byRank[n].video_title ?? ''} ${fmtTime(byRank[n].start_sec)}\n${byRank[n].excerpt ?? ''}`}
                aria-label={`看影片「${byRank[n].video_title ?? ''}」${fmtTime(byRank[n].start_sec)} 的片段`}>
          ▶ {titles.length > 1 && byRank[n].video_title ? `${short(byRank[n].video_title)} ` : ''}{fmtTime(byRank[n].start_sec)}{byRank[n].source === 'slide' ? '（投影片）' : ''}
        </button>
      ))}
    </span>
  )
  const scores = [['正確性', s.score_accuracy], ['完整性', s.score_completeness], ['清楚度', s.score_clarity]]
  return (
    <section className="panel teach-feedback">
      <div className="score-row">
        <div className="score-total-wrap">
          <div className={`score-total ${scoreClass(s.score_total)}`}><strong>{s.score_total}</strong><span>總分</span></div>
          {s.coins_earned > 0 && <span className="tag gold">獲得 {s.coins_earned} 學分幣</span>}
        </div>
        <div className="score-bars">
          {scores.map(([label, n]) => (
            <div key={label} className="score-bar teach-score-bar">
              <span>{label}</span>
              <div className="progress" role="img" aria-label={`${label} ${n} 分`}><div style={{ width: `${n}%` }} /></div>
              <b>{n}</b>
            </div>
          ))}
        </div>
      </div>
      {fb.summary && <p>{fb.summary}</p>}
      {fb.correct.length > 0 && <>
        <h4>講對的地方</h4>
        <ul className="fb-list good">{fb.correct.map((x, i) => <li key={i}>{x.point} {refs(x.used)}</li>)}</ul>
      </>}
      {fb.missing.length > 0 && <>
        <h4>漏掉的重點</h4>
        <ul className="fb-list miss">{fb.missing.map((x, i) => <li key={i}>{x.point} {refs(x.used)}</li>)}</ul>
      </>}
      {fb.wrong.length > 0 && <>
        <h4>講錯或不精確的地方</h4>
        <ul className="fb-list bad">
          {fb.wrong.map((x, i) => (
            <li key={i}><s>{x.point}</s> → {x.correction} {refs(x.used)}</li>
          ))}
        </ul>
      </>}
      <p className="muted small">
        {titles.length === 1 && <>▶ 的片段都出自「{titles[0]}」。</>}分數由 AI 依這門課影片的片段評估，僅供參考；點 ▶ 可以看老師怎麼講。
      </p>
    </section>
  )
}

// 教師課程頁：學生交來的教學練習
export function TeachReviewPanel({ courseId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/courses/${courseId}/teach/shared`).then((r) => (r.ok ? setData(r.data) : setError(errorMessage(r))))
  }, [courseId])

  return (
    <section className="panel">
      <h3>教 AI 學弟：學生交來的練習</h3>
      <p className="muted small">學生自己選擇交給老師的練習，以及老師出的題目（完成後自動交來）；學生自己練習、沒交的看不到。分數由 AI 依課程影片評估，僅供參考。</p>
      {error && <p className="error">{error}</p>}
      {data && data.sessions.length === 0 && <p className="muted">目前還沒有學生交來的練習。</p>}
      {data && data.sessions.length > 0 && <>
        <h4>各主題平均</h4>
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>主題</th><th>人次</th><th>學生數</th><th>總分</th><th>正確</th><th>完整</th><th>清楚</th></tr></thead>
            <tbody>
              {data.by_topic.map((t) => (
                <tr key={t.topic}>
                  <td>{t.topic}</td><td>{t.n}</td><td>{t.students}</td><td>{t.avg_total}</td>
                  <td>{t.avg_accuracy}</td><td>{t.avg_completeness}</td><td>{t.avg_clarity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.gaps.length > 0 && <>
          <h4>學生最近漏掉或講錯的重點</h4>
          <ul className="fb-list">
            {data.gaps.map((g, i) => (
              <li key={i}>
                <span className={`tag ${g.kind === 'wrong' ? 'warn' : ''}`}>{g.kind === 'wrong' ? '講錯' : '漏掉'}</span>{' '}
                <span className="muted">{g.topic}：</span>{g.point}{g.correction ? ` → ${g.correction}` : ''}
              </li>
            ))}
          </ul>
        </>}
        <h4>練習紀錄</h4>
        <ul className="list">
          {data.sessions.map((s) => (
            <li key={s.session_id}>
              <Link to={`/teach/${s.session_id}`}><strong>{s.topic}</strong></Link>
              <span className="muted small-inline">{s.student_name}</span>
              {s.assignment_id && <span className="tag">老師出的題目</span>}
              <span className={`badge ${scoreClass(s.score_total)}`}>{s.score_total} 分</span>
              <span className="spacer" />
              <span className="muted small-inline">{fmtDateTime(s.shared_at)}</span>
            </li>
          ))}
        </ul>
      </>}
    </section>
  )
}

// 教師：出「教 AI 學弟」題目、看每題的完成狀況（v0.16）
export function TeachAssignmentsPanel({ courseId }) {
  const [items, setItems] = useState(null)
  const [topics, setTopics] = useState([])
  const [form, setForm] = useState({ topic: '', instructions: '', due_date: '' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [open, setOpen] = useState(null)          // 展開的題目 id
  const [showForm, setShowForm] = useState(false)  // 出題表單預設收起，先看已出的題目

  function load() {
    api(`/api/courses/${courseId}/teach/assignments`).then((r) => {
      if (r.ok) setItems(r.data.assignments)
      else setMessage({ error: true, text: errorMessage(r) })
    })
  }
  useEffect(() => {
    load()
    api(`/api/courses/${courseId}/teach/topics`).then((r) => setTopics(r.ok ? r.data.topics : []))
  }, [courseId])   // eslint-disable-line react-hooks/exhaustive-deps

  async function create(e) {
    e.preventDefault()
    if (!form.topic.trim() || busy) return
    setBusy(true)
    setMessage(null)
    const res = await api(`/api/courses/${courseId}/teach/assignments`, {
      method: 'POST', body: { topic: form.topic.trim(), instructions: form.instructions.trim(), due_date: form.due_date || null },
    })
    setBusy(false)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setForm({ topic: '', instructions: '', due_date: '' })
    setShowForm(false)
    setMessage({ error: false, text: res.data.notified
      ? `已出題，並通知 ${res.data.notified} 位修課學生（網站通知）。`
      : '已出題。課程還沒發布或還沒有學生，沒有發通知；發布後學生在課程頁看得到。' })
    load()
  }

  return (
    <section className="panel">
      <h3>教 AI 學弟：老師出題</h3>
      <p className="muted small">
        出一個主題請學生講給 AI 學弟聽。學生會收到網站通知、在課程頁看到題目；完成後自動交給老師（開始前會提醒學生）。
        可以重做，這裡看每位學生的最高分。
      </p>
      <div className="tab-toolbar">
        <button onClick={() => setShowForm(!showForm)} aria-expanded={showForm}>{showForm ? '收起' : '＋ 出新題目'}</button>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
      <div className={showForm ? 'split-2 in-panel' : ''}>
      {showForm && <form className="form" onSubmit={create}>
        <label>主題（60 字以內）
          <input value={form.topic} maxLength={60} onChange={(e) => setForm({ ...form, topic: e.target.value })}
                 placeholder={topics.length ? `例如：${topics[0]}` : '例如：這週影片教的一個觀念'} disabled={busy} />
        </label>
        {topics.length > 0 && (
          <div className="chips">
            <span className="muted small-inline">從影片整理的建議主題：</span>
            {topics.map((t) => (
              <button type="button" key={t} className="chip" onClick={() => setForm({ ...form, topic: t })} disabled={busy}>{t}</button>
            ))}
          </div>
        )}
        <label>給學生的說明（選填，500 字以內）
          <textarea rows={2} maxLength={500} value={form.instructions} disabled={busy}
                    onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                    placeholder="例如：請舉一個自己生活中的例子" />
        </label>
        <label>截止日（選填；當天 23:59 截止，過了仍可作答但會標示遲交）
          <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} disabled={busy} />
          {form.due_date && <span className="muted small">截止時間：{fmtDue(form.due_date)} 23:59</span>}
        </label>
        <div className="row-actions"><button type="submit" disabled={busy || !form.topic.trim()}>{busy ? '出題中…' : '出題並通知學生'}</button></div>
      </form>}

      <div>
      {items && items.length === 0 && <p className="muted">還沒有出過題目。</p>}
      {items && items.length > 0 && (
        <ul className="list assign-list">
          {items.map((a) => (
            <li key={a.assignment_id} className="assign-row">
              <div className="assign-head">
                <button className="linkish" onClick={() => setOpen(open === a.assignment_id ? null : a.assignment_id)}
                        aria-expanded={open === a.assignment_id}>
                  <strong>{a.topic}</strong>
                </button>
                {a.closed_at && <span className="tag">已關閉</span>}
                <span className="spacer" />
                <span className="small-inline">完成 {a.done}／{a.students}</span>
                {a.avg_best !== null && <span className={`badge ${scoreClass(a.avg_best)}`}>平均最高 {a.avg_best} 分</span>}
                <span className="muted small-inline">{a.due_at ? `截止 ${fmtDateTime(a.due_at)}` : '無截止'}</span>
              </div>
              {open === a.assignment_id && <AssignmentDetail id={a.assignment_id} onChanged={load} />}
            </li>
          ))}
        </ul>
      )}
      </div>
      </div>
    </section>
  )
}

function AssignmentDetail({ id, onChanged }) {
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  function load() {
    api(`/api/teach/assignments/${id}`).then((r) => (r.ok ? setD(r.data) : setMessage({ error: true, text: errorMessage(r) })))
  }
  useEffect(load, [id])   // eslint-disable-line react-hooks/exhaustive-deps

  async function act(method, path, body, done) {
    setBusy(true)
    setMessage(null)
    const res = await api(path, { method, body })
    setBusy(false)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return null }
    if (done) setMessage({ error: false, text: done(res.data) })
    onChanged()
    return res.data
  }

  if (!d) return message ? <p className="error">{message.text}</p> : <p className="muted small">載入中…</p>
  const a = d.assignment
  const pending = d.students.filter((s) => s.attempts === 0)

  async function remind() {
    if (!window.confirm(`提醒還沒完成的 ${pending.length} 位學生？會發一則網站通知。`)) return
    await act('POST', `/api/teach/assignments/${id}/remind`, undefined, (r) => `已提醒 ${r.notified} 位學生。`)
  }
  async function toggleClose() {
    const closing = !a.closed_at
    if (!window.confirm(closing ? '關閉這個題目？學生將看不到、也不能再開始；已完成的紀錄保留。' : '重新開放這個題目？')) return
    if (await act('PATCH', `/api/teach/assignments/${id}`, { closed: closing })) load()
  }
  async function remove() {
    if (!window.confirm(`刪除題目「${a.topic}」？學生已交來的練習會保留在下方「學生交來的練習」，但不再屬於這個題目。`)) return
    await act('DELETE', `/api/teach/assignments/${id}`)
  }

  return (
    <div className="assign-detail">
      {a.instructions && <p className="small"><span className="muted">說明：</span>{a.instructions}</p>}
      <div className="row-actions" style={{ marginTop: 0 }}>
        <button onClick={remind} disabled={busy || !!a.closed_at || pending.length === 0}>提醒還沒做的學生（{pending.length}）</button>
        <button className="ghost" onClick={toggleClose} disabled={busy}>{a.closed_at ? '重新開放' : '關閉題目'}</button>
        <button className="ghost" onClick={remove} disabled={busy}>刪除</button>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
      {d.students.length === 0
        ? <p className="muted small">這門課還沒有修課學生。</p>
        : (
          <div className="table-wrap">
            <table className="roster">
              <thead><tr><th>學生</th><th>狀態</th><th>最高分</th><th>次數</th><th>第一次完成</th></tr></thead>
              <tbody>
                {d.students.map((s) => (
                  <tr key={s.user_id}>
                    <td>{s.name}</td>
                    <td>{s.attempts === 0 ? <span className="tag warn">還沒做</span>
                      : s.late ? <span className="tag warn">遲交</span> : <span className="tag">已完成</span>}</td>
                    <td>{s.best_session_id ? <Link to={`/teach/${s.best_session_id}`}>{s.best_score} 分</Link> : '—'}</td>
                    <td>{s.attempts || '—'}</td>
                    <td className="muted">{s.first_done_at ? fmtDateTime(s.first_done_at) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {d.gaps.length > 0 && <>
        <h4>這題學生常漏掉或講錯的重點</h4>
        <ul className="fb-list">
          {d.gaps.map((g, i) => (
            <li key={i}>
              <span className={`tag ${g.kind === 'wrong' ? 'warn' : ''}`}>{g.kind === 'wrong' ? '講錯' : '漏掉'}</span>{' '}
              {g.point}{g.correction ? ` → ${g.correction}` : ''}
            </li>
          ))}
        </ul>
      </>}
    </div>
  )
}

// 日期欄的顯示格式跟著瀏覽器語言（可能是 dd/mm/yyyy），另外用台灣習慣的寫法再顯示一次
function fmtDue(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  const week = '日一二三四五六'[new Date(y, m - 1, d).getDay()]
  return `${y} 年 ${m} 月 ${d} 日（週${week}）`
}
