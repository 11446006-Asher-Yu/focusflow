import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage, upload } from '../api.js'
import { ITEM_TYPE, ITEM_TYPES, newRequestId } from '../coins.js'
import { fmtDateTime } from '../labels.js'
import { FileInput } from '../ui.jsx'
import { useSearchParams } from 'react-router-dom'
import { CoinOverview, SiteLedger, WalletList } from './AdminCoins.jsx'
import { AuthImage } from './CoinsPage.jsx'
import { STORY_HOME, STORY_HOST_NAME, STORY_MOODS, STORY_PLACE_NAME } from '../world/storyMeta.js'
import '../coins.css'

const ITEM_STATUS = { draft: '草稿', published: '上架中', retired: '已下架' }
const LABEL = {
  video_complete: '看完影片', ask: '問 AI 問題', teach: '教 AI 學弟', teach_assignment_bonus: '完成老師出的題目（加給）', teach_check: '老師驗收答對',
  peer_accepted: '交流信箱：回答被採納', peer_recommended: '交流信箱：老師推薦',
}

// 教師課程頁的「學分幣」分頁
export function CourseCoinsPanel({ courseId }) {
  const [version, setVersion] = useState(0)        // 發放、扣回、退款後，餘額表與紀錄一起重新載入
  const changed = () => setVersion((v) => v + 1)
  return (
    <>
      <StudentCoins courseId={courseId} version={version} onChanged={changed} />
      <RulesEditor base={`/api/courses/${courseId}/reward-rules`} canReset />
      <ShopManager courseId={Number(courseId)} onChanged={changed} />
      <Ledger courseId={courseId} version={version} onChanged={changed} />
    </>
  )
}

// 管理員後台「學分幣」分頁：再分成總覽、學生錢包、全站紀錄、獎勵數值、全站商品（網址 ?view=）
const COIN_VIEWS = { overview: '總覽', wallets: '學生錢包', ledger: '全站紀錄', rules: '獎勵數值', items: '全站商品' }

export function AdminCoinsPanel() {
  const [params, setParams] = useSearchParams()
  const view = COIN_VIEWS[params.get('view')] ? params.get('view') : 'overview'
  const [version, setVersion] = useState(0)          // 發放、扣回、退款後重新載入
  const [student, setStudent] = useState(null)       // 全站紀錄篩選的學生 { user_id, name }
  const changed = () => setVersion((v) => v + 1)
  const go = (next) => setParams(next === 'overview' ? {} : { view: next })
  return (
    <section className="panel">
      <div className="chips admin-coin-views" role="tablist" aria-label="學分幣功能">
        {Object.entries(COIN_VIEWS).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={view === key} className={view === key ? 'chip on' : 'chip'}
                  onClick={() => go(key)}>{label}</button>
        ))}
      </div>
      {view === 'overview' && <CoinOverview version={version} />}
      {view === 'wallets' && <WalletList version={version} onChanged={changed}
        onPick={(s) => { setStudent(s); go('ledger') }} />}
      {view === 'ledger' && <SiteLedger version={version} onChanged={changed} student={student} onClearStudent={() => setStudent(null)} />}
      {view === 'rules' && <>
        <p className="muted small">這裡改的是全站預設值；老師可以在自己的課程另外調整。</p>
        <RulesEditor base="/api/reward-rules" embedded />
      </>}
      {view === 'items' && <>
        <p className="muted small">全站商品所有學生都看得到；老師上架的課程商品在各課程的「學分幣」分頁管理。</p>
        <ShopManager courseId={null} embedded />
      </>}
    </section>
  )
}

// ---------------------------------------------------------------- 獎勵規則

