import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage, upload } from '../api.js'
import { useAuth } from '../auth.jsx'
import StudioMap from './StudioMap.jsx'
import TouchJoystick from './TouchJoystick.jsx'
import { tapThrough } from './joystickTap.js'
import { clampStudioZoom, studioPan, studioZoomRange } from './studioCamera.js'
import { ArtworkCard } from './StudioArtwork.jsx'
import { artworkFile } from './artworkFile.js'
import { useOwnedFurniture } from './shopFurniture.jsx'
import { FLOORS, FURNITURE, VISIBILITY, WALLS, furniturePosition } from './studioLayout.js'
import { freeFurniturePosition, placementIssue } from './studioGeometry.js'
import { sfx, useMusic } from '../audio/index.js'
import './studio.css'
import './studio-adjust.css'

// 「作品與訪客」面板的分頁；房間外觀與家具的操作都集中在「開始佈置」
const tabs = { artwork: '作品', guests: '訪客' }

function Appearance({ draft, onChange }) {
  return (
    <div className="studio-fields">
      <label>牆面<select value={draft.wall} onChange={(event) => onChange({ wall: event.target.value })}>
        {Object.entries(WALLS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>地板<select value={draft.floor} onChange={(event) => onChange({ floor: event.target.value })}>
        {Object.entries(FLOORS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
    </div>
  )
}

function Furniture({ selected, owned, placed, onAdd, onMove, onRemove }) {
  return (
    <>
      <p className="studio-palette-title" id="studio-palette-title">新增家具</p>
      <div className="studio-palette" aria-labelledby="studio-palette-title">
        {Object.entries(FURNITURE).map(([kind, item]) => <button className="ghost" type="button" key={kind}
          onClick={() => onAdd(kind)}>{item.label}</button>)}
      </div>
      {owned.length > 0 && <>
        {/* 商店家具會越買越多：沒擺放的列在前面，已擺放的收進「已擺放」裡 */}
        <p className="studio-palette-title" id="studio-owned-title">我購買的商品（商店買的家具）</p>
        {owned.some((item) => !placed.has(item.item_id)) && <div className="studio-palette" aria-labelledby="studio-owned-title">
          {owned.filter((item) => !placed.has(item.item_id)).map((item) => <button className="ghost studio-new-item" type="button" key={item.item_id}
            onClick={() => onAdd('item', null, false, item)}>{item.title}<span className="studio-new-tag">未擺放</span></button>)}
        </div>}
        {owned.some((item) => placed.has(item.item_id)) && <details className="studio-placed">
          <summary>已擺放 {owned.filter((item) => placed.has(item.item_id)).length} 件</summary>
          <div className="studio-palette">
            {owned.filter((item) => placed.has(item.item_id)).map((item) => <button className="ghost" type="button" key={item.item_id}
              onClick={() => onAdd('item', null, false, item)}>{item.title}</button>)}
          </div>
        </details>}
      </>}
      {selected && <div className="studio-tools" aria-label="移動選取的家具">
        {Object.entries({ 左: [-2, 0], 右: [2, 0], 上: [0, -2], 下: [0, 2] }).map(([label, [x, y]]) =>
          <button className="ghost" type="button" key={label} aria-label={`向${label}微調`}
            onClick={() => onMove(selected.id, { x: selected.x + x, y: selected.y + y })}>{label}</button>)}
        <button className="linkish" type="button" onClick={() => onRemove(selected.id)}>移除家具</button>
      </div>}
    </>
  )
}

function WorkEditor({ works, onAdd, onUpdate, onHang, onDelete }) {
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(null)   // 等待確認刪除的作品
  const [message, setMessage] = useState('')
  const [adding, setAdding] = useState(true)
  const [fileName, setFileName] = useState('')

  async function publish(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setMessage('')
    try {
      const file = await artworkFile(data.get('file')?.size ? data.get('file') : null)
      data.delete('file')
      if (file) data.set('file', file, 'artwork.webp')
      const response = await upload('/api/campus/artwork', data)
      if (!response.ok) throw new Error(errorMessage(response))
      onAdd(response.data.artwork)
      form.reset()
      setFileName('')
      setAdding(false)
    } catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }

  async function sharing(work, settings) {
    setBusy(true)
    setMessage('')
    const response = await api(`/api/campus/artwork/${work.artwork_id}`, {
      method: 'PATCH', body: { room_public: work.room_public, exhibit: work.exhibit, ...settings },
    })
    if (response.ok) onUpdate(response.data.artwork)
    else setMessage(errorMessage(response))
    setBusy(false)
  }

  async function remove(work) {
    setBusy(true)
    setMessage('')
    const response = await api(`/api/campus/artwork/${work.artwork_id}`, { method: 'DELETE' })
    setBusy(false)
    setRemoving(null)
    if (response.ok) onDelete(work.artwork_id)
    else setMessage(errorMessage(response))
  }

  return (
    <div className="studio-work-tools">
      {adding ? (
        <form className="studio-work-form" onSubmit={publish}>
          <label>作品名稱<input name="title" maxLength={80} required /></label>
          <label>作品說明<textarea name="caption" rows={2} maxLength={800} /></label>
          <div className="studio-file-field">
            <span>圖片（選填）</span>
            <label className="studio-file-pick">
              <input name="file" type="file" accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setFileName(event.target.files?.[0]?.name ?? '')} />
              選擇圖片
            </label>
            <span className="studio-file-name">{fileName || '尚未選擇圖片'}</span>
          </div>
          <button type="submit" disabled={busy}>新增作品</button>
        </form>
      ) : <button className="ghost" type="button" onClick={() => setAdding(true)}>新增作品</button>}
      {message && <p role="alert">{message}</p>}
      {works.map((work) => (
        <div className="studio-work-entry" key={work.artwork_id}>
          <ArtworkCard work={work} />
          <div className="studio-tools">
            <button type="button" className="ghost" onClick={() => onHang(work.artwork_id)}>掛到牆上</button>
            <label><input type="checkbox" checked={work.room_public} disabled={busy}
              onChange={(event) => sharing(work, { room_public: event.target.checked })} />工作室訪客可見</label>
            <label><input type="checkbox" checked={work.exhibit} disabled={busy}
              onChange={(event) => sharing(work, { exhibit: event.target.checked })} />加入校園展覽</label>
            {removing !== work.artwork_id && <button type="button" className="linkish" disabled={busy}
              onClick={() => setRemoving(work.artwork_id)}>刪除作品</button>}
          </div>
          {removing === work.artwork_id && <div className="studio-tools studio-confirm" role="group" aria-label="確認刪除作品">
            <span>刪除後無法復原；掛在牆上的會變成空畫框，也會從校園展覽拿掉。</span>
            <button type="button" className="danger" disabled={busy} onClick={() => remove(work)}>確定刪除</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setRemoving(null)}>取消</button>
          </div>}
        </div>
      ))}
    </div>
  )
}

function Invitations({ invitees, onChange }) {
  const [list, setList] = useState(null)
  useEffect(() => {
    let active = true
    api('/api/campus/neighbors').then((response) => {
      if (active) setList(response.ok ? response.data.neighbors : [])
    })
    return () => { active = false }
  }, [])

  if (!list) return <p role="status">載入同課名單中…</p>
  const missing = invitees.filter((id) => !list.some((person) => person.user_id === id))
  const candidates = [...list, ...missing.map((user_id) => ({ user_id, name: `已邀請的使用者 ${user_id}` }))]
  return (
    <fieldset className="studio-invite-list">
      <legend>邀請名單</legend>
      {candidates.length ? candidates.map((person) => (
        <label key={person.user_id}><input type="checkbox" checked={invitees.includes(person.user_id)}
          onChange={(event) => onChange(event.target.checked ? [...invitees, person.user_id]
            : invitees.filter((id) => id !== person.user_id))} />{person.name}</label>
      )) : <p>目前沒有可邀請的同課教師或同學。</p>}
    </fieldset>
  )
}

export default function StudioPage() {
  const { ownerId } = useParams()
  const location = useLocation()
  const { user } = useAuth()
  const [state, setState] = useState(null)
  const [draft, setDraft] = useState(null)
  const [activeTab, setActiveTab] = useState('artwork')
  const [selected, setSelected] = useState(null)
  const [viewed, setViewed] = useState(null)
  const [edit, setEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  useMusic('home')                     // 工作室的音樂盒配樂（配樂開關打開時才會播）
  useEffect(() => { sfx('welcome') }, [])   // 走進工作室：風鈴歡迎聲（還沒點過頁面時瀏覽器不讓出聲，就安靜進來）
  // 「工作室已儲存。」這類成功訊息顯示 1.5 秒後自動消失；錯誤訊息要使用者處理，留著不收
  useEffect(() => {
    if (!notice || notice.error) return undefined
    const timer = setTimeout(() => setNotice((current) => (current === notice ? null : current)), 1500)
    return () => clearTimeout(timer)
  }, [notice])
  const [reload, setReload] = useState(0)
  const [expanded, setExpanded] = useState(true)
  const [panelOpen, setPanelOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)   // 全螢幕時面板可收合成標題列，露出後面的房間
  const fullscreenButton = useRef(null)
  const ownedFurniture = useOwnedFurniture(!ownerId && user?.role === 'student')   // 只有自己的工作室需要
  const navigate = useNavigate()
  const placeParam = Number(new URLSearchParams(location.search).get('place')) || null   // 商店／錢包「立刻擺放」帶來的商品編號
  // 已買但還沒擺進房間的家具：頂端提示一鍵擺放；商店帶 ?place= 進來時直接放進房間並選取
  const placedItems = new Set((draft?.layout.objects ?? []).map((entry) => entry.item).filter(Boolean))
  const unplaced = ownedFurniture.filter((item) => !placedItems.has(item.item_id))
  const placeHandled = useRef(null)
  useEffect(() => {
    if (!placeParam || !draft || !state?.editable || placeHandled.current === placeParam) return
    const item = ownedFurniture.find((entry) => entry.item_id === placeParam)
    if (!item) return                                   // 收藏清單還沒載入，等下一次
    placeHandled.current = placeParam
    const existing = draft.layout.objects.find((entry) => entry.item === placeParam)
    if (existing) { setSelected(existing.id); setEdit(true) } else add('item', null, false, item)
    navigate(location.pathname, { replace: true, state: location.state })   // 拿掉 ?place，重新整理不會再放一次
  })

  const grid = useRef(null)
  const stick = useRef(null)
  const pinch = useRef(null)
  const justPinched = useRef(false)
  const steer = useCallback((vector) => { stick.current = pinch.current ? null : vector }, [])
  const [zoomHint, setZoomHint] = useState(false)
  const tapGround = useCallback((x, y) => { if (!justPinched.current) tapThrough(x, y) }, [])
  const grabStick = useCallback(() => {}, [])
  const path = `/api/campus/studios/${ownerId ?? 'me'}`
  const loaded = Boolean(state && !state.error && state.path === path)
  const previous = location.state?.campus
  const back = typeof previous === 'string' && (/^\/campus(?:\?|$)/.test(previous) || /^\/courses\/\d+\/world(?:\?|$)/.test(previous))
    ? previous : '/campus'

  useEffect(() => {
    let active = true
    api(path).then((response) => {
      if (!active) return
      if (!response.ok) { setState({ error: errorMessage(response), path }); return }
      const { room, artwork, editable } = response.data
      setState({ room, artwork, editable, path })
      setDraft({ layout: room.layout, visibility: room.visibility, invitees: room.invitees ?? [] })
      setSelected(null)
      setViewed(null)
      setNotice(null)
      setEdit(false)
    })
    return () => { active = false }
  }, [path, reload])

  // 第一次進入全螢幕時提示可以縮放，幾秒後淡出（之後不再顯示）
  useEffect(() => {
    if (!expanded || !loaded) return
    try { if (localStorage.getItem('ff_studio_zoom_hint')) return } catch { return }
    const show = setTimeout(() => setZoomHint(true), 300)
    return () => clearTimeout(show)
  }, [expanded, loaded])
  useEffect(() => {
    if (!zoomHint) return
    // 提示完整顯示過才記住（頁面載入時可能重新掛載，太早記住會讓提示被跳過）
    const hide = setTimeout(() => {
      setZoomHint(false)
      try { localStorage.setItem('ff_studio_zoom_hint', '1') } catch { /* 無法記住時下次再提示 */ }
    }, 4500)
    return () => clearTimeout(hide)
  }, [zoomHint])

  // 全螢幕鏡頭（比照校園地圖）：可縮放，房間比畫面大時跟隨人物（佈置時跟隨選取中的家具）；
  // 拖曳家具時暫停跟隨，避免畫面移動造成家具跟著飄。縮放：觸控雙指、滾輪（滑到面板上時照常捲動）；
  // 縮放程度依手機／電腦分開記住
  useEffect(() => {
    const node = grid.current
    if (!expanded || !loaded || !node) return
    const phone = window.matchMedia('(max-width: 650px)')
    const storeKey = () => `ff_studio_zoom_${phone.matches ? 'phone' : 'desktop'}`
    const saved = () => { try { return localStorage.getItem(storeKey()) } catch { return null } }
    let frame
    let pan = null
    let dragging = false
    let wanted = saved()
    let device = phone.matches
    let zoom = null
    let saveTimer
    const page = node.closest('.studio-page')
    let dragStart = null      // 拖曳家具時暫時隱藏浮在地圖上的面板，放開後再出現
    const range = () => studioZoomRange({ width: node.clientWidth, height: node.clientHeight }, phone.matches)
    function setZoom(next) {
      wanted = clampStudioZoom(next, range())
      clearTimeout(saveTimer)
      saveTimer = setTimeout(() => { try { localStorage.setItem(storeKey(), String(wanted)) } catch { /* 無法儲存時仍可縮放 */ } }, 250)
    }
    function press(event) {
      if (!(event.target instanceof Element && event.target.closest('.studio-object'))) return
      dragging = true
      dragStart = { x: event.clientX, y: event.clientY }
    }
    function drag(event) {
      if (!dragStart || page?.hasAttribute('data-dragging')) return
      if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) > 6) page?.setAttribute('data-dragging', 'true')
    }
    function release() {
      if (page?.hasAttribute('data-dragging')) sfx('place')
      dragging = false; dragStart = null; page?.removeAttribute('data-dragging')
    }
    const spread = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
    function touchStart(event) {
      if (event.touches.length !== 2 || event.target.closest?.('.studio-sidebar')) return
      pinch.current = { distance: spread(event.touches) || 1, zoom: zoom ?? range().initial }
      stick.current = null
    }
    function touchMove(event) {
      if (!pinch.current || event.touches.length < 2) return
      if (event.cancelable) event.preventDefault()
      setZoom(pinch.current.zoom * spread(event.touches) / pinch.current.distance)
    }
    function touchEnd(event) {
      if (!pinch.current || event.touches.length >= 2) return
      pinch.current = null
      justPinched.current = true
      setTimeout(() => { justPinched.current = false }, 400)
    }
    function wheel(event) {
      if (event.target instanceof Element && event.target.closest('.studio-sidebar')) return
      event.preventDefault()
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1)
      setZoom((zoom ?? range().initial) * Math.exp(-delta * (event.ctrlKey ? .01 : .0015)))
    }
    function gesture(event) { event.preventDefault() }
    function follow() {
      frame = requestAnimationFrame(follow)
      if (device !== phone.matches) { device = phone.matches; wanted = saved() }
      const next = clampStudioZoom(wanted, range())
      if (next !== zoom) { zoom = next; node.style.setProperty('--studio-zoom', String(zoom)) }
      const map = node.querySelector('.studio-map')
      if (!map || dragging) return
      const target = map.querySelector('.studio-object[data-selected="true"]') ?? map.querySelector('.studio-player')
      const x = Number.parseFloat(target?.style.left)
      const y = Number.parseFloat(target?.style.top)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      const goal = { x: studioPan(node.clientWidth, map.offsetWidth, x), y: studioPan(node.clientHeight, map.offsetHeight, y) }
      const close = pan && Math.abs(goal.x - pan.x) < .5 && Math.abs(goal.y - pan.y) < .5
      pan = !pan || close ? goal : { x: pan.x + (goal.x - pan.x) * .15, y: pan.y + (goal.y - pan.y) * .15 }
      node.style.setProperty('--studio-pan-x', `${pan.x}px`)
      node.style.setProperty('--studio-pan-y', `${pan.y}px`)
    }
    const options = { passive: false }
    node.addEventListener('pointerdown', press, true)
    window.addEventListener('pointermove', drag)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    node.addEventListener('touchstart', touchStart, options)
    node.addEventListener('touchmove', touchMove, options)
    node.addEventListener('touchend', touchEnd)
    node.addEventListener('touchcancel', touchEnd)
    node.addEventListener('wheel', wheel, options)
    node.addEventListener('gesturestart', gesture, options)
    follow()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(saveTimer)
      node.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointermove', drag)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      node.removeEventListener('touchstart', touchStart, options)
      node.removeEventListener('touchmove', touchMove, options)
      node.removeEventListener('touchend', touchEnd)
      node.removeEventListener('touchcancel', touchEnd)
      node.removeEventListener('wheel', wheel, options)
      node.removeEventListener('gesturestart', gesture, options)
      page?.removeAttribute('data-dragging')
      for (const name of ['--studio-zoom', '--studio-pan-x', '--studio-pan-y']) node.style.removeProperty(name)
    }
  }, [expanded, loaded])

  // 佈置或打開面板時搖桿會收起，順便清掉殘留的推動方向
  useEffect(() => { stick.current = null }, [edit, panelOpen, expanded])
  useEffect(() => { setCollapsed(false) }, [edit, panelOpen, expanded])

  // 全螢幕：按 Esc 離開
  useEffect(() => {
    if (!expanded) return
    function leave(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      setExpanded(false)
      fullscreenButton.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', leave)
    return () => window.removeEventListener('keydown', leave)
  }, [expanded])

  if (!state || state.path !== path) {
    return <main className="studio-page"><Link to={back}>← 回校園</Link><p role="status">正在準備工作室…</p></main>
  }
  if (state.error) {
    return <main className="studio-page"><Link to={back}>← 回校園</Link><p role="alert">{state.error}</p></main>
  }

  const { room, artwork, editable } = state
  const choice = draft.layout.objects.find((item) => item.id === selected)
  const changed = JSON.stringify(draft.layout) !== JSON.stringify(room.layout) ||
    draft.visibility !== room.visibility || JSON.stringify(draft.invitees) !== JSON.stringify(room.invitees ?? [])

  function updateLayout(fields) {
    if (!editable || busy) return
    setDraft((old) => ({ ...old, layout: { ...old.layout, ...fields } }))
    setNotice(null)
  }

  function add(kind, work = null, porch = false, shopItem = null) {
    if (draft.layout.objects.length >= 30) {
      sfx('bonk')
      setNotice({ error: true, text: '工作室最多可放置 30 件物件。' })
      return
    }
    const pos = porch ? { x: 34, y: 90 } : FURNITURE[kind] ?? { x: 50, y: 66 }
    const extra = shopItem ? { item: shopItem.item_id, title: shopItem.title } : {}
    const next = freeFurniturePosition(draft.layout.objects,
      { id: crypto.randomUUID(), kind, work, ...extra, ...furniturePosition(kind, pos, porch) })
    if (!next) { sfx('bonk'); setNotice({ error: true, text: '沒有足夠的擺放空間，請先移動或收起其他家具。' }); return }
    sfx('place')
    updateLayout({ objects: [...draft.layout.objects, next] })
    setSelected(next.id)
    setEdit(true)
    // 手機全螢幕：面板會蓋住地板，新增後自動收起，直接看到並拖曳新家具
    if (expanded && window.matchMedia('(max-width: 650px)').matches) setPanelOpen(false)
  }

  function move(id, point) {
    if (!editable || busy) return
    const item = draft.layout.objects.find((entry) => entry.id === id)
    if (!item) return
    const proposed = { ...item, ...furniturePosition(item.kind, point, point.y >= 87) }
    const issue = placementIssue(draft.layout.objects, proposed)
    if (issue) { sfx('bonk'); setNotice({ error: true, text: issue }); return }
    setNotice(null)
    setDraft((previous) => ({ ...previous, layout: { ...previous.layout, objects: previous.layout.objects.map((item) =>
      item.id === id ? { ...item, ...furniturePosition(item.kind, point, point.y >= 87) } : item) } }))
  }

  async function saveStudio() {
    setBusy(true)
    setNotice(null)
    const response = await api('/api/campus/studios/me', { method: 'PUT', body: { ...draft, revision: room.revision } })
    if (response.ok) {
      const saved = response.data.room
      setState((old) => ({ ...old, room: saved }))
      setDraft({ layout: saved.layout, visibility: saved.visibility, invitees: saved.invitees })
      sfx('save')
      setNotice({ text: '工作室已儲存。' })
    } else {
      setNotice({ error: true, conflict: response.status === 409, text: errorMessage(response) })
    }
    setBusy(false)
  }

  // 刪除作品：作品清單拿掉，房間（已存與編輯中）掛著它的畫框變成空畫框
  function removeWork(id) {
    const empty = (layout) => ({ ...layout, objects: layout.objects.map((item) => item.work === id ? { ...item, work: null } : item) })
    setState((old) => ({ ...old, artwork: old.artwork.filter((entry) => entry.artwork_id !== id), room: { ...old.room, layout: empty(old.room.layout) } }))
    setDraft((old) => ({ ...old, layout: empty(old.layout) }))
    if (viewed?.artwork_id === id) setViewed(null)
  }

  function includeWork(work) {
    setState((old) => ({
      ...old, artwork: old.artwork.some((entry) => entry.artwork_id === work.artwork_id)
        ? old.artwork.map((entry) => entry.artwork_id === work.artwork_id ? work : entry)
        : [...old.artwork, work],
    }))
  }

  return (
    <main className={`studio-page${expanded ? ' is-expanded' : ''}`} data-owner={editable ? 'true' : undefined}
      data-edit={edit ? 'true' : undefined}>
      <header className="studio-header">
        <div><Link to={back}>← 回校園</Link><h1>{editable ? '我的工作室' : `${room.name}的工作室`}</h1></div>
        <div className="studio-tools">
          <button className="ghost studio-fullscreen" type="button" ref={fullscreenButton} aria-pressed={expanded}
            onClick={() => { setExpanded((current) => !current); setPanelOpen(false) }}>
            {expanded ? '離開全螢幕' : '全螢幕'}
          </button>
          {expanded && <button className="ghost studio-panel-toggle" type="button" aria-expanded={panelOpen}
            aria-controls="studio-sidebar" onClick={() => setPanelOpen((current) => !current)}>
            {edit ? '家具與顏色' : editable ? '作品與訪客' : '公開作品'}
          </button>}
          {editable && <button className="ghost studio-edit-toggle" type="button"
            onClick={() => { setEdit(!edit); setSelected(null); setPanelOpen(false); setViewed(null) }}>
            {edit ? '完成佈置' : '開始佈置'}
          </button>}
          {editable && (changed || busy) && <button type="button" className="studio-save" disabled={busy} onClick={saveStudio}>
            {busy ? '儲存中…' : '儲存工作室'}
          </button>}
        </div>
      </header>
      {state.editable && !edit && unplaced.length > 0 && (
        <p className="studio-notice studio-unplaced" role="status">
          你有 {unplaced.length} 件新家具還沒擺放：
          {unplaced.slice(0, 3).map((item) => <button key={item.item_id} type="button" className="linkish"
            onClick={() => add('item', null, false, item)}>擺放「{item.title}」</button>)}
          {unplaced.length > 3 && <span className="muted small">其他在「開始佈置」→「我購買的商品」</span>}
        </p>
      )}
      {notice && <p className="studio-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}
        {notice.conflict && <button type="button" className="linkish" onClick={() => setReload((key) => key + 1)}>載入已儲存版本</button>}
      </p>}
      <div className="studio-grid" ref={grid}>
        <StudioMap layout={draft.layout} works={artwork} outfit={user.character?.animation} editable={editable && edit && !busy}
          selected={edit ? selected : null} onSelect={setSelected} onMove={move} stick={stick} paused={panelOpen && !edit}
          onDetails={(work) => { setViewed(work); setPanelOpen(true) }} />
        {expanded && zoomHint && <p className="studio-zoom-hint" role="status">
          <span className="studio-zoom-hint-touch">雙指縮放房間</span><span className="studio-zoom-hint-mouse">滾輪縮放房間</span>
        </p>}
        {expanded && !edit && !panelOpen && <TouchJoystick onSteer={steer} onStart={grabStick} onTap={tapGround} />}
        <aside className="studio-sidebar" id="studio-sidebar" data-open={!expanded || panelOpen ? 'true' : undefined}
          data-collapsed={expanded && collapsed ? 'true' : undefined}
          aria-label={!editable ? '工作室作品' : edit ? '佈置房間' : '作品與訪客'}>
          {expanded && <div className="studio-sidebar-bar">
            <span>{!editable ? '公開作品' : edit ? '佈置房間' : '作品與訪客'}</span>
            <button className="linkish" type="button" aria-expanded={!collapsed} aria-controls="studio-sidebar-body"
              onClick={() => setCollapsed((current) => !current)}>{collapsed ? '展開' : '收合'}</button>
          </div>}
          <div className="studio-sidebar-body" id="studio-sidebar-body">
          {editable && edit ? (
                <div className="studio-panel">
                  <h2 className="studio-panel-heading">佈置房間</h2>
                  <Appearance draft={draft.layout} onChange={updateLayout} />
                  <Furniture selected={choice} owned={ownedFurniture} placed={placedItems} onAdd={add} onMove={move} onRemove={(id) => {
                    sfx('pop')
                    updateLayout({ objects: draft.layout.objects.filter((item) => item.id !== id) })
                    setSelected(null)
                  }} />
                  <p>拖曳家具，或選取家具後點要放置的位置；選取後也可以用「左、右、上、下」微調。</p>
                </div>
          ) : editable ? (
            <>
              <div className="studio-tabs" role="group" aria-label="作品與訪客">
                {Object.entries(tabs).map(([id, label]) => <button key={id} type="button" className="ghost"
                  aria-pressed={id === activeTab} disabled={busy}
                  onClick={() => setActiveTab(id)}>{label}</button>)}
              </div>
              {activeTab === 'artwork' && <WorkEditor works={artwork} onAdd={includeWork} onUpdate={includeWork} onDelete={removeWork}
                onHang={(id) => add('frame', id)} />}
              {activeTab === 'guests' && (
                <div className="studio-panel">
                  <label>誰可以進入
                    <select value={draft.visibility} disabled={busy}
                      onChange={(event) => setDraft({ ...draft, visibility: event.target.value })}>
                      {Object.entries(VISIBILITY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  {draft.visibility === 'invited' && <Invitations invitees={draft.invitees}
                    onChange={(invitees) => setDraft((old) => ({ ...old, invitees }))} />}
                </div>
              )}
            </>
          ) : (
            <div className="studio-panel">
              <h2>公開作品</h2>
              {artwork.length ? artwork.map((work) => <button key={work.artwork_id} className="ghost" type="button"
                onClick={() => setViewed(work)}>{work.title}</button>) : <p>目前沒有公開作品。</p>}
            </div>
          )}
          {viewed && <div className="studio-panel"><ArtworkCard work={viewed} />
            <button className="ghost" type="button" onClick={() => setViewed(null)}>關閉作品</button></div>}
          </div>
        </aside>
      </div>
      {expanded && edit && choice && !panelOpen && <div className="studio-quickbar" role="group" aria-label="移動選取的家具">
        {Object.entries({ 左: [-2, 0], 右: [2, 0], 上: [0, -2], 下: [0, 2] }).map(([label, [x, y]]) =>
          <button className="ghost" type="button" key={label} aria-label={`向${label}微調`}
            onClick={() => move(choice.id, { x: choice.x + x, y: choice.y + y })}>{label}</button>)}
        <button className="ghost studio-quickbar-remove" type="button" onClick={() => {
          sfx('pop')
          updateLayout({ objects: draft.layout.objects.filter((item) => item.id !== choice.id) })
          setSelected(null)
        }}>移除家具</button>
      </div>}
    </main>
  )
}
