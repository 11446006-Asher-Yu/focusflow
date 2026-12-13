import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { newRequestId } from '../coins.js'
import { fmtDateTime } from '../labels.js'
import '../coins.css'

// 管理員：全站學分幣總覽（總量統計、帳目核對、學生錢包、全站帳本）
// 所有操作都寫進只新增的帳本，紀錄會留下操作的管理員。

const SOURCE_FILTER = {
  video_complete: '看完影片', ask: '問 AI 問題', teach: '教 AI 學弟', teach_assignment_bonus: '完成老師出的題目',
  peer_accepted: '回答被採納', peer_recommended: '回答被老師推薦', purchase: '購買商品', refund: '退款',
  teacher_grant: '發放', teacher_revoke: '扣回', reward_reversal: '獎勵扣回',
}

const signed = (n) => (n > 0 ? `+${n}` : String(n))

export function AdminCoinsCenter() {
  const [version, setVersion] = useState(0)          // 發放、扣回、退款後三個區塊一起重新載入
  const [student, setStudent] = useState(null)       // 帳本篩選的學生 { user_id, name }
  const changed = () => setVersion((v) => v + 1)
  return (
    <>
      <CoinOverview version={version} />
      <WalletList version={version} onChanged={changed} onPick={setStudent} />
      <SiteLedger version={version} onChanged={changed} student={student} onClearStudent={() => setStudent(null)} />
    </>
  )
}

function CoinOverview({ version }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => api('/api/admin/coins/overview').then((res) => {
    if (res.ok) { setData(res.data); setError('') } else setError(errorMessage(res))
  }), [])
  useEffect(() => { load() }, [load, version])

  if (error) return <div className="admin-coins-block"><h4>總量統計</h4><p className="error">{error}</p></div>
  if (!data) return <div className="admin-coins-block"><h4>總量統計</h4><p className="muted">載入中…</p></div>
  const t = data.totals
  // 只算新發出的學分幣：退款只是把花掉的還回去，不算來源
  const earned = data.by_source.filter((s) => s.total > 0 && s.source_type !== 'refund')
  const earnedSum = earned.reduce((sum, s) => sum + Number(s.total), 0)
  return (
    <div className="admin-coins-block">
      <div className="heading-row">
        <h4>總量統計</h4>
        <span className="spacer" />
        <button className="ghost" onClick={load}>重新整理</button>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="kpi-n">{t.circulating}</span><span>流通中（所有餘額）</span></div>
        <div className="kpi"><span className="kpi-n">{t.rewards}</span><span>學習獎勵發出</span></div>
        <div className="kpi"><span className="kpi-n">{t.granted}</span><span>老師、管理員發放</span></div>
        <div className="kpi"><span className="kpi-n">{t.spent - t.refunded}</span><span>商店實際花費（已扣退款）</span></div>
        <div className="kpi"><span className="kpi-n">{t.revoked}</span><span>扣回</span></div>
        <div className="kpi"><span className="kpi-n">{t.wallets}</span><span>有錢包的學生</span></div>
      </div>

      <div className={data.audit.length ? 'audit-box bad' : 'audit-box good'} role="status">
        {data.audit.length === 0
          ? <>帳目核對：<b>0 筆異常</b>。每個錢包的餘額都等於帳本加總（餘額 {t.circulating}＝帳本 {t.ledger_total}）。</>
          : <>
              帳目核對：<b>{data.audit.length} 筆異常</b>，下列帳號的餘額和帳本加總不一致，請檢查是否有人直接改了資料庫。
              <ul>{data.audit.map((a) => <li key={a.user_id}>{a.name}：餘額 {a.balance}，帳本 {a.ledger_total}（差 {signed(a.balance - a.ledger_total)}）</li>)}</ul>
            </>}
      </div>

      {earned.length > 0 && <>
        <p className="small muted">學分幣從哪裡來（占所有發出的比例）</p>
        <ul className="source-bars">
          {earned.map((s) => {
            const pct = earnedSum ? Math.round((Number(s.total) / earnedSum) * 1000) / 10 : 0
            return (
              <li key={s.source_type}>
                <span className="source-name">{s.source_type === 'teacher_grant' ? '老師、管理員發放' : s.label}</span>
                <span className="source-track"><span className="source-fill" style={{ width: `${pct}%` }} /></span>
                <span className="source-num">{s.total}（{pct}%，{s.count} 筆）</span>
              </li>
            )
          })}
        </ul>
      </>}
    </div>
  )
}

