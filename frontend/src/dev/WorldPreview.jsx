import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
import CampusMap from '../world/CampusMap.jsx'
import StudioMap from '../world/StudioMap.jsx'
import { getScene } from '../world/story.js'
import { CAMPUS_CONTOURS } from '../world/campusContours.js'
import campusPicture from '../world/maps/campus-v2.png'
import '../world/world.css'
import '../world/studio.css'
import '../world/studio-adjust.css'
import '../world/map-controls.css'

// Development entry only; Vite's production build still uses index.html exclusively.
function Preview() {
  const [parameters] = useSearchParams()
  const scene = getScene(parameters.get('scene'))
  const [room, setRoom] = useState(false)
  const [contours, setContours] = useState(false)
  const [controls, setControls] = useState(false)
  const [menu, setMenu] = useState('')
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const [layout, setLayout] = useState({ wall: 'cream', floor: 'oak', objects: [
    { id: 'desk', kind: 'desk', x: 37, y: 63 }, { id: 'chair', kind: 'chair', x: 46, y: 72 },
    { id: 'shelf', kind: 'shelf', x: 73, y: 54 }, { id: 'rug', kind: 'rug', x: 53, y: 74 },
  ] })
  const cast = { player: { name: '玩家' }, teacher: { name: '老師' }, librarian: { name: '阿棠' }, junior: { name: '小傅' } }
  return <>
    {contours ? <div style={{ position: 'fixed', inset: 0, overflow: 'auto', background: '#eee' }}>
      <svg viewBox="0 0 1672 941" style={{ display: 'block', width: '100%', minWidth: 1000 }}>
        <image href={campusPicture} width="1672" height="941" />
        {Object.entries(CAMPUS_CONTOURS).map(([id, { contour }]) => <path key={id} d={contour}
          fill="#c8000020" stroke="#c80000" strokeWidth="1.5" fillRule="evenodd" />)}
      </svg>
    </div> : room ? <main className="studio-page is-expanded" data-owner="true" data-edit={editing ? 'true' : undefined}>
      <header className="studio-header"><div><a href="#preview">回校園</a></div><div className="studio-tools">
        <button className="ghost studio-fullscreen" type="button">離開全螢幕</button>
        <button className="ghost studio-panel-toggle" type="button" onClick={() => setControls(!controls)}>作品與訪客</button>
        <button className="ghost studio-edit-toggle" type="button" onClick={() => setEditing(!editing)}>{editing ? '完成佈置' : '開始佈置'}</button>
      </div></header><div className="studio-grid">
      <StudioMap layout={layout} works={[]} editable={editing} selected={selected} onSelect={setSelected}
        onMove={(id, point) => setLayout((current) => ({ ...current, objects: current.objects.map((item) => item.id === id ? { ...item, ...point } : item) }))}
        onDetails={() => {}} />
      {controls && <aside className="studio-sidebar" data-open="true"><button type="button">作品</button><button type="button">訪客</button></aside>}
    </div></main> : <main className="course-world is-expanded"><div className="world-grid"><div className="world-map-stage">
      <CampusMap scene={scene} cast={cast} sceneLink={(id) => '?scene=' + id} visitKey="ff_dev_campus_geometry_v2" expanded
        onTalk={() => setMessage('人物對話：' + cast[scene.host].name)} onPlace={(place) => setMessage('互動：' + place.title)} />
    </div></div>
    {controls && <><div className="world-chrome"><header className="world-heading"><div className="world-heading-actions">
      <button className="ghost world-fullscreen" type="button">離開全螢幕</button>
    </div></header></div><div className="world-side">
      {Object.entries({ places: '校園地點', activity: '學習活動' }).map(([id, title]) => <div key={id} className={`world-${id === 'places' ? 'places' : 'activity'}-menu`}>
        <button className="ghost world-menu-button" type="button" aria-expanded={menu === id}
          onClick={() => setMenu(menu === id ? '' : id)}>{title}</button>
        {menu === id && <nav id={id === 'places' ? 'world-campus-actions' : 'world-activity-nav'}
          className={id === 'places' ? 'world-campus-actions' : 'world-activity-nav'} data-open="true">
          {(id === 'places' ? ['公告欄', '本週展覽', '工作室入口', '交流信箱'] : ['播放課程影片', '在地圖中提問', '向小傅解說']).map((label) =>
            <button className="ghost" type="button" key={label} onClick={() => setMessage(label)}>{label}</button>)}
        </nav>}
      </div>)}
    </div></>}
    </main>}
    <div style={{ position: 'fixed', zIndex: 2000, top: 8, left: 8, padding: 8, background: '#fff9edee', borderRadius: 8, display: 'flex', flexWrap: 'wrap', maxWidth: '60vw', gap: 8 }}>
      <button type="button" onClick={() => { setRoom(!room); setMessage('') }}>{room ? '校園' : '工作室'}</button>
      <button type="button" onClick={() => setContours(!contours)}>輪廓檢查</button>
      <button type="button" onClick={() => setControls(!controls)}>介面檢查</button>
      {room && <button type="button" onClick={() => { setEditing(!editing); setSelected(null) }}>{editing ? '完成佈置' : '拖曳家具'}</button>}
      <span role="status">{message || '僅本機預覽，不儲存線上資料'}</span>
    </div>
  </>
}

if (import.meta.env.DEV) {
  const root = import.meta.hot?.data.root ?? createRoot(document.getElementById('root'))
  if (import.meta.hot) import.meta.hot.data.root = root
  root.render(<MemoryRouter><Preview /></MemoryRouter>)
}
