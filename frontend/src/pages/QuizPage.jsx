import { Fragment, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { fmtTime, stripCitations } from '../labels.js'
import { VideoPlayer } from './AskPage.jsx'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'

// 觀念測驗練習區（v0.17）：單選、是非、填空（含數值誤差）、簡答（AI 依老師的參考答案評分）
const QTYPE = { choice: '單選題', truefalse: '是非題', fill: '填空題', short: '簡答題' }
const LETTER = (i) => String.fromCharCode(65 + i)

function answerSummary(q) {
  if (q.qtype === 'choice') return `(${LETTER(q.correct_option)}) ${q.options[q.correct_option]}`
  if (q.qtype === 'truefalse') return q.correct_bool ? '對' : '錯'
  if (q.qtype === 'fill') {
    const parts = [...(q.accepted_answers || [])]
    if (q.numeric_answer !== null) parts.unshift(`${Number(q.numeric_answer)}${q.tolerance ? `（±${Number(q.tolerance)}）` : ''}`)
    return parts.join('、')
  }
  return q.reference_answer
}

// ---------------------------------------------------------------- 教師：出題與審核

export function QuizManagePanel({ courseId, videos }) {
  const [items, setItems] = useState(null)
  const [editing, setEditing] = useState(null)      // 'new' | question_id
  const [message, setMessage] = useState(null)

  function load() {
    api(`/api/courses/${courseId}/quiz`).then((r) => (r.ok ? setItems(r.data.questions) : setMessage({ error: true, text: errorMessage(r) })))
  }
  useEffect(load, [courseId])   // eslint-disable-line react-hooks/exhaustive-deps

  async function patch(q, body, done) {
    const res = await api(`/api/quiz/questions/${q.question_id}`, { method: 'PATCH', body })
    if (res.ok) { load(); if (done) setMessage({ error: false, text: done }) }
    else setMessage({ error: true, text: errorMessage(res) })
  }
  async function remove(q) {
    if (!window.confirm(`刪除這一題？${q.attempts ? `學生的 ${q.attempts} 次作答紀錄也會一起刪除，` : ''}無法復原。`)) return
    const res = await api(`/api/quiz/questions/${q.question_id}`, { method: 'DELETE' })
    if (res.ok) load()
    else setMessage({ error: true, text: errorMessage(res) })
  }
  async function publishAll() {
    const drafts = items.filter((q) => q.status === 'draft')
    if (!window.confirm(`上架全部 ${drafts.length} 題草稿？請確認都看過答案與解析。`)) return
    for (const q of drafts) await api(`/api/quiz/questions/${q.question_id}`, { method: 'PATCH', body: { status: 'published' } })
    load()
  }

  const drafts = items?.filter((q) => q.status === 'draft').length ?? 0
  return (
    <>
      <QuizDraftPanel courseId={courseId} onDrafted={(n) => { load(); setMessage({ error: false, text: `AI 出了 ${n} 題草稿，在下方清單，請逐題確認答案後再上架。` }) }} />
      <section className="panel">
        <div className="heading-row">
          <h3>觀念測驗題目</h3>
          <span className="spacer" />
          <Link className="button-link" to={`/courses/${courseId}/quiz`}>學生畫面預覽</Link>
          {drafts > 0 && <button className="ghost" onClick={publishAll}>全部上架（{drafts}）</button>}
          <button onClick={() => setEditing('new')} disabled={editing === 'new'}>新增題目</button>
        </div>
        <p className="muted small">草稿只有你看得到；上架後學生在課程頁的「觀念測驗」作答。學生作答前看不到答案，作答後會看到正確答案、解析與影片時間點。</p>
        {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
        {editing === 'new' && (
          <QuestionEditor courseId={courseId} videos={videos} onCancel={() => setEditing(null)}
                          onSaved={() => { setEditing(null); load() }} />
        )}
        {items && items.length === 0 && editing !== 'new' && <p className="muted">還沒有題目。可以請 AI 依影片內容出題，或自己新增。</p>}
        {items?.map((q, i) => (
          <div key={q.question_id} className="quiz-q">
            {editing === q.question_id
              ? <QuestionEditor courseId={courseId} videos={videos} initial={q} onCancel={() => setEditing(null)}
                                onSaved={() => { setEditing(null); load() }} />
              : <>
                <div className="heading-row">
                  <strong>第 {i + 1} 題</strong>
                  <span className="tag">{QTYPE[q.qtype]}</span>
                  <span className={`badge ${q.status === 'published' ? 'completed' : 'queued'}`}>{q.status === 'published' ? '已上架' : '草稿'}</span>
                  {q.ai_generated && <span className="tag">AI 出題</span>}
                  <span className="spacer" />
                  {q.students > 0 && <span className="muted small-inline">{q.students} 人作答・{q.solved} 人答對</span>}
                </div>
                <p className="prompt">{q.prompt}</p>
                {q.qtype === 'choice' && <ol className="small" type="A">{q.options.map((o, k) => <li key={k}>{o}</li>)}</ol>}
                <p className="small"><span className="muted">{q.qtype === 'short' ? '參考答案：' : '答案：'}</span>{answerSummary(q)}</p>
                {q.qtype === 'short' && q.rubric && <p className="small"><span className="muted">評分重點：</span>{q.rubric}</p>}
                {q.explanation && <p className="small"><span className="muted">解析：</span>{q.explanation}</p>}
                {q.video_id && <p className="small muted">對應影片：{q.video_title} {fmtTime(q.start_sec)}</p>}
                <div className="row-actions" style={{ marginTop: 4 }}>
                  {q.status === 'draft'
                    ? <button onClick={() => patch(q, { status: 'published' })}>上架</button>
                    : <button className="ghost" onClick={() => patch(q, { status: 'draft' })}>下架</button>}
                  <button className="ghost" onClick={() => setEditing(q.question_id)}>編輯</button>
                  <button className="ghost" onClick={() => remove(q)}>刪除</button>
                </div>
              </>}
          </div>
        ))}
      </section>
    </>
  )
}

function QuizDraftPanel({ courseId, onDrafted }) {
  const [focus, setFocus] = useState('')
  const [count, setCount] = useState(5)
  const [types, setTypes] = useState(['choice', 'truefalse'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    if (!focus.trim() || !types.length || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/courses/${courseId}/quiz/draft`, { method: 'POST', body: { focus: focus.trim(), count, qtypes: types } })
    setBusy(false)
    if (res.ok) { setFocus(''); onDrafted(res.data.questions.length) }
    else setError(errorMessage(res))
  }

  return (
    <section className="panel narrow">
      <h3>請 AI 依影片出題</h3>
      <p className="muted small">AI 會找出影片中和測驗重點有關的片段來出題，每題標上對應的影片時間點。出好的題目都是草稿，請確認答案正確再上架。</p>
      <form className="form" onSubmit={submit}>
        <label>測驗重點<input value={focus} maxLength={100} onChange={(e) => setFocus(e.target.value)} disabled={busy}
                            placeholder="例如：第三章 供給與需求、損益兩平點的計算" /></label>
        <div className="chips">
          <span className="muted small-inline">題型：</span>
          {Object.entries(QTYPE).map(([k, label]) => (
            <label key={k} className="chip-check">
              <input type="checkbox" checked={types.includes(k)} disabled={busy}
                     onChange={(e) => setTypes(e.target.checked ? [...types, k] : types.filter((t) => t !== k))} /> {label}
            </label>
          ))}
        </div>
        <label>題數
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy}>
            {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n} 題</option>)}
          </select>
        </label>
        <div className="row-actions"><button type="submit" disabled={busy || !focus.trim() || !types.length}>{busy ? 'AI 出題中（約 20 秒）…' : '出題'}</button></div>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  )
}

function QuestionEditor({ courseId, videos, initial, onSaved, onCancel }) {
  const [q, setQ] = useState(() => ({
    qtype: 'choice', prompt: '', options: ['', '', '', ''], correct_option: 0, correct_bool: true,
    accepted: '', numeric_answer: '', tolerance: '', reference_answer: '', rubric: '', explanation: '',
    video_id: '', start: '',
    ...(initial && {
      ...initial,
      options: initial.options ?? ['', '', '', ''],
      correct_option: initial.correct_option ?? 0,
      correct_bool: initial.correct_bool ?? true,
      accepted: (initial.accepted_answers || []).join('\n'),
      numeric_answer: initial.numeric_answer !== null ? String(Number(initial.numeric_answer)) : '',
      tolerance: initial.tolerance !== null ? String(Number(initial.tolerance)) : '',
      reference_answer: initial.reference_answer ?? '', rubric: initial.rubric ?? '',
      video_id: initial.video_id ?? '', start: initial.start_sec !== null ? fmtTime(initial.start_sec) : '',
    }),
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value })

  function parseStart(s) {
    if (!s.trim()) return null
    const parts = s.trim().split(':').map(Number)
    if (parts.some((n) => Number.isNaN(n))) return NaN
    return parts.reduce((acc, n) => acc * 60 + n, 0)
  }

  async function save(e) {
    e.preventDefault()
    const start = parseStart(q.start)
    if (Number.isNaN(start)) { setError('影片時間請寫成「分:秒」，例如 12:30'); return }
    const body = {
      qtype: q.qtype, prompt: q.prompt, explanation: q.explanation,
      options: q.qtype === 'choice' ? q.options.map((o) => o.trim()).filter(Boolean) : null,
      correct_option: q.qtype === 'choice' ? Number(q.correct_option) : null,
      correct_bool: q.qtype === 'truefalse' ? q.correct_bool : null,
      accepted_answers: q.qtype === 'fill' ? q.accepted.split('\n').map((s) => s.trim()).filter(Boolean) : null,
      numeric_answer: q.qtype === 'fill' && q.numeric_answer.trim() ? q.numeric_answer.trim() : null,
      tolerance: q.qtype === 'fill' && q.tolerance.trim() ? q.tolerance.trim() : null,
      reference_answer: q.qtype === 'short' ? q.reference_answer : null,
      rubric: q.qtype === 'short' ? q.rubric : null,
      video_id: q.video_id ? Number(q.video_id) : null,
      start_sec: q.video_id ? (start ?? 0) : null,
    }
    setBusy(true)
    setError('')
    const res = initial
      ? await api(`/api/quiz/questions/${initial.question_id}`, { method: 'PATCH', body })
      : await api(`/api/courses/${courseId}/quiz/questions`, { method: 'POST', body })
    setBusy(false)
    if (res.ok) onSaved()
    else setError(errorMessage(res))
  }

  return (
    <form className="quiz-edit form" onSubmit={save}>
      <label>題型
        <select value={q.qtype} onChange={set('qtype')} disabled={busy}>
          {Object.entries(QTYPE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <label>題目{q.qtype === 'fill' && '（用 ____ 標出要填的地方）'}
        <textarea rows={3} maxLength={2000} value={q.prompt} onChange={set('prompt')} disabled={busy} />
      </label>
      {q.qtype === 'choice' && (
        <div>
          <span className="small muted">選項（點左邊圓圈設為正確答案，2～6 個，空白的不算）</span>
          {q.options.map((o, i) => (
            <div key={i} className="opt-row">
              <input type="radio" name="correct" checked={Number(q.correct_option) === i} disabled={busy}
                     onChange={() => setQ({ ...q, correct_option: i })} aria-label={`設 ${LETTER(i)} 為正確答案`} />
              <span>{LETTER(i)}</span>
              <input type="text" value={o} maxLength={300} disabled={busy}
                     onChange={(e) => setQ({ ...q, options: q.options.map((x, k) => (k === i ? e.target.value : x)) })} />
            </div>
          ))}
          {q.options.length < 6 && <button type="button" className="linkish" onClick={() => setQ({ ...q, options: [...q.options, ''] })}>＋ 多一個選項</button>}
        </div>
      )}
      {q.qtype === 'truefalse' && (
        <label>答案
          <select value={q.correct_bool ? 'true' : 'false'} onChange={(e) => setQ({ ...q, correct_bool: e.target.value === 'true' })} disabled={busy}>
            <option value="true">對</option><option value="false">錯</option>
          </select>
        </label>
      )}
      {q.qtype === 'fill' && <>
        <label>可接受的答案（一行一個；比對時忽略大小寫、全半形與空白）
          <textarea rows={2} value={q.accepted} onChange={set('accepted')} disabled={busy} placeholder={'主鍵\nPrimary Key'} />
        </label>
        <div className="opt-row">
          <label style={{ flex: 1 }}>數值答案（計算題才填）<input value={q.numeric_answer} onChange={set('numeric_answer')} disabled={busy} inputMode="decimal" /></label>
          <label style={{ flex: 1 }}>可接受誤差（±）<input value={q.tolerance} onChange={set('tolerance')} disabled={busy} inputMode="decimal" placeholder="0.01" /></label>
        </div>
      </>}
      {q.qtype === 'short' && <>
        <label>參考答案（AI 依它評分，學生作答後會看到）
          <textarea rows={3} maxLength={2000} value={q.reference_answer} onChange={set('reference_answer')} disabled={busy} />
        </label>
        <label>評分重點（選填，例如：要提到分組前後的差別）
          <textarea rows={2} maxLength={1000} value={q.rubric} onChange={set('rubric')} disabled={busy} />
        </label>
      </>}
      <label>解析（選填，作答後顯示）<textarea rows={2} maxLength={2000} value={q.explanation} onChange={set('explanation')} disabled={busy} /></label>
      <div className="opt-row">
        <label style={{ flex: 2 }}>對應影片（選填）
          <select value={q.video_id} onChange={set('video_id')} disabled={busy}>
            <option value="">不指定</option>
            {videos.map((v) => <option key={v.video_id} value={v.video_id}>{v.title}</option>)}
          </select>
        </label>
        <label style={{ flex: 1 }}>從（分:秒）<input value={q.start} onChange={set('start')} disabled={busy || !q.video_id} placeholder="12:30" /></label>
      </div>
      <div className="row-actions">
        <button type="submit" disabled={busy || !q.prompt.trim()}>{busy ? '儲存中…' : '儲存'}</button>
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>取消</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

// ---------------------------------------------------------------- 學生：作答

export default function QuizHome({ embeddedCourseId, onPlayClip, onAnswer, inDialogue = false } = {}) {
  const { courseId: routeCourseId } = useParams()
  const courseId = embeddedCourseId ?? routeCourseId
  const Frame = embeddedCourseId ? Fragment : Layout
  const { user } = useAuth()
  const [course, setCourse] = useState(null)
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [player, setPlayer] = useState(null)
  const [questionIndex, setQuestionIndex] = useState(0)

  useEffect(() => {
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/quiz`)]).then(([c, q]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (q.ok) setItems(q.data.questions.filter((x) => user.role === 'student' || x.status === 'published'))
      else setError(errorMessage(q))
    })
  }, [courseId, user.role])

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}/quiz`
  if (error) return <Frame><p className="error">{error}</p>{!embeddedCourseId && <p><Link to={back}>返回</Link></p>}</Frame>
  if (!course || !items) return <Frame><p className="muted">載入中…</p></Frame>
  const solved = items.filter((q) => q.my_solved).length

  return (
    <Frame>
      {!embeddedCourseId && <><p className="small"><Link to={back}>← {user.role === 'student' ? '回到課程' : '回到課程管理'}</Link></p><h2>{course.title}：觀念測驗</h2></>}
      <section className={inDialogue ? 'novel-quiz' : 'panel'}>
        {!inDialogue && <p className="muted small">
          {user.role === 'student'
            ? `共 ${items.length} 題，已答對 ${solved} 題。可以重複作答；答錯時可以點影片時間點回去複習。簡答題由 AI 依老師的參考答案評分，僅供參考。`
            : '老師預覽：作答會批改但不記錄。'}
        </p>}
        {items.length === 0 && <p className="muted">老師還沒有上架題目。</p>}
        {items.map((q, i) => (
          <div key={q.question_id} hidden={inDialogue && i !== questionIndex}>
            <QuizItem q={q} n={i + 1} onPlay={onPlayClip ?? setPlayer} onAnswer={onAnswer} />
          </div>
        ))}
        {inDialogue && items.length > 1 && <div className="row-actions">
          <button type="button" className="ghost" disabled={questionIndex === 0}
            onClick={() => { setQuestionIndex((i) => i - 1); onAnswer?.(null) }}>上一題</button>
          <span className="muted small">{questionIndex + 1}／{items.length}</span>
          <button type="button" className="ghost" disabled={questionIndex === items.length - 1}
            onClick={() => { setQuestionIndex((i) => i + 1); onAnswer?.(null) }}>下一題</button>
        </div>}
      </section>
      {player && <VideoPlayer clip={player} courseId={courseId} onClose={() => setPlayer(null)} />}
    </Frame>
  )
}

function QuizItem({ q, n, onPlay, onAnswer }) {
  const [answer, setAnswer] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    if (!answer.trim() || busy) return
    setBusy(true)
    setError('')
    const res = await api(`/api/quiz/questions/${q.question_id}/answer`, { method: 'POST', body: { answer } })
    setBusy(false)
    if (res.ok) {
      sfx(res.data.is_correct ? 'correct' : 'wrong')
      setResult(res.data)
      onAnswer?.(res.data.is_correct ? 'done' : 'wrong')
    }
    else setError(errorMessage(res))
  }

  const clip = (r) => r.video_id && { video_id: r.video_id, video_title: r.video_title, start_sec: r.start_sec }
  return (
    <form className="quiz-q" onSubmit={submit}>
      <div className="heading-row">
        <strong>第 {n} 題</strong><span className="tag">{QTYPE[q.qtype]}</span>
        <span className="spacer" />
        {q.my_solved && <span className="badge completed">答對過</span>}
        {!q.my_solved && q.my_attempts > 0 && <span className="badge failed">還沒答對</span>}
      </div>
      <p className="prompt">{q.prompt}</p>
      {q.qtype === 'choice' && (
        <div className="quiz-options">
          {q.options.map((o, i) => (
            <label key={i} className={result && String(i) === answer ? (result.is_correct ? 'right' : 'wrong') : ''}>
              <input type="radio" name={`q${q.question_id}`} value={i} checked={answer === String(i)} disabled={busy}
                     onChange={() => { setAnswer(String(i)); setResult(null) }} />
              <span>({LETTER(i)}) {o}</span>
            </label>
          ))}
        </div>
      )}
      {q.qtype === 'truefalse' && (
        <div className="quiz-options">
          {[['true', '對'], ['false', '錯']].map(([v, label]) => (
            <label key={v} className={result && v === answer ? (result.is_correct ? 'right' : 'wrong') : ''}>
              <input type="radio" name={`q${q.question_id}`} checked={answer === v} disabled={busy}
                     onChange={() => { setAnswer(v); setResult(null) }} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      )}
      {q.qtype === 'fill' && <input value={answer} maxLength={1000} onChange={(e) => { setAnswer(e.target.value); setResult(null) }}
                                     disabled={busy} placeholder="你的答案" aria-label="你的答案" />}
      {q.qtype === 'short' && <textarea rows={4} value={answer} maxLength={1000} onChange={(e) => { setAnswer(e.target.value); setResult(null) }}
                                        disabled={busy} placeholder="用自己的話回答" aria-label="你的答案" />}
      <div className="row-actions" style={{ marginTop: 6 }}>
        <button type="submit" disabled={busy || !answer.trim()}>{busy ? (q.qtype === 'short' ? 'AI 評分中…' : '批改中…') : '送出'}</button>
        {!result && q.answer_text && <span className="muted small-inline">上次的正確答案：{q.answer_text}</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {result && (
        <div className={`quiz-result${result.is_correct ? ' ok-box' : ''}`}>
          <strong>{result.is_correct ? '答對了！' : '還不對'}</strong>
          {result.score !== null && <span className="small-inline">　AI 評分 {result.score} 分</span>}
          {result.feedback && <p className="small">{result.feedback}</p>}
          <p className="small"><span className="muted">{q.qtype === 'short' ? '參考答案：' : '正確答案：'}</span>{result.answer_text}</p>
          {stripCitations(result.explanation) && <p className="small"><span className="muted">解析：</span>{stripCitations(result.explanation)}</p>}
          {clip(result) && (
            <button type="button" className="linkish" onClick={() => onPlay(clip(result))}
                    title={result.video_title} aria-label={`回去看影片「${result.video_title}」${fmtTime(result.start_sec)} 的片段`}>
              ▶ 回去看影片 {fmtTime(result.start_sec)}
            </button>
          )}
        </div>
      )}
    </form>
  )
}
