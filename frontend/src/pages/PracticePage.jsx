import { Fragment, useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import { fmtDateTime, fmtTime } from '../labels.js'
import { VideoPlayer } from './AskPage.jsx'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'

// 實作練習區（v0.14）：SQL 查詢練習。學生寫 SQL → 執行看結果 → 提交批改；教師審核 AI 出的題目後上架。

// ---------------------------------------------------------------- 共用

function ResultTable({ result }) {
  if (!result) return null
  if (!result.ok) return <p className="error mono">{result.error}</p>
  if (result.columns.length === 0) return <p className="muted small">（沒有欄位）</p>
  return (
    <div className="table-wrap result-table">
      <table className="roster">
        <thead><tr>{result.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>
          {result.rows.map((r, i) => (
            <tr key={i}>{r.map((value, column) => (
              <td key={column} className="mono" data-column={result.columns[column]}>
                <span>{value === null ? <span className="muted">NULL</span> : String(value)}</span>
              </td>
            ))}</tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">{result.rows.length} 筆{result.truncated && '（只顯示前面的資料）'}</p>
    </div>
  )
}

function Rows({ rows }) {
  return <ul className="mono small diff-rows">{rows.map((r, i) => <li key={i}>({r.map((v) => (v === null ? 'NULL' : String(v))).join(', ')})</li>)}</ul>
}

function SqlEditor({ value, onChange, onRun, disabled, rows = 6 }) {
  function onKeyDown(e) {
    if (e.key === 'Tab') {                    // Tab 插入兩個空白，不跳離編輯框
      e.preventDefault()
      const el = e.target
      const { selectionStart: a, selectionEnd: b } = el
      onChange(value.slice(0, a) + '  ' + value.slice(b))
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2 })
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onRun) {
      e.preventDefault()
      onRun()
    }
  }
  return (
    <textarea className="sql-editor mono" rows={rows} value={value} spellCheck={false} disabled={disabled}
              onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
              placeholder="SELECT ... FROM ..." aria-label="SQL" autoCapitalize="off" autoCorrect="off" />
  )
}

function TablesView({ setId }) {
  const [tables, setTables] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api(`/api/practice/sets/${setId}/tables`).then((r) => (r.ok ? setTables(r.data.tables) : setError(errorMessage(r))))
  }, [setId])
  if (error) return <p className="error">{error}</p>
  if (!tables) return <p className="muted small">載入資料表…</p>
  return (
    <div className="schema-tables">
      {tables.map((t) => (
        <details key={t.name} className="schema-table">
          <summary>
            <strong className="mono">{t.name}</strong>
            <span className="muted small-inline">（{t.columns.map((c) => c.name + (c.pk ? '🔑' : '')).join('、')}；{t.row_count} 筆）</span>
          </summary>
          <ResultTable result={{ ok: true, columns: t.columns.map((c) => `${c.name} ${c.type}`), rows: t.rows,
                                 truncated: t.row_count > t.rows.length }} />
        </details>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- 學生：題組列表

export default function PracticeHome({ embeddedCourseId, onOpenSet } = {}) {
  const { courseId: routeCourseId } = useParams()
  const courseId = embeddedCourseId ?? routeCourseId
  const Frame = embeddedCourseId ? Fragment : Layout
  const { user } = useAuth()
  const [course, setCourse] = useState(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/practice`)]).then(([c, p]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (p.ok) setData(p.data)
      else setError(errorMessage(p))
    })
  }, [courseId])

  const back = user.role === 'student' ? `/courses/${courseId}` : `/teacher/courses/${courseId}/practice`
  if (error) return <Frame><p className="error">{error}</p>{!embeddedCourseId && <p><Link to={back}>返回</Link></p>}</Frame>
  if (!course || !data) return <Frame><p className="muted">載入中…</p></Frame>

  return (
    <Frame>
      {!embeddedCourseId && <><p className="small"><Link to={back}>← 回到課程</Link></p><h2>{course.title}：SQL 實作練習</h2></>}
      <p className="muted">每個題組有一份練習用的資料表。寫 SQL、按「執行」看結果，答案正確再按「提交」；答錯會告訴你差在哪裡，並附上相關的上課影片片段。</p>
      {data.sets.length === 0 && <p className="muted">老師還沒有上架練習題。</p>}
      <ul className="list">
        {data.sets.filter((s) => !embeddedCourseId || user.role === 'student' || s.status === 'published').map((s) => (
          <li key={s.set_id}>
            {onOpenSet ? <button className="linkish" onClick={() => onOpenSet(s.set_id)}>{s.title}</button>
              : <Link to={`/practice/${s.set_id}`}><strong>{s.title}</strong></Link>}
            <span className="muted small-inline">{s.description}</span>
            <span className="spacer" />
            <span className={`badge ${s.solved_count === s.problem_count ? 'completed' : s.solved_count ? 'processing' : 'queued'}`}>
              完成 {s.solved_count}／{s.problem_count}
            </span>
          </li>
        ))}
      </ul>
    </Frame>
  )
}

// ---------------------------------------------------------------- 題組頁：學生作答／教師編輯

export function PracticeSetPage({ embeddedSetId, onBack, onPlayClip, onAnswer } = {}) {
  const { setId: routeSetId } = useParams()
  const setId = embeddedSetId ?? routeSetId
  const Frame = embeddedSetId ? Fragment : Layout
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const r = await api(`/api/practice/sets/${setId}`)
    if (r.ok) setData(r.data)
    else setError(errorMessage(r))
  }, [setId])
  useEffect(() => { load() }, [load])

  if (error && !data) return <Frame><p className="error">{error}</p>{onBack && <button className="ghost" onClick={onBack}>返回題組</button>}</Frame>
  if (!data) return <Frame><p className="muted">載入中…</p></Frame>
  if (embeddedSetId) {
    const visibleData = data.viewer === 'manager' ? { ...data, problems: data.problems.filter((p) => p.status === 'published') } : data
    return <PracticeSolver data={visibleData} reload={load} onBack={onBack} onPlayClip={onPlayClip} onAnswer={onAnswer} />
  }
  return data.viewer === 'manager'
    ? <PracticeEditor data={data} setData={setData} reload={load} />
    : <PracticeSolver data={data} reload={load} />
}

function PracticeSolver({ data, reload, onBack, onPlayClip, onAnswer }) {
  const Frame = onBack ? Fragment : Layout
  const [index, setIndex] = useState(() => Math.max(0, data.problems.findIndex((p) => !p.solved)))
  const problem = data.problems[index]
  const [sql, setSql] = useState(problem?.last_sql ?? '')
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState(null)       // 執行結果
  const [grade, setGrade] = useState(null)         // 提交結果
  const [hint, setHint] = useState(false)
  const [error, setError] = useState('')
  const [player, setPlayer] = useState(null)

  function choose(i) {
    setIndex(i)
    setSql(data.problems[i].last_sql ?? '')
    setResult(null)
    setGrade(null)
    setHint(false)
    setError('')
  }

  async function run() {
    if (!sql.trim() || busy) return
    setBusy('run'); setError(''); setGrade(null)
    const r = await api(`/api/practice/sets/${data.set_id}/run`, { method: 'POST', body: { sql } })
    setBusy('')
    if (r.ok) { setResult(r.data); sfx(r.data?.ok === false ? 'wrong' : 'done') }
    else { setError(errorMessage(r)); sfx('wrong') }
  }

  async function submit() {
    if (!sql.trim() || busy) return
    setBusy('submit'); setError(''); setResult(null)
    const r = await api(`/api/practice/problems/${problem.problem_id}/submit`, { method: 'POST', body: { sql } })
    setBusy('')
    if (!r.ok) { setError(errorMessage(r)); return }
    setGrade(r.data)
    sfx(r.data.correct ? 'correct' : 'wrong')
    onAnswer?.(r.data.correct ? 'done' : 'wrong')
    reload()
  }

  return (
    <Frame>
      {onBack ? <button className="linkish" onClick={onBack}>← 練習題組</button>
        : <p className="small"><Link to={`/courses/${data.course_id}/practice`}>← 練習題組</Link></p>}
      <h2>{data.title}</h2>
      {data.description && <p className="muted">{data.description}</p>}
      <details className="panel" open>
        <summary><strong>練習資料表</strong>（點表名看欄位與資料）</summary>
        <TablesView setId={data.set_id} />
      </details>

      <div className="qa">
        <aside className="qa-side">
          {data.problems.map((p, i) => (
            <button key={p.problem_id} className={i === index ? 'conv on' : 'conv'} onClick={() => choose(i)} title={p.title}>
              {p.solved ? '✅' : '⬜'} {i + 1}. {p.title}
            </button>
          ))}
        </aside>
        {problem && (
          <section className="qa-main">
            <div className="panel" style={{ margin: 0 }}>
              <h3>第 {index + 1} 題：{problem.title}</h3>
              <p className="pre">{problem.prompt}</p>
              {problem.order_matters && <p className="muted small">這題會檢查排列順序。</p>}
              {problem.hint && (hint
                ? <p className="notice">提示：{problem.hint}</p>
                : <button className="linkish" onClick={() => setHint(true)}>看提示</button>)}
              {problem.solved && <p className="ok">你已經答對這題。</p>}
            </div>
            <SqlEditor value={sql} onChange={setSql} onRun={run} disabled={!!busy} />
            <div className="row-actions" style={{ marginTop: 0 }}>
              <button className="ghost" onClick={run} disabled={!!busy || !sql.trim()}>{busy === 'run' ? '執行中…' : '執行（Ctrl+Enter）'}</button>
              <button onClick={submit} disabled={!!busy || !sql.trim()}>{busy === 'submit' ? '批改中…' : '提交'}</button>
              <span className="muted small-inline">已提交 {problem.attempts} 次</span>
            </div>
            {error && <p className="error">{error}</p>}
            {grade && (
              <div className={grade.correct ? 'ok' : 'error'}>
                <strong>{grade.message}</strong>
                {!grade.correct && grade.expected_rows !== null && grade.result.ok && (
                  <span>（正確結果：{grade.expected_rows} 筆、{grade.expected_columns} 欄）</span>
                )}
              </div>
            )}
            {grade && !grade.correct && grade.missing.length > 0 && <><p className="small">正確結果有、你的結果沒有：</p><Rows rows={grade.missing} /></>}
            {grade && !grade.correct && grade.extra.length > 0 && <><p className="small">你的結果多出：</p><Rows rows={grade.extra} /></>}
            {grade && !grade.correct && grade.sources.length > 0 && (
              <div>
                <p className="small">回去看老師怎麼講：</p>
                <div className="refs">
                  {grade.sources.map((s, i) => (
                    <button key={i} className="ref" onClick={() => (onPlayClip ?? setPlayer)(s)} disabled={!s.video_id} title={s.excerpt}>
                      ▶ {s.video_title} {fmtTime(s.start_sec)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {grade && <ResultTable result={grade.result} />}
            {result && <ResultTable result={result} />}
            {index + 1 < data.problems.length && grade?.correct && (
              <button onClick={() => choose(index + 1)}>下一題 →</button>
            )}
          </section>
        )}
      </div>
      {player && <VideoPlayer clip={player} courseId={data.course_id} onClose={() => setPlayer(null)} />}
    </Frame>
  )
}

// ---------------------------------------------------------------- 教師：題組編輯

function PracticeEditor({ data, setData, reload }) {
  const navigate = useNavigate()
  const [form, setForm] = useState({ title: data.title, description: data.description, schema_sql: data.schema_sql })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [testSql, setTestSql] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [stats, setStats] = useState(null)
  const [player, setPlayer] = useState(null)

  useEffect(() => {
    api(`/api/practice/sets/${data.set_id}/stats`).then((r) => r.ok && setStats(r.data))
  }, [data.set_id, data.updated_at])

  async function patchSet(body, label) {
    setBusy(label); setError(''); setMsg('')
    const r = await api(`/api/practice/sets/${data.set_id}`, { method: 'PATCH', body })
    setBusy('')
    if (!r.ok) { setError(errorMessage(r)); return }
    setData(r.data)
    if (r.data.recheck) {
      const bad = r.data.recheck.filter((x) => !x.ok).length
      setMsg(bad ? `已儲存。資料表改變後重新驗證：${bad} 題標準答案失敗，已自動下架，請修改。` : '已儲存，所有標準答案重新驗證成功。')
    } else setMsg('已儲存。')
  }

  async function removeSet() {
    if (!window.confirm(`刪除題組「${data.title}」？題目與所有學生的作答紀錄都會永久刪除，無法復原。`)) return
    const r = await api(`/api/practice/sets/${data.set_id}`, { method: 'DELETE' })
    if (r.ok) navigate(`/teacher/courses/${data.course_id}/practice`)
    else setError(errorMessage(r))
  }

  async function testRun() {
    setBusy('test'); setError('')
    const r = await api(`/api/practice/sets/${data.set_id}/run`, { method: 'POST', body: { sql: testSql } })
    setBusy('')
    if (r.ok) setTestResult(r.data)
    else setError(errorMessage(r))
  }

  const published = data.problems.filter((p) => p.status === 'published').length
  const nameOf = Object.fromEntries(data.problems.map((p, i) => [p.problem_id, `第 ${i + 1} 題`]))
  return (
    <Layout>
      <p className="small"><Link to={`/teacher/courses/${data.course_id}/practice`}>← 回到課程管理（SQL 練習）</Link></p>
      <div className="heading-row">
        <h2>練習題組：{data.title}</h2>
        <span className={`badge ${data.status === 'published' ? 'published' : ''}`}>{data.status === 'published' ? '已上架' : '草稿'}</span>
        {data.ai_generated && <span className="tag">AI 草稿</span>}
        <span className="spacer" />
        {data.status === 'published'
          ? <button className="ghost" onClick={() => patchSet({ status: 'draft' }, 'status')} disabled={!!busy}>下架題組</button>
          : <button onClick={() => patchSet({ status: 'published' }, 'status')} disabled={!!busy || published === 0}
                    title={published === 0 ? '請先上架至少一題' : ''}>上架題組（{published} 題）</button>}
        <button className="ghost" onClick={removeSet} disabled={!!busy}>刪除</button>
      </div>
      <p className="muted small">AI 出的題目一律是草稿：請檢查題目敘述與標準答案，標準答案驗證成功（能執行且有結果）的題目才能上架；學生只看得到上架的題組與題目，看不到標準答案。</p>
      {msg && <p className="ok">{msg}</p>}
      {error && <p className="error">{error}</p>}

      <section className="panel">
        <h3>題組設定</h3>
        <div className="form" style={{ maxWidth: 'none' }}>
          <label>名稱<input value={form.title} maxLength={100} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label>情境說明<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <label>建立資料表的 SQL（CREATE TABLE、INSERT）
            <SqlEditor value={form.schema_sql} onChange={(v) => setForm({ ...form, schema_sql: v })} rows={10} disabled={!!busy} />
          </label>
          <div className="row-actions">
            <button onClick={() => patchSet(form, 'save')} disabled={!!busy}>{busy === 'save' ? '儲存並驗證中…' : '儲存'}</button>
            <span className="muted small-inline">修改資料表後會重新驗證每一題的標準答案。</span>
          </div>
        </div>
        <details style={{ marginTop: 12 }}><summary>預覽資料表</summary><TablesView key={data.updated_at} setId={data.set_id} /></details>
      </section>

      <h3>題目</h3>
      {data.problems.map((p, i) => (
        <ProblemCard key={p.problem_id + ':' + p.answer_checked_at} p={p} index={i} onSaved={setData} onPlay={setPlayer} />
      ))}
      <NewProblem setId={data.set_id} onSaved={setData} />

      <section className="panel">
        <h3>試跑 SQL</h3>
        <p className="muted small">在這個題組的資料表上執行任何查詢（例如先試寫標準答案）。</p>
        <SqlEditor value={testSql} onChange={setTestSql} onRun={testRun} disabled={!!busy} />
        <div className="row-actions"><button className="ghost" onClick={testRun} disabled={!!busy || !testSql.trim()}>執行</button></div>
        <ResultTable result={testResult} />
      </section>

      {stats && (
        <section className="panel">
          <h3>學生作答情形</h3>
          <p className="muted small">已上架 {stats.published_problems} 題；列出所有修課中的學生（含還沒作答的）。</p>
          <div className="table-wrap">
            <table className="roster">
              <thead><tr><th>學生</th><th>答對題數</th><th>提交次數</th><th>最後作答</th></tr></thead>
              <tbody>
                {stats.students.map((s) => (
                  <tr key={s.user_id}>
                    <td>{s.name}</td><td>{s.solved}／{stats.published_problems}</td><td>{s.attempts}</td>
                    <td>{s.last_at ? fmtDateTime(s.last_at) : <span className="muted">還沒作答</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stats.recent_wrong.length > 0 && <>
            <h4>最近的錯誤寫法</h4>
            <ul className="list">
              {stats.recent_wrong.map((w, i) => (
                <li key={i} style={{ display: 'block' }}>
                  <span className="muted small-inline">{nameOf[w.problem_id] ?? '已刪除的題目'}・{w.student_name}・{fmtDateTime(w.created_at)}</span>
                  <pre className="mono small sql-block">{w.sql_text}</pre>
                  <span className="small">{w.message}</span>
                </li>
              ))}
            </ul>
          </>}
        </section>
      )}
      {player && <VideoPlayer clip={player} courseId={data.course_id} onClose={() => setPlayer(null)} />}
    </Layout>
  )
}

function ProblemCard({ p, index, onSaved, onPlay }) {
  const [f, setF] = useState({ title: p.title, prompt: p.prompt, answer_sql: p.answer_sql, order_matters: p.order_matters, hint: p.hint })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = ['title', 'prompt', 'answer_sql', 'order_matters', 'hint'].some((k) => f[k] !== p[k])

  async function patch(body) {
    setBusy(true); setError('')
    const r = await api(`/api/practice/problems/${p.problem_id}`, { method: 'PATCH', body })
    setBusy(false)
    if (r.ok) onSaved(r.data)
    else setError(errorMessage(r))
  }

  async function remove() {
    if (!window.confirm(`刪除第 ${index + 1} 題「${p.title}」？學生在這題的作答紀錄也會刪除。`)) return
    const r = await api(`/api/practice/problems/${p.problem_id}`, { method: 'DELETE' })
    if (r.ok) onSaved(r.data)
    else setError(errorMessage(r))
  }

  return (
    <section className="panel problem-card">
      <div className="heading-row">
        <strong>第 {index + 1} 題</strong>
        <span className={`badge ${p.status === 'published' ? 'published' : ''}`}>{p.status === 'published' ? '已上架' : '草稿'}</span>
        {p.answer_checked_at ? <span className="badge completed">答案已驗證</span> : <span className="badge failed">答案未通過</span>}
        {p.ai_generated && <span className="tag">AI</span>}
        <span className="muted small-inline">作答 {p.stats.students} 人・答對 {p.stats.solved} 人・提交 {p.stats.attempts} 次</span>
        <span className="spacer" />
        {p.status === 'published'
          ? <button className="ghost" onClick={() => patch({ status: 'draft' })} disabled={busy}>下架</button>
          : <button onClick={() => patch({ status: 'published' })} disabled={busy || !p.answer_checked_at || dirty}
                    title={dirty ? '請先儲存修改' : !p.answer_checked_at ? '標準答案要先驗證成功' : ''}>上架</button>}
        <button className="ghost" onClick={remove} disabled={busy}>刪除</button>
      </div>
      {p.check_error && <p className="error small">標準答案驗證失敗：{p.check_error}</p>}
      <div className="form" style={{ maxWidth: 'none' }}>
        <label>標題<input value={f.title} maxLength={100} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label>題目敘述<textarea rows={3} value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} /></label>
        <label>標準答案（學生看不到）<SqlEditor value={f.answer_sql} onChange={(v) => setF({ ...f, answer_sql: v })} rows={4} /></label>
        <label>提示（選填）<input value={f.hint} onChange={(e) => setF({ ...f, hint: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.order_matters}
                                        onChange={(e) => setF({ ...f, order_matters: e.target.checked })} /> 檢查排列順序</label>
      </div>
      {p.sources?.length > 0 && (
        <div className="refs" style={{ marginTop: 8 }}>
          <span className="muted small-inline">對應影片片段（學生答錯時會看到）：</span>
          {p.sources.map((s, i) => (
            <button key={i} className="ref" onClick={() => onPlay(s)} disabled={!s.video_id} title={s.excerpt}>▶ {s.video_title} {fmtTime(s.start_sec)}</button>
          ))}
        </div>
      )}
      <div className="row-actions">
        <button onClick={() => patch(f)} disabled={busy || !dirty}>{busy ? '儲存並驗證中…' : '儲存'}</button>
        {error && <span className="error small">{error}</span>}
      </div>
    </section>
  )
}

function NewProblem({ setId, onSaved }) {
  const empty = { title: '', prompt: '', answer_sql: '', order_matters: false, hint: '' }
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const r = await api(`/api/practice/sets/${setId}/problems`, { method: 'POST', body: f })
    setBusy(false)
    if (r.ok) { onSaved(r.data); setF(empty); setOpen(false) }
    else setError(errorMessage(r))
  }

  if (!open) return <p><button className="ghost" onClick={() => setOpen(true)}>＋ 自己新增一題</button></p>
  return (
    <form className="panel form" style={{ maxWidth: 'none' }} onSubmit={save}>
      <h3>新增題目</h3>
      <label>標題<input value={f.title} maxLength={100} required onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label>題目敘述<textarea rows={3} value={f.prompt} required onChange={(e) => setF({ ...f, prompt: e.target.value })} /></label>
      <label>標準答案<SqlEditor value={f.answer_sql} onChange={(v) => setF({ ...f, answer_sql: v })} rows={4} /></label>
      <label>提示（選填）<input value={f.hint} onChange={(e) => setF({ ...f, hint: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={f.order_matters} onChange={(e) => setF({ ...f, order_matters: e.target.checked })} /> 檢查排列順序</label>
      <div className="row-actions">
        <button type="submit" disabled={busy || !f.answer_sql.trim()}>{busy ? '驗證中…' : '新增（草稿）'}</button>
        <button type="button" className="ghost" onClick={() => setOpen(false)}>取消</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

// ---------------------------------------------------------------- 教師課程頁：練習題組

export function PracticePanel({ courseId }) {
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [focus, setFocus] = useState('')
  const [count, setCount] = useState(5)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/courses/${courseId}/practice`).then((r) => (r.ok ? setData(r.data) : setError(errorMessage(r))))
  }, [courseId])

  async function draft(e) {
    e.preventDefault()
    if (!focus.trim() || busy) return
    setBusy(true); setError('')
    const r = await api(`/api/courses/${courseId}/practice/draft`, { method: 'POST', body: { focus: focus.trim(), count } })
    setBusy(false)
    if (r.ok) navigate(`/practice/${r.data.set_id}`)
    else setError(errorMessage(r))
  }

  return (
    <section className="panel">
      <h3>SQL 實作練習</h3>
      <p className="muted small">輸入練習重點，AI 會依這門課的影片內容出資料表與題目草稿，並實際執行驗證標準答案；你審核、修改後再上架給學生。</p>
      {data && !data.enabled && <p className="error">主機尚未設定 SQL 練習資料庫，暫時無法使用。</p>}
      <form className="askrow" onSubmit={draft} style={{ marginTop: 10 }}>
        <input value={focus} maxLength={100} onChange={(e) => setFocus(e.target.value)} disabled={busy}
               placeholder="練習重點，例如：JOIN 與 GROUP BY" aria-label="練習重點" />
        <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy} aria-label="題數">
          {[3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n} 題</option>)}
        </select>
        <button type="submit" disabled={busy || !focus.trim() || (data && !data.enabled)}>{busy ? 'AI 出題中（約半分鐘）…' : 'AI 出題草稿'}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {data?.sets.length > 0 && (
        <ul className="list">
          {data.sets.map((s) => (
            <li key={s.set_id}>
              <Link to={`/practice/${s.set_id}`}><strong>{s.title}</strong></Link>
              <span className={`badge ${s.status === 'published' ? 'published' : ''}`}>{s.status === 'published' ? '已上架' : '草稿'}</span>
              <span className="muted small-inline">上架 {s.published_count}／{s.problem_count} 題</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
