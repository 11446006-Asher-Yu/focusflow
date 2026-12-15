import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, useAuth } from '../auth.jsx'
import { ITEM_TYPE, ITEM_TYPES, announceReward } from '../coins.js'
import { IconCoin, IconHeart, IconLock } from '../icons.jsx'
import { fmtDateTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'
import { sfx } from '../audio/index.js'
import DialogueTheatre from '../world/DialogueTheatre.jsx'
import StoryScene from '../world/StoryScene.jsx'
import { STORY_HOME, STORY_HOST_NAME, STORY_PLACE_NAME } from '../world/storyMeta.js'
import '../coins.css'

// 賺取方式說明（數值以後端目前的全站設定為準；課程可能另有調整）
const EARN = [
  { title: '看完影片', desc: '每支影片第一次看完' },
  { title: '問 AI 問題', desc: '得到回答的提問（同一題同一天算一次）' },
  { title: '教 AI 學弟', desc: '依評分給幣，分數越高越多' },
  { title: '交流信箱', desc: '回答同學的問題被採納、被老師推薦' },
]

const ITEMS_PREVIEW = 8      // 錢包「我購買的商品」預設顯示幾件

// 劇情還沒看過：告訴學生去哪裡、找誰觸發
function StoryWhere({ item }) {
  const host = item.content?.host in STORY_HOME ? item.content.host : 'junior'
  return (
    <div className="story-where">
      <span className="small">✦ 到校園的「{STORY_PLACE_NAME[STORY_HOME[host]]}」找{STORY_HOST_NAME[host]}對話，選「獨家劇情」開始</span>
      <Link className="button-link small" to="/campus">前往校園</Link>
    </div>
  )
}

// 錢包：餘額、賺取方式、我購買的商品、我的收藏（願望清單）、交易紀錄
export default function WalletPage() {
  const { user } = useAuth()
  const [wallet, setWallet] = useState(null)
  const [items, setItems] = useState(null)
  const [txns, setTxns] = useState(null)
  const [next, setNext] = useState(null)
  const [open, setOpen] = useState(null)
  const [error, setError] = useState('')
  const [wishes, setWishes] = useState(null)
  const reading = items?.find((i) => i.item_id === open && i.item_type === 'story')   // 正在回顧的劇情
  // 商品會越買越多：可依類型篩選，預設只列最近的幾件
  const [kind, setKind] = useState('')
  const [all, setAll] = useState(false)
  const kinds = ITEM_TYPES.filter((t) => items?.some((i) => i.item_type === t))
  const filtered = (items ?? []).filter((i) => !kind || i.item_type === kind)
  const shown = all ? filtered : filtered.slice(0, ITEMS_PREVIEW)

  const loadTxns = useCallback(async (before = null) => {
    const res = await api(`/api/wallet/transactions?limit=30${before ? `&before=${before}` : ''}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setTxns((old) => (before ? [...(old ?? []), ...res.data.transactions] : res.data.transactions))
    setNext(res.data.next_before)
  }, [])

  useEffect(() => {
    api('/api/wallet').then((res) => (res.ok ? setWallet(res.data) : setError(errorMessage(res))))
    api('/api/me/items').then((res) => (res.ok ? setItems(res.data.items) : setError(errorMessage(res))))
    if (user?.role === 'student') api('/api/me/wishlist').then((res) => res.ok && setWishes(res.data.items))
    loadTxns()
  }, [loadTxns, user?.role])

  async function unwish(item) {
    setWishes((list) => list.filter((w) => w.item_id !== item.item_id))
    const res = await api(`/api/shop/items/${item.item_id}/wish`, { method: 'DELETE' })
    if (!res.ok) setError(errorMessage(res))
  }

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
        <h3>我購買的商品</h3>
        {items && items.length === 0 && <p className="muted">還沒有購買商品。到<Link to="/shop">商店</Link>用學分幣換角色動畫、CG、劇情、家具與新地圖。</p>}
        {items && kinds.length > 1 && (
          <div className="chips" role="group" aria-label="依類型篩選">
            <button className={kind === '' ? 'chip on' : 'chip'} aria-pressed={kind === ''} onClick={() => setKind('')}>全部 {items.length}</button>
            {kinds.map((t) => (
              <button key={t} className={kind === t ? 'chip on' : 'chip'} aria-pressed={kind === t} onClick={() => setKind(t)}>
                {ITEM_TYPE[t]} {items.filter((i) => i.item_type === t).length}
              </button>
            ))}
          </div>
        )}
        {items && items.length > 0 && (
          <div className="shop-grid">
            {shown.map((i) => (
              <article key={i.item_id} className="shop-card owned">
                <ItemThumb item={i} />
                <span className="tag">{ITEM_TYPE[i.item_type]}</span>
                <h3>{i.title}</h3>
                {i.description && <p className="desc">{i.description}</p>}
                <span className="muted small">{fmtDateTime(i.acquired_at)} 取得</span>
                {i.item_type === 'story' && (i.story_seen_at
                  ? <button className="ghost" onClick={() => setOpen(i.item_id)}>回顧劇情</button>
                  : <StoryWhere item={i} />)}
                {i.item_type === 'furniture' && <Link className="small" to={`/studio?place=${i.item_id}`}>到個人工作室擺放</Link>}
                {['outfit', 'animation', 'map'].includes(i.item_type) && (
                  <span className="muted small">素材代碼 {i.asset_key}：{USE_HINT[i.item_type]}</span>
                )}
              </article>
            ))}
          </div>
        )}
        {filtered.length > ITEMS_PREVIEW && (
          <button className="ghost wallet-more" onClick={() => setAll((v) => !v)}>
            {all ? '收合' : `顯示全部 ${filtered.length} 件`}
          </button>
        )}
      </section>

      {wishes && (
        <section className="panel">
          <h3>我的收藏</h3>
          {wishes.length === 0 && <p className="muted">還沒有收藏。在<Link to="/shop">商店</Link>點商品上的愛心，先收藏起來，學分幣夠了再買。</p>}
          {wishes.length > 0 && (
            <ul className="wish-list">
              {wishes.map((w) => {
                const short = w.price - (wallet?.balance ?? 0)
                return (
                  <li key={w.item_id}>
                    <span className="wish-title"><b>{w.title}</b><span className="muted small">{ITEM_TYPE[w.item_type]}</span></span>
                    <span className="shop-price"><IconCoin size={15} />{w.price}</span>
                    <span className="small">{!w.available ? '已下架' : short > 0 ? `還差 ${short}` : '學分幣夠了！'}</span>
                    {w.available && <Link className="small" to={`/shop?item=${w.item_id}`}>{short > 0 ? '查看' : '去購買'}</Link>}
                    <button className="linkish small" type="button" onClick={() => unwish(w)}>移除</button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {reading && <StoryReplay item={reading} playerName={user.name} onClose={() => setOpen(null)} />}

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

function ItemThumb({ item, large = false }) {
  // 劇情 CG 是獨家內容：沒買之前只顯示「購買後解鎖」，不載入圖片
  if (item.item_type === 'story' && item.has_image && !item.owned && !item.acquired_at) {
    return <div className={`shop-thumb story-locked${large ? ' large' : ''}`}><span><IconLock size={large ? 22 : 16} /> 含獨家 CG・購買後解鎖</span></div>
  }
  if (item.item_type === 'story' && item.has_image) return <AuthImage className={`shop-thumb${large ? ' large' : ''}`} src={`/api/shop/items/${item.item_id}/image`} alt={item.title} />
  // 家具是去背圖：完整顯示（contain），不裁掉椅背、櫃頂；CG 是橫幅插畫，維持填滿
  const fit = item.item_type === 'furniture' ? ' contain' : ''
  if (['cg', 'furniture'].includes(item.item_type) && item.has_image) return <AuthImage className={`shop-thumb${fit}${large ? ' large' : ''}`} src={`/api/shop/items/${item.item_id}/image`} alt={item.title} />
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

// 商品細節：大圖、完整說明、價格與購買（像逛購物網站點進商品頁）
function ItemDetail({ item, balance, onClose, buyControls, wishButton }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const short = !item.owned && balance < item.price
  return (
    <div className="modal shop-modal" role="dialog" aria-modal="true" aria-label={`${item.title} 商品細節`} onClick={onClose}>
      <div className="modal-body shop-detail" onClick={(e) => e.stopPropagation()}>
        <button className="ghost shop-detail-close" onClick={onClose} aria-label="關閉商品細節" autoFocus>✕</button>
        <ItemThumb item={item} large />
        <div className="shop-detail-info">
          <span className="tag">{ITEM_TYPE[item.item_type]}{item.course_title ? `・${item.course_title}` : '・全站商品'}</span>
          <h3>{item.title}</h3>
          <span className="shop-price big"><IconCoin size={22} />{item.price}</span>
          {item.description && <p className="shop-detail-desc">{item.description}</p>}
          <dl className="shop-detail-facts">
            <div><dt>類型</dt><dd>{ITEM_TYPE[item.item_type]}</dd></div>
            <div><dt>適用範圍</dt><dd>{item.course_title ? `「${item.course_title}」的學生` : '所有學生'}</dd></div>
            {item.item_type === 'furniture' && <div><dt>使用方式</dt><dd>購買後按「立刻擺放」，或到「我的工作室」點上方的「擺放」提示，家具就會放進房間</dd></div>}
            {item.item_type === 'story' && <div><dt>使用方式</dt><dd>購買後到校園地圖找{STORY_HOST_NAME[item.story_host ?? item.content?.host] ?? '角色'}對話（頭上會出現 ✦），選「獨家劇情」開始{item.has_image ? '，劇情高潮會展開獨家 CG' : ''}；看過後可在錢包回顧</dd></div>}
            {!item.owned && <div><dt>我的學分幣</dt><dd>{balance}{short ? `（還差 ${item.price - balance}）` : `（買完剩 ${balance - item.price}）`}</dd></div>}
          </dl>
          <div className="buy-row">{buyControls}{wishButton}</div>
        </div>
      </div>
    </div>
  )
}

// 錢包回顧劇情：用校園地圖同一個對話框播放（場景、配樂、環境音、CG 都一樣）
function StoryReplay({ item, playerName, onClose }) {
  return (
    <DialogueTheatre open talking titleId="story-scene-title">
      <StoryScene item={item} playerName={playerName} onClose={onClose} />
    </DialogueTheatre>
  )
}

// 商店：依類型篩選、購買前再確認一次
export function ShopPage() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [type, setType] = useState('')     // '' 全部；'wish' 我的收藏；其他為商品類型
  const [confirm, setConfirm] = useState(null)
  const [detail, setDetail] = useState(null)        // 正在看細節的商品 item_id
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = useCallback(async () => {
    const res = await api('/api/shop/items')
    if (res.ok) setData(res.data)
    else setMessage({ error: true, text: errorMessage(res) })
  }, [])
  useEffect(() => { load() }, [load])
  // 錢包「我的收藏」帶 ?item= 進來：直接打開那件商品的細節
  const opened = useRef(false)
  useEffect(() => {
    const want = Number(new URLSearchParams(window.location.search).get('item'))
    if (!data || opened.current || !want) return
    opened.current = true
    if (data.items.some((i) => i.item_id === want)) setDetail(want)
  }, [data])

  async function buy(item) {
    setBusy(true)
    const res = await api(`/api/shop/items/${item.item_id}/purchase`, { method: 'POST' })
    setBusy(false)
    setConfirm(null)
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    sfx('buy')
    setMessage({ text: `已購買「${item.title}」，可以在錢包的「我購買的商品」找到。`, place: item.item_type === 'furniture' ? item.item_id : null })
    announceReward({ amount: 0, balance: res.data.balance })
    load()
  }

  const items = (data?.items ?? []).filter((i) => !type || (type === 'wish' ? i.wished && !i.owned : i.item_type === type))

  async function toggleWish(item) {
    const wished = !item.wished
    setData((d) => ({ ...d, items: d.items.map((i) => (i.item_id === item.item_id ? { ...i, wished } : i)) }))
    const res = await api(`/api/shop/items/${item.item_id}/wish`, { method: wished ? 'PUT' : 'DELETE' })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); load() }
  }
  function WishButton({ item, label = false }) {
    if (user.role !== 'student' || item.owned) return null
    const text = item.wished ? `取消收藏「${item.title}」` : `收藏「${item.title}」`
    return (
      <button type="button" className={`wish-btn${item.wished ? ' on' : ''}${label ? ' labeled' : ''}`} aria-pressed={!!item.wished}
              aria-label={text} title={text} onClick={(e) => { e.stopPropagation(); toggleWish(item) }}>
        <IconHeart size={label ? 18 : 20} filled={item.wished} />{label && (item.wished ? '已收藏' : '收藏')}
      </button>
    )
  }
  const balance = data?.balance ?? 0
  const shown = data?.items.find((i) => i.item_id === detail)

  // 購買按鈕（卡片與商品細節共用）：先按「購買」，再「確定購買」
  function BuyControls({ item }) {
    const short = balance < item.price
    if (item.owned) return <span className="tag good">已擁有</span>
    if (user.role !== 'student') return null
    if (confirm === item.item_id) return (
      <span className="buy-confirm">
        <span className="small">花 {item.price} 學分幣購買？</span>
        <button onClick={() => buy(item)} disabled={busy}>{busy ? '購買中…' : '確定購買'}</button>
        <button className="ghost" onClick={() => setConfirm(null)} disabled={busy}>取消</button>
      </span>
    )
    return (
      <button onClick={() => setConfirm(item.item_id)} disabled={short} title={short ? `還差 ${item.price - balance} 學分幣` : undefined}>
        {short ? <><IconLock size={14} /> 還差 {item.price - balance}</> : '購買'}
      </button>
    )
  }
  const types = ITEM_TYPES.filter((t) => data?.items.some((i) => i.item_type === t))

  return (
    <Layout>
      <p className="small"><Link to="/wallet">← 我的學分幣</Link></p>
      <div className="heading-row">
        <h2>商店</h2>
        <span className="spacer" />
        <span className="shop-price"><IconCoin size={18} />{data?.balance ?? '…'}</span>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}
        {message.place && <> <Link to={`/studio?place=${message.place}`}>立刻擺放到工作室 →</Link></>}</p>}
      {(types.length > 1 || user.role === 'student') && (
        <div className="shop-filter" role="group" aria-label="商品類型">
          <button className={type === '' ? 'chip on' : 'chip'} aria-pressed={type === ''} onClick={() => setType('')}>全部</button>
          {user.role === 'student' && <button className={type === 'wish' ? 'chip on' : 'chip'} aria-pressed={type === 'wish'} onClick={() => setType('wish')}>♡ 我的收藏</button>}
          {types.length > 1 && types.map((t) => (
            <button key={t} className={type === t ? 'chip on' : 'chip'} aria-pressed={type === t} onClick={() => setType(t)}>{ITEM_TYPE[t]}</button>
          ))}
        </div>
      )}
      {data && items.length === 0 && type === 'wish' && <p className="muted">還沒有收藏。點商品圖片右上角的愛心，先收藏起來，學分幣夠了再買。</p>}
      {data && items.length === 0 && type !== 'wish' && <p className="muted">商店還沒有上架商品，老師上架後就會出現在這裡。</p>}
      <div className="shop-grid">
        {items.map((i) => (
          <article key={i.item_id} className={`shop-card${i.owned ? ' owned' : ''}`}>
            <WishButton item={i} />
            <button type="button" className="shop-open" onClick={() => { setConfirm(null); setDetail(i.item_id) }}
                    aria-label={`查看「${i.title}」的商品細節`}>
              <ItemThumb item={i} />
              <span className="tag">{ITEM_TYPE[i.item_type]}{i.course_title ? `・${i.course_title}` : ''}</span>
              <h3>{i.title}</h3>
              <p className="desc">{i.description}</p>
            </button>
            <div className="buy-row">
              <span className="shop-price"><IconCoin size={16} />{i.price}</span>
              <span className="spacer" />
              {confirm !== i.item_id && <BuyControls item={i} />}
            </div>
            {confirm === i.item_id && detail === null && <div className="buy-row"><BuyControls item={i} /></div>}
          </article>
        ))}
      </div>
      {shown && <ItemDetail item={shown} balance={balance} onClose={() => { setDetail(null); setConfirm(null) }}
                            buyControls={<BuyControls item={shown} />} wishButton={<WishButton item={shown} label />} />}
    </Layout>
  )
}
