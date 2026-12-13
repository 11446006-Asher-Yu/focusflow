import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { api, errorMessage, upload } from '../api.js'
import { useAuth } from '../auth.jsx'
import StudioMap from './StudioMap.jsx'
import TouchJoystick from './TouchJoystick.jsx'
import { tapThrough } from './joystickTap.js'
import { ArtworkCard } from './StudioArtwork.jsx'
import { artworkFile } from './artworkFile.js'
import { FLOORS, FURNITURE, VISIBILITY, WALLS, furniturePosition } from './studioLayout.js'
import './studio.css'
import './studio-adjust.css'

const tabs = { arrange: '佈置', artwork: '作品', guests: '訪客' }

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

function Furniture({ selected, onAdd, onMove, onRemove }) {
  return (
    <>
      <p className="studio-palette-title" id="studio-palette-title">新增家具</p>
      <div className="studio-palette" aria-labelledby="studio-palette-title">
        {Object.entries(FURNITURE).map(([kind, item]) => <button className="ghost" type="button" key={kind}
          onClick={() => onAdd(kind)}>{item.label}</button>)}
        <button className="ghost" type="button" onClick={() => onAdd('plant', null, true)}>門口盆栽</button>
      </div>
      {selected && <div className="studio-tools" aria-label="移動選取的家具">
        {Object.entries({ 左: [-2, 0], 右: [2, 0], 上: [0, -2], 下: [0, 2] }).map(([label, [x, y]]) =>
          <button className="ghost" type="button" key={label} aria-label={`向${label}微調`}
            onClick={() => onMove(selected.id, { x: selected.x + x, y: selected.y + y })}>{label}</button>)}
        <button className="linkish" type="button" onClick={() => onRemove(selected.id)}>移除家具</button>
      </div>}
    </>
  )
}