function RulesEditor({ base, canReset = false, embedded = false }) {
  const [rules, setRules] = useState(null)
  const [edit, setEdit] = useState(null)        // { source_type, amount, daily_cap, enabled, min_watch_ratio, tiers }
  const [message, setMessage] = useState(null)

  useEffect(() => {
    api(base).then((res) => (res.ok ? setRules(res.data.rules) : setMessage({ error: true, text: errorMessage(res) })))
  }, [base])

  function start(r) {
    setMessage(null)
    setEdit({
      source_type: r.source_type, amount: r.amount, daily_cap: r.daily_cap ?? '', enabled: r.enabled,
      min_watch_ratio: r.params?.min_watch_ratio ?? '', tiers: (r.params?.tiers ?? []).map((t) => t.join(':')).join('、'),
    })
  }

  async function save(e) {
    e.preventDefault()
    const body = { amount: Number(edit.amount), daily_cap: edit.daily_cap === '' ? null : Number(edit.daily_cap), enabled: edit.enabled }
    if (edit.source_type === 'video_complete' && edit.min_watch_ratio !== '') body.min_watch_ratio = Number(edit.min_watch_ratio)
    if (edit.source_type === 'teach') {
      const tiers = edit.tiers.split(/[、,，\s]+/).filter(Boolean).map((t) => t.split(/[:：]/).map(Number))
      if (tiers.some((t) => t.length !== 2 || t.some((n) => !Number.isInteger(n) || n < 0))) {
        setMessage({ error: true, text: '分數級距格式：最低分:學分幣，用頓號分隔，例如 80:25、60:15、0:5' })
        return
      }
      body.tiers = tiers
    }
    const res = await api(`${base}/${edit.source_type}`, { method: 'PUT', body })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setRules(res.data.rules)
    setEdit(null)
    setMessage({ text: '已儲存，之後的獎勵會用新的數值（已發出的不變）。' })
  }

  async function reset(source) {
    const res = await api(`${base}/${source}`, { method: 'DELETE' })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setRules(res.data.rules)
    setMessage({ text: '已恢復全站預設值。' })
  }

  const Wrap = embedded ? 'div' : 'section'
  return (
    <Wrap className={embedded ? '' : 'panel'}>
      <h4>獎勵數值</h4>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {rules && (
        <div className="table-wrap">
          <table className="roster rule-table">
            <thead><tr><th>來源</th><th>學分幣</th><th>每日上限</th><th>狀態</th><th /></tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.source_type}>
                  <td>{LABEL[r.source_type]}{r.overridden && canReset && <span className="tag">本課調整</span>}</td>
                  <td>{r.source_type === 'teach'
                    ? (r.params?.tiers ?? []).map(([min, amt]) => `${min} 分以上 ${amt}`).join('、')
                    : r.amount}
                    {r.source_type === 'video_complete' && r.params?.min_watch_ratio > 0 &&
                      <span className="muted small">（至少看 {Math.round(r.params.min_watch_ratio * 100)}% 的時間）</span>}
                  </td>
                  <td>{r.daily_cap ?? '不限'}</td>
                  <td>{r.enabled ? '開啟' : <span className="tag warn">關閉</span>}</td>
                  <td className="row-actions">
                    <button className="ghost" onClick={() => start(r)}>調整</button>
                    {canReset && r.overridden && <button className="ghost" onClick={() => reset(r.source_type)}>恢復預設</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && (
        <form className="adjust-form" onSubmit={save}>
          <strong>{LABEL[edit.source_type]}</strong>
          {edit.source_type === 'teach'
            ? <label>分數級距（最低分:學分幣）<input value={edit.tiers} onChange={(e) => setEdit({ ...edit, tiers: e.target.value })} placeholder="80:25、60:15、0:5" /></label>
            : <label>學分幣<input type="number" min="0" max="10000" required value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></label>}
          <label>每日上限（空白＝不限）<input type="number" min="1" value={edit.daily_cap} onChange={(e) => setEdit({ ...edit, daily_cap: e.target.value })} /></label>
          {edit.source_type === 'video_complete' && (
            <label>至少觀看比例（0～1）<input type="number" min="0" max="1" step="0.1" value={edit.min_watch_ratio} onChange={(e) => setEdit({ ...edit, min_watch_ratio: e.target.value })} /></label>
          )}
          <label className="inline"><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} /> 開啟</label>
          <button>儲存</button>
          <button type="button" className="ghost" onClick={() => setEdit(null)}>取消</button>
        </form>
      )}
    </Wrap>
  )
}

// ---------------------------------------------------------------- 學生餘額、發放與扣回

