import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { fmtDateTime, fmtTime } from '../labels.js'
import { VideoPlayer } from './AskPage.jsx'
import { Layout } from './Dashboard.jsx'

const JUNIOR = '小傅'

// 教 AI 學弟（v0.13）：選主題 → 講給學弟聽 → 學弟追問 → 依老師影片內容給回饋
export default function TeachHome() {
  const { courseId } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [course, setCourse] = useState(null)
  const [data, setData] = useState(null)
  const [topics, setTopics] = useState(null)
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
  }, [courseId])

  async function start(e, chosen) {
    e?.preventDefault()
    const t = (chosen ?? topic).trim()
    if (!t || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/courses/${courseId}/teach`, { method: 'POST', body: { topic: t } })
    setBusy(false)
    if (res.ok) navigate(`/teach/${res.data.session_id}`)
    else setError(errorMessage(res))
  }

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}/teach`
  if (error && !course) return <Layout><p className="error">{error}</p><p><Link to={back}>返回</Link></p></Layout>
  if (!course || !data) return <Layout><p className="muted">載入中…</p></Layout>

  return (
    <Layout>
      <p className="small"><Link to={back}>← {user.role === 'student' ? '課程影片' : '回到課程管理'}</Link></p>
      <h2>{course.title}：教 AI 學弟</h2>
      <section className="panel">
        <h3>講給學弟聽，看自己懂多少</h3>
        <p className="muted small">
          選一個主題，用自己的話教學弟「{JUNIOR}」。{JUNIOR}會追問你沒講清楚的地方，
          最多 {data.max_rounds} 輪，結束後依老師影片的內容告訴你講對、漏掉和講錯的地方，並附影片時間點。
          練習只有你看得到；看完回饋後，可以自己決定要不要交給老師。
        </p>
        {!data.ready && <p className="error">這門課的影片還沒有處理完成，暫時無法練習。</p>}
        <form className="askrow" onSubmit={start} style={{ marginTop: 12 }}>
          <input value={topic} maxLength={60} onChange={(e) => setTopic(e.target.value)} disabled={!data.ready || busy}
                 placeholder="想教的主題，例如：第三正規化" aria-label="主題" />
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
            <Link to={`/teach/${s.session_id}`}><strong>{s.topic}</strong></Link>
            {s.status === 'finished'
              ? <span className={`badge ${scoreClass(s.score_total)}`}>{s.score_total} 分</span>
              : <span className="badge processing">進行中</span>}
            {s.shared_at && <span className="tag">已交給老師</span>}
            <span className="spacer" />
            <span className="muted small-inline">{fmtDateTime(s.created_at)}</span>
          </li>
        ))}
      </ul>
    </Layout>
  )
}

function scoreClass(n) {
  if (n === null || n === undefined) return ''
  return n >= 80 ? 'completed' : n >= 60 ? 'queued' : 'failed'
}

// 單一練習：學生進行中／看回饋；教師檢視學生交來的練習（唯讀）
export function TeachSession() {
  const { sessionId } = useParams()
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
    return res.data
  }

  async function send(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    const data = await call('turn', `/api/teach/${sessionId}/turns`, { content: text.trim() })
    if (data) { setText(''); setS(data) }
  }

  async function finish() {
    const data = await call('finish', `/api/teach/${sessionId}/finish`)
    if (data) setS(data)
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
    if (res.ok) navigate(`/courses/${s.course_id}/teach`)
    else setError(errorMessage(res))
  }

  if (!s) return <Layout>{error ? <p className="error">{error}</p> : <p className="muted">載入中…</p>}</Layout>

  const owner = s.viewer === 'owner'
  const active = s.status === 'active'
  const back = owner ? `/courses/${s.course_id}/teach` : `/teacher/courses/${s.course_id}/teach`
  const lastRound = s.rounds_used + 1 >= s.max_rounds

  return (
    <Layout>
      <p className="small"><Link to={back}>← {owner ? '我的練習' : '回到課程管理'}</Link></p>
      <div className="heading-row">
        <h2>教 AI 學弟：{s.topic}</h2>
        <span className="spacer" />
        {owner && !active && (
          <button className={s.shared_at ? 'ghost' : ''} onClick={toggleShare} disabled={!!busy}>
            {s.shared_at ? '收回（不給老師看）' : '交給老師'}
          </button>
        )}
        {owner && <button className="ghost" onClick={remove} disabled={!!busy}>刪除</button>}
      </div>
      {!owner && <p className="muted small">學生：{s.student_name}　交給老師：{fmtDateTime(s.shared_at)}</p>}
      {owner && s.shared_at && <p className="muted small">已在 {fmtDateTime(s.shared_at)} 交給老師。</p>}

      {!active && s.feedback && <Feedback s={s} onPlay={setPlayer} />}

      <h3>對話</h3>
      <div className="qa-main">
        {s.turns.map((t) => (
          <div key={t.seq} className={t.role === 'student' ? 'bubble me' : 'bubble bot'}>
            {t.role === 'junior' && <strong className="who">{JUNIOR}：</strong>}
            <p className="pre">{t.content}</p>
          </div>
        ))}
        {busy === 'turn' && <div className="bubble bot muted">{lastRound ? '評分中…' : `${JUNIOR}思考中…`}</div>}
        {busy === 'finish' && <div className="bubble bot muted">評分中…</div>}
        <div ref={bottom} />
      </div>

      {owner && active && (
        <form className="askbox" onSubmit={send}>
          <textarea rows={4} value={text} maxLength={s.max_chars} onChange={(e) => setText(e.target.value)}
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
      {player && <VideoPlayer clip={player} courseId={s.course_id} onClose={() => setPlayer(null)} />}
    </Layout>
  )
}

function Feedback({ s, onPlay }) {
  const fb = s.feedback
  const byRank = Object.fromEntries(s.sources.map((x) => [x.rank, x]))
  const refs = (used) => (
    <span className="refs">
      {used.map((n) => byRank[n] && (
        <button key={n} className="ref" onClick={() => onPlay(byRank[n])} disabled={!byRank[n].video_id}
                title={byRank[n].excerpt}>
          ▶ {byRank[n].video_title} {fmtTime(byRank[n].start_sec)}{byRank[n].source === 'slide' ? '（投影片）' : ''}
        </button>
      ))}
    </span>
  )
  const scores = [['正確性', s.score_accuracy], ['完整性', s.score_completeness], ['清楚度', s.score_clarity]]
  return (
    <section className="panel teach-feedback">
      <div className="score-row">
        <div className={`score-total ${scoreClass(s.score_total)}`}><strong>{s.score_total}</strong><span>總分</span></div>
        <div className="score-bars">
          {scores.map(([label, n]) => (
            <div key={label} className="score-bar">
              <span>{label}</span>
              <div className="progress"><div style={{ width: `${n}%` }} /><span>{n}</span></div>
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
      <p className="muted small">分數由 AI 依這門課影片的片段評估，僅供參考；點 ▶ 可以看老師怎麼講。</p>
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
      <p className="muted small">學生向 AI 學弟解釋主題後，自己選擇交給老師的練習（沒交的看不到）。分數由 AI 依課程影片評估，僅供參考。</p>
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