function WorkEditor({ works, onAdd, onUpdate, onHang }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [adding, setAdding] = useState(true)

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

  return (
    <div className="studio-work-tools">
      {adding ? (
        <form className="studio-work-form" onSubmit={publish}>
          <label>作品名稱<input name="title" maxLength={80} required /></label>
          <label>作品說明<textarea name="caption" rows={2} maxLength={800} /></label>
          <label>圖片（選填）<input name="file" type="file" accept="image/jpeg,image/png,image/webp" /></label>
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
          </div>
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
  const [activeTab, setActiveTab] = useState('arrange')
  const [selected, setSelected] = useState(null)
  const [viewed, setViewed] = useState(null)
  const [edit, setEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [reload, setReload] = useState(0)
  const [expanded, setExpanded] = useState(true)
  const [panelOpen, setPanelOpen] = useState(false)
  const fullscreenButton = useRef(null)
  const grid = useRef(null)
  const stick = useRef(null)
  const steer = useCallback((vector) => { stick.current = vector }, [])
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

  // 手機全螢幕：房間放大到填滿螢幕高度，畫面像校園地圖一樣左右跟隨
  // （佈置時跟隨選取中的家具，否則跟隨人物；拖曳家具時暫停，避免畫面移動造成家具跟著飄）
  useEffect(() => {
    const node = grid.current
    if (!expanded || !loaded || !node) return
    const phone = window.matchMedia('(max-width: 650px)')
    let frame
    let pan = null
    let dragging = false
    function press(event) { if (event.target instanceof Element && event.target.closest('.studio-object')) dragging = true }
    function release() { dragging = false }
    function follow() {
      frame = requestAnimationFrame(follow)
      if (!phone.matches) {
        if (pan !== null) { node.style.removeProperty('--studio-pan'); pan = null }
        return
      }
      const map = node.querySelector('.studio-map')
      if (!map || dragging) return
      const target = map.querySelector('.studio-object[data-selected="true"]') ?? map.querySelector('.studio-player')
      const x = Number.parseFloat(target?.style.left)
      if (!Number.isFinite(x)) return
      const view = node.clientWidth
      const width = map.offsetWidth
      const goal = Math.min(0, Math.max(view - width, view / 2 - width * x / 100))
      pan = pan === null || Math.abs(goal - pan) < .5 ? goal : pan + (goal - pan) * .15
      node.style.setProperty('--studio-pan', `${pan}px`)
    }
    node.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    follow()
    return () => {
      cancelAnimationFrame(frame)
      node.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      node.style.removeProperty('--studio-pan')
    }
  }, [expanded, loaded])

  // 佈置或打開面板時搖桿會收起，順便清掉殘留的推動方向
  useEffect(() => { stick.current = null }, [edit, panelOpen, expanded])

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

  function add(kind, work = null, porch = false) {
    if (draft.layout.objects.length >= 30) {
      setNotice({ error: true, text: '工作室最多可放置 30 件物件。' })
      return
    }
    const pos = porch ? { x: 34, y: 90 } : FURNITURE[kind]
    const next = { id: crypto.randomUUID(), kind, work, ...furniturePosition(kind, pos, porch) }
    updateLayout({ objects: [...draft.layout.objects, next] })
    setSelected(next.id)
    setEdit(true)
    setActiveTab('arrange')
    // 手機全螢幕：面板會蓋住地板，新增後自動收起，直接看到並拖曳新家具
    if (expanded && window.matchMedia('(max-width: 650px)').matches) setPanelOpen(false)
  }

  function move(id, point) {
    if (!editable || busy) return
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
      setNotice({ text: '工作室已儲存。' })
    } else {
      setNotice({ error: true, conflict: response.status === 409, text: errorMessage(response) })
    }
    setBusy(false)
  }

  function includeWork(work) {
    setState((old) => ({
      ...old, artwork: old.artwork.some((entry) => entry.artwork_id === work.artwork_id)
        ? old.artwork.map((entry) => entry.artwork_id === work.artwork_id ? work : entry)
        : [...old.artwork, work],
    }))
  }

  return (
    <main className={`studio-page${expanded ? ' is-expanded' : ''}`} data-owner={editable ? 'true' : undefined}>
      <header className="studio-header">
        <div><Link to={back}>← 回校園</Link><h1>{editable ? '我的工作室' : `${room.name}的工作室`}</h1></div>
        <div className="studio-tools">
          <button className="ghost studio-fullscreen" type="button" ref={fullscreenButton} aria-pressed={expanded}
            onClick={() => { setExpanded((current) => !current); setPanelOpen(false) }}>
            {expanded ? '離開全螢幕' : '全螢幕'}
          </button>
          {expanded && <button className="ghost studio-panel-toggle" type="button" aria-expanded={panelOpen}
            aria-controls="studio-sidebar" onClick={() => setPanelOpen((current) => !current)}>
            {editable ? '工作室設定' : '公開作品'}
          </button>}
          {editable && <>
            <button className="ghost" type="button" onClick={() => { setEdit(!edit); setSelected(null) }}>
              {edit ? '完成佈置' : '開始佈置'}
            </button>
            <button type="button" disabled={busy || !changed} onClick={saveStudio}>{busy ? '儲存中…' : '儲存工作室'}</button>
          </>}
        </div>
      </header>
      {notice && <p className="studio-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}
        {notice.conflict && <button type="button" className="linkish" onClick={() => setReload((key) => key + 1)}>載入已儲存版本</button>}
      </p>}
      <div className="studio-grid" ref={grid}>
        <StudioMap layout={draft.layout} works={artwork} outfit={user.character?.animation} editable={editable && edit && !busy}
          selected={edit ? selected : null} onSelect={setSelected} onMove={move} stick={stick}
          onDetails={(work) => { setViewed(work); setPanelOpen(true) }} />
        {expanded && !edit && !panelOpen && <TouchJoystick onSteer={steer} onStart={grabStick} onTap={tapThrough} />}
        <aside className="studio-sidebar" id="studio-sidebar" data-open={!expanded || panelOpen ? 'true' : undefined}
          aria-label={editable ? '工作室設定' : '工作室作品'}>
          {editable ? (
            <>
              <div className="studio-tabs" role="group" aria-label="工作室功能">
                {Object.entries(tabs).map(([id, label]) => <button key={id} type="button" className="ghost"
                  aria-pressed={id === activeTab} disabled={busy}
                  onClick={() => { setActiveTab(id); if (id !== 'arrange') setEdit(false) }}>{label}</button>)}
              </div>
              {activeTab === 'arrange' && (
                <div className="studio-panel">
                  <Appearance draft={draft.layout} onChange={updateLayout} />
                  <Furniture selected={choice} onAdd={add} onMove={move} onRemove={(id) => {
                    updateLayout({ objects: draft.layout.objects.filter((item) => item.id !== id) })
                    setSelected(null)
                  }} />
                  {edit && <p>拖曳家具，或選取家具後點要放置的位置；選取後也可以用「左、右、上、下」微調。</p>}
                </div>
              )}
              {activeTab === 'artwork' && <WorkEditor works={artwork} onAdd={includeWork} onUpdate={includeWork}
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
        </aside>
      </div>
      {expanded && edit && choice && !panelOpen && <div className="studio-quickbar" role="group" aria-label="移動選取的家具">
        {Object.entries({ 左: [-2, 0], 右: [2, 0], 上: [0, -2], 下: [0, 2] }).map(([label, [x, y]]) =>
          <button className="ghost" type="button" key={label} aria-label={`向${label}微調`}
            onClick={() => move(choice.id, { x: choice.x + x, y: choice.y + y })}>{label}</button>)}
        <button className="ghost studio-quickbar-remove" type="button" onClick={() => {
          updateLayout({ objects: draft.layout.objects.filter((item) => item.id !== choice.id) })
          setSelected(null)
        }}>移除家具</button>
      </div>}
    </main>
  )
}