function WalletList({ version, onChanged, onPick }) {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState(null)
  const [adjust, setAdjust] = useState(null)         // { student, mode, amount, reason, request_id }
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => api(`/api/admin/coins/wallets${query ? `?q=${encodeURIComponent(query)}` : ''}`).then((res) => {
    if (res.ok) setRows(res.data.students); else setMessage({ error: true, text: errorMessage(res) })
  }), [query])
  useEffect(() => { load() }, [load, version])

  async function submit(e) {
    e.preventDefault()
    const amount = Number(adjust.amount) * (adjust.mode === 'revoke' ? -1 : 1)
    setBusy(true)
    const res = await api('/api/admin/coins/adjust', {
      method: 'POST', body: { student_id: adjust.student.user_id, amount, reason: adjust.reason, request_id: adjust.request_id },
    })
    setBusy(false)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    const verb = res.data.amount > 0 ? '發放' : '扣回'
    setMessage({ text: `已${verb} ${Math.abs(res.data.amount)} 學分幣給 ${adjust.student.name}，學生會收到通知。` })
    setAdjust(null)
    onChanged()
  }

  return (
    <div className="admin-coins-block">
      <h4>學生錢包</h4>
      <form className="adjust-form" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()) }}>
        <label>搜尋姓名或 Email<input value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="ghost">搜尋</button>
        {query && <button type="button" className="ghost" onClick={() => { setQ(''); setQuery('') }}>清除</button>}
      </form>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {adjust && (
        <form className="adjust-form" onSubmit={submit}>
          <span className="small"><b>{adjust.student.name}</b>（目前 {adjust.student.balance}）</span>
          <label>動作
            <select value={adjust.mode} onChange={(e) => setAdjust({ ...adjust, mode: e.target.value })}>
              <option value="grant">發放</option><option value="revoke">扣回</option>
            </select>
          </label>
          <label>數量（1～500）<input type="number" min="1" max="500" required value={adjust.amount}
            onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })} /></label>
          <label>原因（學生看得到）<input required maxLength={150} value={adjust.reason}
            onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} /></label>
          <button disabled={busy}>{busy ? '處理中…' : adjust.mode === 'revoke' ? '扣回' : '發放'}</button>
          <button type="button" className="ghost" onClick={() => setAdjust(null)} disabled={busy}>取消</button>
        </form>
      )}
      {rows && rows.length === 0 && <p className="muted small">{query ? '找不到符合的學生。' : '目前沒有學生。'}</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>學生</th><th>餘額</th><th>累計獲得</th><th>最近一筆</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.user_id}>
                  <td>{s.name}{!s.is_active && <span className="tag warn">已停用</span>}<div className="muted small">{s.email}</div></td>
                  <td>{s.balance}</td>
                  <td>{s.lifetime_earned}</td>
                  <td className="muted small">{s.last_activity ? fmtDateTime(s.last_activity) : '—'}</td>
                  <td className="row-actions">
                    <button className="ghost" onClick={() => { setMessage(null); setAdjust({ student: s, mode: 'grant', amount: '', reason: '', request_id: newRequestId() }) }}>發放／扣回</button>
                    <button className="ghost" onClick={() => onPick({ user_id: s.user_id, name: s.name })}>看紀錄</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length === 200 && <p className="muted small">只列出前 200 位，請用搜尋縮小範圍。</p>}
    </div>
  )
}

function SiteLedger({ version, onChanged, student, onClearStudent }) {
  const [filter, setFilter] = useState({ source_type: '', date_from: '', date_to: '' })
  const [txns, setTxns] = useState(null)
  const [next, setNext] = useState(null)
  const [refund, setRefund] = useState(null)
  const [message, setMessage] = useState(null)

  const load = useCallback(async (before = null) => {
    const params = new URLSearchParams({ limit: '50' })
    if (student) params.set('student_id', student.user_id)
    for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value)
    if (before) params.set('before', before)
    const res = await api(`/api/admin/coins/transactions?${params}`)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setTxns((old) => (before ? [...(old ?? []), ...res.data.transactions] : res.data.transactions))
    setNext(res.data.next_before)
  }, [filter, student])
  useEffect(() => { load() }, [load, version])

  async function doRefund(e) {
    e.preventDefault()
    const res = await api(`/api/shop/transactions/${refund.txn_id}/refund`, { method: 'POST', body: { reason: refund.reason } })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setRefund(null)
    setMessage({ text: '已退款，學分幣退回學生，商品從收藏移除。' })
    onChanged()
  }

  return (
    <div className="admin-coins-block">
      <h4>全站學分幣紀錄</h4>
      <p className="muted small">跨所有課程。紀錄只能新增不能修改；更正會再寫一筆反向紀錄。</p>
      <div className="adjust-form">
        {student && <span className="tag">學生：{student.name} <button className="linkish" onClick={onClearStudent} aria-label="取消學生篩選">×</button></span>}
        <label>類型
          <select value={filter.source_type} onChange={(e) => setFilter({ ...filter, source_type: e.target.value })}>
            <option value="">全部</option>
            {Object.entries(SOURCE_FILTER).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>從<input type="date" value={filter.date_from} onChange={(e) => setFilter({ ...filter, date_from: e.target.value })} /></label>
        <label>到<input type="date" value={filter.date_to} onChange={(e) => setFilter({ ...filter, date_to: e.target.value })} /></label>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {txns && txns.length === 0 && <p className="muted small">沒有符合的紀錄。</p>}
      {txns && txns.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>時間</th><th>學生</th><th>項目</th><th>數量</th><th>餘額</th><th>說明</th><th /></tr></thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.txn_id}>
                  <td className="muted">{fmtDateTime(t.created_at)}</td>
                  <td>{t.student_name}</td>
                  <td>{t.label}{t.item_title ? `：${t.item_title}` : ''}<div className="muted small">{t.course_title ?? '全站'}</div></td>
                  <td>{signed(t.amount)}</td>
                  <td>{t.balance_after}</td>
                  <td className="muted small">{t.reason}{t.actor_name ? `（${t.actor_name}）` : ''}{t.reversed && <span className="tag warn">已更正</span>}</td>
                  <td>{t.source_type === 'purchase' && !t.reversed &&
                    <button className="ghost" onClick={() => setRefund({ txn_id: t.txn_id, reason: '' })}>退款</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {refund && (
        <form className="adjust-form" onSubmit={doRefund}>
          <label>退款原因<input required maxLength={150} value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} /></label>
          <button>確定退款</button>
          <button type="button" className="ghost" onClick={() => setRefund(null)}>取消</button>
        </form>
      )}
      {next && <p><button className="ghost" onClick={() => load(next)}>載入更早的紀錄</button></p>}
    </div>
  )
}