function StudentCoins({ courseId, version, onChanged }) {
  const [students, setStudents] = useState(null)
  const [form, setForm] = useState({ student_id: '', amount: '', mode: 'grant', reason: '' })
  const [requestId, setRequestId] = useState(newRequestId)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = useCallback(() => api(`/api/courses/${courseId}/coins/students`).then((res) => {
    if (res.ok) setStudents(res.data.students)
    else setMessage({ error: true, text: errorMessage(res) })
  }), [courseId])
  useEffect(() => { load() }, [load, version])

  async function submit(e) {
    e.preventDefault()
    const n = Number(form.amount)
    setBusy(true)
    const res = await api(`/api/courses/${courseId}/coins/adjust`, {
      method: 'POST',
      body: { student_id: Number(form.student_id), amount: form.mode === 'grant' ? n : -n, reason: form.reason, request_id: requestId },
    })
    setBusy(false)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    const name = students.find((s) => s.user_id === Number(form.student_id))?.name
    setMessage({ text: `已${res.data.amount > 0 ? '發放' : '扣回'} ${Math.abs(res.data.amount)} 學分幣給 ${name}，學生會收到通知。` })
    setForm({ ...form, amount: '', reason: '' })
    setRequestId(newRequestId())          // 下一次是新的請求；同一次重送不會重複發
    onChanged()
  }

  return (
    <section className="panel">
      <h3>學生的學分幣</h3>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {students && students.length === 0 && <p className="muted small">這門課還沒有修課學生。</p>}
      {students && students.length > 0 && <>
        <form className="adjust-form" onSubmit={submit}>
          <label>學生
            <select required value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })}>
              <option value="">選擇學生</option>
              {students.map((s) => <option key={s.user_id} value={s.user_id}>{s.name}（餘額 {s.balance}）</option>)}
            </select>
          </label>
          <label>動作
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              <option value="grant">發放</option><option value="revoke">扣回</option>
            </select>
          </label>
          <label>數量（1～500）<input type="number" min="1" max="500" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label>原因（學生看得到）<input required maxLength={150} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="例如：課堂上台分享" /></label>
          <button disabled={busy}>{busy ? '處理中…' : form.mode === 'grant' ? '發放' : '扣回'}</button>
        </form>
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>學生</th><th>目前餘額</th><th>在本課獲得</th></tr></thead>
            <tbody>
              {students.map((s) => <tr key={s.user_id}><td>{s.name}</td><td>{s.balance}</td><td>{s.course_earned}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="muted small">餘額是學生在全站的總額；扣回超過餘額時只會扣到 0。</p>
      </>}
    </section>
  )
}

// ---------------------------------------------------------------- 本課帳本

function Ledger({ courseId, version, onChanged }) {
  const [txns, setTxns] = useState(null)
  const [next, setNext] = useState(null)
  const [refund, setRefund] = useState(null)       // { txn_id, reason }
  const [message, setMessage] = useState(null)

  const load = useCallback(async (before = null) => {
    const res = await api(`/api/courses/${courseId}/coins/transactions?limit=50${before ? `&before=${before}` : ''}`)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setTxns((old) => (before ? [...(old ?? []), ...res.data.transactions] : res.data.transactions))
    setNext(res.data.next_before)
  }, [courseId])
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
    <section className="panel">
      <h3>本課學分幣紀錄</h3>
      <p className="muted small">紀錄只能新增不能修改；更正會再寫一筆反向紀錄。</p>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {txns && txns.length === 0 && <p className="muted small">還沒有紀錄。</p>}
      {txns && txns.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>時間</th><th>學生</th><th>項目</th><th>數量</th><th>說明</th><th /></tr></thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.txn_id}>
                  <td className="muted">{fmtDateTime(t.created_at)}</td>
                  <td>{t.student_name}</td>
                  <td>{t.label}{t.item_title ? `：${t.item_title}` : ''}</td>
                  <td>{t.amount > 0 ? `+${t.amount}` : t.amount}</td>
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
    </section>
  )
}

// ---------------------------------------------------------------- 商品上架

const IMAGE_TYPES = ['cg', 'furniture', 'story']   // 可上傳圖片的商品類型（CG、家具上架前必須有圖；劇情的 CG 選填）
const CG_MARK = '[CG]'                               // 劇情裡單獨一行 [CG]：讀到下一句前展開劇情 CG
const EMPTY = { item_type: 'furniture', asset_key: '', title: '', description: '', price: '', story: '', story_host: 'junior', story_mood: 'afternoon', story_reflection: '' }

function parseStory(text) {
  const lines = []
  let cg = false
  for (const l of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    if (l.toUpperCase() === CG_MARK) { cg = true; continue }
    const m = l.match(/^(.{1,20}?)[:：]\s*(.+)$/)
    lines.push(m ? { speaker: m[1].trim(), text: m[2].trim(), ...(cg ? { cg: true } : {}) } : null)
    cg = false
  }
  return lines
}

function storyText(lines) {
  return lines.map((l) => `${l.cg ? `${CG_MARK}\n` : ''}${l.speaker}：${l.text}`).join('\n')
}

