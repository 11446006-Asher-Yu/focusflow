import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage, upload } from '../api.js'
import { FileInput } from '../ui.jsx'

// 修課名單（手冊 FR-06、使用手冊 §12-4）：用 Email 加入、CSV 匯入、撤銷
export default function RosterPanel({ courseId }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [showRevoked, setShowRevoked] = useState(false)

  const load = useCallback(async () => {
    const res = await api(`/api/courses/${courseId}/enrollments`)
    if (res.ok) { setRows(res.data.enrollments); setError('') }
    else setError(errorMessage(res))
  }, [courseId])

  useEffect(() => { load() }, [load])

  async function revoke(r) {
    if (!window.confirm(`確定要將 ${r.name}（${r.email}）移出修課名單？\n移出後學生看不到這門課，但觀看與提問紀錄會保留，之後可以再加回來。`)) return
    const res = await api(`/api/courses/${courseId}/enrollments/${r.student_id}`, { method: 'DELETE' })
    if (res.ok) load()
    else setError(errorMessage(res))
  }

  const active = rows?.filter((r) => r.status === 'active') ?? []
  const revoked = rows?.filter((r) => r.status === 'revoked') ?? []

  return (
    <section className="panel">
      <div className="heading-row">
        <h3>修課名單</h3>
        {rows && <span className="muted small-inline">{active.length} 位學生</span>}
      </div>

      <div className="roster-tools">
        <AddByEmail courseId={courseId} onDone={load} />
        <ImportCsv courseId={courseId} onDone={load} />
      </div>

      {error && <p className="error">{error}</p>}
      {rows === null && !error && <p className="muted">載入中…</p>}
      {rows && active.length === 0 && <p className="muted">還沒有學生。學生要在名單上、且課程已發布，才看得到這門課。</p>}

      {active.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>姓名</th><th>Email</th><th>觀看進度</th><th>加入時間</th><th /></tr></thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.student_id}>
                  <td>{r.name}{!r.is_active && <span className="tag warn">帳號停用</span>}</td>
                  <td>{r.email}</td>
                  <td>{r.total_videos ? `${r.completed_videos}／${r.total_videos}` : '—'}</td>
                  <td>{fmtDate(r.enrolled_at)}</td>
                  <td><button className="ghost small-btn" onClick={() => revoke(r)}>移出</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {revoked.length > 0 && (
        <p className="small">
          <button className="linkish" onClick={() => setShowRevoked((s) => !s)}>
            {showRevoked ? '隱藏' : '顯示'}已移出的學生（{revoked.length}）
          </button>
        </p>
      )}
      {showRevoked && revoked.length > 0 && (
        <ul className="revoked">
          {revoked.map((r) => (
            <li key={r.student_id} className="muted">
              {r.name}　<span className="mono">{r.email}</span>　{fmtDate(r.revoked_at)} 移出
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AddByEmail({ courseId, onDone }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)       // { ok, text }

  async function submit(e) {
    e.preventDefault()
    if (!email.trim() || busy) return
    setBusy(true)
    setMsg(null)
    const res = await api(`/api/courses/${courseId}/enrollments`, { method: 'POST', body: { email: email.trim() } })
    setBusy(false)
    if (res.ok) { setEmail(''); setMsg({ ok: true, text: res.data.message }); onDone() }
    else setMsg({ ok: false, text: errorMessage(res) })
  }

  return (
    <form className="roster-box" onSubmit={submit}>
      <label htmlFor="roster-email"><strong>用 Email 加入</strong></label>
      <span className="muted small">學生需已有帳號，請輸入完整 Email。</span>
      <div className="askrow">
        <input id="roster-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
               placeholder="student@example.com" disabled={busy} autoComplete="off" />
        <button type="submit" disabled={busy || !email.trim()}>{busy ? '加入中…' : '加入'}</button>
      </div>
      {msg && <p className={msg.ok ? 'ok small' : 'error small'}>{msg.text}</p>}
    </form>
  )
}

function ImportCsv({ courseId, onDone }) {
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [inputKey, setInputKey] = useState(0)

  async function submit(e) {
    e.preventDefault()
    if (!file || busy) return
    setBusy(true)
    setError('')
    setResult(null)
    const fd = new FormData()
    fd.append('file', file)
    const res = await upload(`/api/courses/${courseId}/enrollments/import`, fd)
    setBusy(false)
    if (res.ok) {
      setResult(res.data)
      setFile(null)
      setInputKey((k) => k + 1)
      onDone()
    } else setError(errorMessage(res))
  }

  function downloadSample() {
    // 只有欄位名稱與一列假資料，方便老師照格式填
    const text = '\uFEFF姓名,Email,學號\n王小明,student01@example.com,11400001\n'
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = '修課名單範例.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <form className="roster-box" onSubmit={submit}>
      <strong>匯入 CSV</strong>
      <span className="muted small">
        欄位：姓名,Email,學號（UTF-8，最多 200 筆）。沒有帳號的學生會自動建立，初始密碼為學號。{' '}
        <button type="button" className="linkish" onClick={downloadSample}>下載範例檔</button>
      </span>
      <div className="askrow">
        <FileInput key={inputKey} id="roster-csv" accept=".csv,text/csv" chosen={file} buttonLabel="選擇 CSV 檔"
                   onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={busy} />
        <button type="submit" disabled={busy || !file}>{busy ? '匯入中…' : '匯入'}</button>
      </div>
      {busy && <p className="muted small">建立帳號需要一點時間，200 筆約需半分鐘，請勿關閉頁面。</p>}
      {error && <p className="error small">{error}</p>}
      {result && <ImportResult r={result} />}
    </form>
  )
}

function ImportResult({ r }) {
  return (
    <div className="import-result">
      <p className="small">
        共 {r.total} 筆：新加入 {r.added.length}、重新加入 {r.restored.length}、
        已在名單 {r.already.length}、略過 {r.skipped.length}。
        {r.created.length > 0 && <>其中新建立 {r.created.length} 個學生帳號，請通知學生以學號登入後盡快修改密碼。</>}
      </p>
      {r.skipped.length > 0 && (
        <ul className="skipped small">
          {r.skipped.map((s) => (
            <li key={s.line}>第 {s.line} 列{s.email && <span className="mono">（{s.email}）</span>}：{s.reason}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function fmtDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })
}
