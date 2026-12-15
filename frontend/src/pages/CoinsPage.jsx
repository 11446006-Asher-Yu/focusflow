import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, useAuth } from '../auth.jsx'
import { ITEM_TYPE, ITEM_TYPES, announceReward } from '../coins.js'
import { IconCoin, IconLock } from '../icons.jsx'
import { fmtDateTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'
import '../coins.css'

// 賺取方式說明（數值以後端目前的全站設定為準；課程可能另有調整）
const EARN = [
  { title: '看完影片', desc: '每支影片第一次看完' },
  { title: '問 AI 問題', desc: '得到回答的提問（同一題同一天算一次）' },
  { title: '教 AI 學弟', desc: '依評分給幣，分數越高越多' },
  { title: '交流信箱', desc: '回答同學的問題被採納、被老師推薦' },
]

// 錢包：餘額、賺取方式、我的收藏、交易紀錄
export default function WalletPage() {
  const { user } = useAuth()
  const [wallet, setWallet] = useState(null)
  const [items, setItems] = useState(null)
  const [txns, setTxns] = useState(null)
  const [next, setNext] = useState(null)
  const [open, setOpen] = useState(null)
  const [error, setError] = useState('')

  const loadTxns = useCallback(async (before = null) => {
    const res = await api(`/api/wallet/transactions?limit=30${before ? `&before=${before}` : ''}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setTxns((old) => (before ? [...(old ?? []), ...res.data.transactions] : res.data.transactions))
    setNext(res.data.next_before)
  }, [])

  useEffect(() => {
    api('/api/wallet').then((res) => (res.ok ? setWallet(res.data) : setError(errorMessage(res))))
    api('/api/me/items').then((res) => (res.ok ? setItems(res.data.items) : setError(errorMessage(res))))
    loadTxns()
  }, [loadTxns])

  return (
    <Layout>
      <p className="small"><Link to={ROLE_HOME[user.role]}>← {ROLE_HOME_LABEL[user.role]}</Link></p>
      <h2>我的學分幣</h2>
      {error && <p className="error">{error}</p>}
      <section className="panel">
        <div className="wallet-hero">
          <div className="wallet-balance"><IconCoin size={34} />{wallet?.balance ?? '…'}<small>學分幣</small></div>
          <span className="spacer" />
          <span className="muted small-inline">累計獲得 {wallet?.lifetime_earned ?? '…'}</span>
          {user.role === 'student' && <Link className="button-link primary" to="/shop">前往商店</Link>}
        </div>
      </section>

      <section className="panel">
        <h3>怎麼賺學分幣</h3>
        <ul className="earn-grid">
          {EARN.map((e) => <li key={e.title}><strong>{e.title}</strong><span className="muted small">{e.desc}</span></li>)}
        </ul>
        <p className="muted small">學習次數沒有上限；同一件事只算一次。各課老師可能調整數值。</p>
      </section>

      <section className="panel">
        <h3>我的收藏</h3>
        {items && items.length === 0 && <p className="muted">還沒有收藏。到<Link to="/shop">商店</Link>用學分幣換角色動畫、CG、劇情、家具與新地圖。</p>}
        {items && items.length > 0 && (
          <div className="shop-grid">
            {items.map((i) => (
              <article key={i.item_id} className="shop-card owned">
                <ItemThumb item={i} />
                <span className="tag">{ITEM_TYPE[i.item_type]}</span>
                <h3>{i.title}</h3>
                {i.description && <p className="desc">{i.description}</p>}
                <span className="muted small">{fmtDateTime(i.acquired_at)} 取得</span>
                {i.item_type === 'story' && (
                  <button className="ghost" onClick={() => setOpen(open === i.item_id ? null : i.item_id)} aria-expanded={open === i.item_id}>
                    {open === i.item_id ? '收起劇情' : '閱讀劇情'}
                  </button>
                )}
                {i.item_type === 'story' && open === i.item_id && <Story lines={i.content?.lines ?? []} />}
                {i.item_type === 'furniture' && <Link className="small" to="/studio">到個人工作室擺放</Link>}
                {['outfit', 'animation', 'map'].includes(i.item_type) && (
                  <span className="muted small">素材代碼 {i.asset_key}：{USE_HINT[i.item_type]}</span>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <h3>交易紀錄</h3>
        {txns && txns.length === 0 && <p className="muted">還沒有紀錄。看完一支影片就能拿到第一筆學分幣。</p>}
        {txns && txns.length > 0 && (
          <ul className="txn-list">
            {txns.map((t) => (
              <li key={t.txn_id}>
                <span className={`amt ${t.amount > 0 ? 'plus' : 'minus'}`}>{t.amount > 0 ? `+${t.amount}` : t.amount}</span>
                <span className="what">
                  {t.label}{t.item_title ? `：${t.item_title}` : ''}{t.course_title ? `（${t.course_title}）` : ''}
                  {t.reason && <span className="muted small"> — {t.reason}{t.actor_name ? `，${t.actor_name}` : ''}</span>}
                </span>
                <span className="muted small">{fmtDateTime(t.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
        {next && <p><button className="ghost" onClick={() => loadTxns(next)}>載入更早的紀錄</button></p>}
      </section>
    </Layout>
  )
}

// 家具可在個人工作室擺放（用上架時上傳的圖片）；服裝、動畫、地圖目前只記錄「已解鎖」
const USE_HINT = {
  outfit: '已解鎖，素材上線後可在「我的人物」換裝',
  animation: '已解鎖，素材上線後可在校園地圖播放', map: '已解鎖，地圖上線後可從校園地圖前往',
}

function ItemThumb({ item }) {
  if (['cg', 'furniture'].includes(item.item_type) && item.has_image) return <AuthImage className="shop-thumb" src={`/api/shop/items/${item.item_id}/image`} alt={item.title} />
  return <div className="shop-thumb" aria-hidden="true"><span>{ITEM_TYPE[item.item_type]}</span></div>
}

// 圖片 API 需要登入憑證，<img src> 帶不了 Authorization，所以先抓成 blob 再顯示
export function AuthImage({ src, alt, className }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let alive = true
    let made = null
    const token = localStorage.getItem('ff_token')
    fetch(src, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (alive && b) { made = URL.createObjectURL(b); setUrl(made) } })
      .catch(() => {})
    return () => { alive = false; if (made) URL.revokeObjectURL(made) }
  }, [src])
  return <div className={className}>{url ? <img src={url} alt={alt} /> : <span className="muted small">載入中…</span>}</div>
}

function Story({ lines }) {
  return (
    <div className="story-box">
      {lines.map((l, n) => <p key={n} className="story-line"><b>{l.speaker}</b>{l.text}</p>)}
    </div>
  )
}

// 商店：依類型篩選、購買前再確認一次
export function ShopPage() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [type, setType] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = useCallback(async () => {
    const res = await api('/api/shop/items')
    if (res.ok) setData(res.data)
    else setMessage({ error: true, text: errorMessage(res) })
  }, [])
  useEffect(() => { load() }, [load])

  async function buy(item) {
    setBusy(true)
    const res = await api(`/api/shop/items/${item.item_id}/purchase`, { method: 'POST' })
    setBusy(false)
    setConfirm(null)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    sfx('buy')
    setMessage({ text: `已購買「${item.title}」，可以在錢包的「我的收藏」找到。` })
    announceReward({ amount: 0, balance: res.data.balance })
    load()
  }

  const items = (data?.items ?? []).filter((i) => !type || i.item_type === type)
  const types = ITEM_TYPES.filter((t) => data?.items.some((i) => i.item_type === t))

  return (
    <Layout>
      <p className="small"><Link to="/wallet">← 我的學分幣</Link></p>
      <div className="heading-row">
        <h2>商店</h2>
        <span className="spacer" />
        <span className="shop-price"><IconCoin size={18} />{data?.balance ?? '…'}</span>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {types.length > 1 && (
        <div className="shop-filter" role="group" aria-label="商品類型">
          <button className={type === '' ? 'chip on' : 'chip'} aria-pressed={type === ''} onClick={() => setType('')}>全部</button>
          {types.map((t) => (
            <button key={t} className={type === t ? 'chip on' : 'chip'} aria-pressed={type === t} onClick={() => setType(t)}>{ITEM_TYPE[t]}</button>
          ))}
        </div>
      )}
      {data && items.length === 0 && <p className="muted">商店還沒有上架商品，老師上架後就會出現在這裡。</p>}
      <div className="shop-grid">
        {items.map((i) => {
          const short = (data?.balance ?? 0) < i.price
          return (
            <article key={i.item_id} className={`shop-card${i.owned ? ' owned' : ''}`}>
              <ItemThumb item={i} />
              <span className="tag">{ITEM_TYPE[i.item_type]}{i.course_title ? `・${i.course_title}` : ''}</span>
              <h3>{i.title}</h3>
              <p className="desc">{i.description}</p>
              <div className="buy-row">
                <span className="shop-price"><IconCoin size={16} />{i.price}</span>
                <span className="spacer" />
                {i.owned && <span className="tag good">已擁有</span>}
                {!i.owned && user.role === 'student' && confirm !== i.item_id && (
                  <button onClick={() => setConfirm(i.item_id)} disabled={short}
                          title={short ? `還差 ${i.price - (data?.balance ?? 0)} 學分幣` : undefined}>
                    {short ? <><IconLock size={14} /> 還差 {i.price - (data?.balance ?? 0)}</> : '購買'}
                  </button>
                )}
              </div>
              {confirm === i.item_id && (
                <div className="buy-row">
                  <span className="small">花 {i.price} 學分幣購買？</span>
                  <button onClick={() => buy(i)} disabled={busy}>{busy ? '購買中…' : '確定購買'}</button>
                  <button className="ghost" onClick={() => setConfirm(null)} disabled={busy}>取消</button>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </Layout>
  )
}