function ShopManager({ courseId, embedded = false, onChanged }) {
  const [items, setItems] = useState(null)
  const [removing, setRemoving] = useState(null)   // 等待確認刪除的商品
  const [form, setForm] = useState(null)        // 新增或編輯中的商品；item_id 有值＝編輯
  const [message, setMessage] = useState(null)

  const load = useCallback(() => api('/api/shop/manage/items').then((res) => {
    if (res.ok) setItems(res.data.items.filter((i) => (courseId == null ? i.course_id == null : i.course_id === courseId)))
    else setMessage({ error: true, text: errorMessage(res) })
  }), [courseId])
  useEffect(() => { load() }, [load])

  async function save(e) {
    e.preventDefault()
    let story
    if (form.item_type === 'story') {
      story = parseStory(form.story)
      if (story.length === 0 || story.some((l) => l === null)) {
        setMessage({ error: true, text: '劇情每行一句，格式「說話的人：內容」，例如「小傅：學長姐好！」' })
        return
      }
    }
    const reflection = (form.story_reflection ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
    if (story && reflection.length > 8) {
      setMessage({ error: true, text: '結尾心得最多 8 行。' })
      return
    }
    const res = form.item_id
      ? await api(`/api/shop/items/${form.item_id}`, { method: 'PUT', body: { title: form.title, description: form.description, price: Number(form.price), ...(story ? { story, story_host: form.story_host, story_mood: form.story_mood, story_reflection: reflection } : {}) } })
      : await api('/api/shop/items', {
        method: 'POST',
        body: { item_type: form.item_type, asset_key: form.asset_key, title: form.title, description: form.description, price: Number(form.price), course_id: courseId, ...(story ? { story, story_host: form.story_host, story_mood: form.story_mood, story_reflection: reflection } : {}) },
      })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setMessage({ text: form.item_id ? '已儲存。' : '已建立草稿，確認內容後按「上架」學生才看得到。' })
    setForm(null)
    load()
  }

  async function remove(item) {
    const res = await api(`/api/shop/items/${item.item_id}`, { method: 'DELETE' })
    setRemoving(null)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    const refunded = res.data.refunded
    setMessage({ text: `已刪除「${item.title}」${refunded ? `，並退款給 ${refunded} 位學生` : ''}。` })
    load()
    onChanged?.()
  }

  async function setStatus(item, status) {
    const res = await api(`/api/shop/items/${item.item_id}/status`, { method: 'POST', body: { status } })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setMessage({ text: `「${item.title}」${{ published: '已上架', retired: '已下架', draft: '已改回草稿' }[status]}。` })
    load()
  }

  const Wrap = embedded ? 'div' : 'section'
  return (
    <Wrap className={embedded ? '' : 'panel'}>
      <div className="heading-row">
        <h4>{courseId == null ? '全站商品' : '本課商品'}</h4>
        <span className="spacer" />
        {!form && <button className="ghost" onClick={() => { setMessage(null); setForm({ ...EMPTY }) }}>新增商品</button>}
      </div>
      {courseId != null && <p className="muted small">本課商品只有修這門課的學生看得到。</p>}
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {form && (
        <form className="adjust-form" onSubmit={save}>
          {!form.item_id && <>
            <label>類型
              <select value={form.item_type} onChange={(e) => setForm({ ...form, item_type: e.target.value })}>
                {ITEM_TYPES.map((t) => <option key={t} value={t}>{ITEM_TYPE[t]}</option>)}
              </select>
            </label>
            <label>素材代碼（英數、- 或 _）<input required pattern="[a-z0-9_\-]{1,60}" value={form.asset_key} onChange={(e) => setForm({ ...form, asset_key: e.target.value.toLowerCase() })} placeholder="sofa-red" /></label>
          </>}
          <label>名稱<input required maxLength={80} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label>價格<input type="number" min="1" max="100000" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
          <label style={{ flexBasis: '100%' }}>說明<input maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          {form.item_type === 'story' && <>
            <label>觸發角色<select value={form.story_host} onChange={(e) => setForm({ ...form, story_host: e.target.value })}>
              {Object.entries(STORY_HOST_NAME).map(([value, name]) => <option key={value} value={value}>{name}（{STORY_PLACE_NAME[STORY_HOME[value]]}）</option>)}
            </select></label>
            <label>氛圍（背景、配樂、環境音）<select value={form.story_mood} onChange={(e) => setForm({ ...form, story_mood: e.target.value })}>
              {Object.entries(STORY_MOODS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
          </>}
          {form.item_type === 'story' && (
            <label style={{ flexBasis: '100%' }}>劇情（每行「說話的人：內容」；單獨一行 [CG] 表示在下一句之前展開劇情 CG，CG 圖片建立後在列表上傳）
              <textarea rows={10} value={form.story} onChange={(e) => setForm({ ...form, story: e.target.value })} placeholder={'小傅：學長姐好！\n你：今天來複習外鍵吧'} />
            </label>
          )}
          {form.item_type === 'story' && (
            <label style={{ flexBasis: '100%' }}>結尾心得（劇情播完後在黑畫面上逐行出現的主角心聲：對角色的新印象、學到的事；每行一句，最多 8 行，可留白）
              <textarea rows={4} value={form.story_reflection} onChange={(e) => setForm({ ...form, story_reflection: e.target.value })} placeholder={'原來小傅也會緊張，只是比我早一步開口。\n我學到：外鍵指向的那一筆，一定要先存在。'} />
            </label>
          )}
          <button>{form.item_id ? '儲存' : '建立草稿'}</button>
          <button type="button" className="ghost" onClick={() => setForm(null)}>取消</button>
        </form>
      )}
      {items && items.length === 0 && !form && <p className="muted small">還沒有商品。</p>}
      {items && items.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>商品</th><th>類型</th><th>價格</th><th>狀態</th><th>擁有人數</th><th /></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.item_id}>
                  <td>{i.title}<div className="muted small">{i.asset_key}</div></td>
                  <td>{ITEM_TYPE[i.item_type]}</td>
                  <td>{i.price}</td>
                  <td>{i.status === 'published' ? <span className="tag good">{ITEM_STATUS[i.status]}</span> : ITEM_STATUS[i.status]}</td>
                  <td>{i.owners}</td>
                  <td className="row-actions">
                    <button className="ghost" onClick={() => setForm({
                      item_id: i.item_id, item_type: i.item_type, title: i.title, description: i.description, price: i.price,
                      story: storyText(i.content?.lines ?? []),
                      story_host: i.content?.host ?? 'junior', story_mood: i.content?.mood ?? 'afternoon',
                      story_reflection: (i.content?.reflection ?? []).join('\n'),
                    })}>編輯</button>
                    {i.status !== 'published' && <button className="ghost" onClick={() => setStatus(i, 'published')}>上架</button>}
                    {i.status === 'published' && <button className="ghost" onClick={() => setStatus(i, 'retired')}>下架</button>}
                    {IMAGE_TYPES.includes(i.item_type) && <CgUpload item={i} onDone={(text, error) => { setMessage({ text, error }); if (!error) load() }} />}
                    {removing !== i.item_id && <button className="linkish" onClick={() => setRemoving(i.item_id)}>刪除</button>}
                    {removing === i.item_id && <span className="row-actions">
                      <span className="small">{Number(i.owners) > 0 ? `會先退款給 ${i.owners} 位擁有的學生，確定刪除？` : '確定刪除？'}</span>
                      <button className="danger" onClick={() => remove(i)}>確定刪除</button>
                      <button className="ghost" onClick={() => setRemoving(null)}>取消</button>
                    </span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Wrap>
  )
}

// CG、家具圖片：每個商品自己的檔案欄（JPEG、PNG、WebP，最大 2 MB；家具建議去背 PNG）
function CgUpload({ item, onDone }) {
  const ref = useRef(null)
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)

  async function send() {
    const data = new FormData()
    data.append('file', file)
    setBusy(true)
    const res = await upload(`/api/shop/items/${item.item_id}/image`, data)
    setBusy(false)
    if (!res.ok) { onDone(errorMessage(res), true); return }
    setFile(null)
    if (ref.current) ref.current.value = ''
    onDone(`「${item.title}」的圖片已上傳。`, false)
  }

  return (
    <span className="row-actions">
      {item.has_image && <AuthImage className="shop-thumb cg-mini" src={`/api/shop/items/${item.item_id}/image`} alt={item.title} />}
      <FileInput inputRef={ref} chosen={file} buttonLabel={item.has_image ? '換圖片' : '選擇圖片'}
                 accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {file && <button className="ghost" onClick={send} disabled={busy}>{busy ? '上傳中…' : '上傳'}</button>}
    </span>
  )
}
