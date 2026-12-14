import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
import CampusMap from '../world/CampusMap.jsx'
import StudioMap from '../world/StudioMap.jsx'
import { getScene } from '../world/story.js'
import '../world/world.css'
import '../world/studio.css'
import '../world/studio-adjust.css'

// Development entry only; Vite's production build still uses index.html exclusively.
function Preview() {
  const [parameters] = useSearchParams()
  const scene = getScene(parameters.get('scene'))
  const [room, setRoom] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const [layout, setLayout] = useState({ wall: 'cream', floor: 'oak', objects: [
    { id: 'desk', kind: 'desk', x: 37, y: 63 }, { id: 'chair', kind: 'chair', x: 46, y: 72 },
    { id: 'shelf', kind: 'shelf', x: 73, y: 54 }, { id: 'rug', kind: 'rug', x: 53, y: 74 },
  ] })
  const cast = { player: { name: '玩家' }, teacher: { name: '老師' }, librarian: { name: '阿棠' }, junior: { name: '小傅' } }
  return <>
    {room ? <main className="studio-page is-expanded"><div className="studio-grid">
      <StudioMap layout={layout} works={[]} editable={editing} selected={selected} onSelect={setSelected}
        onMove={(id, point) => setLayout((current) => ({ ...current, objects: current.objects.map((item) => item.id === id ? { ...item, ...point } : item) }))}
        onDetails={() => {}} />
    </div></main> : <main className="course-world is-expanded"><div className="world-grid"><div className="world-map-stage">
      <CampusMap scene={scene} cast={cast} sceneLink={(id) => '?scene=' + id} visitKey="ff_dev_campus_geometry_v2" expanded
        onTalk={() => setMessage('人物對話：' + cast[scene.host].name)} onPlace={(place) => setMessage('互動：' + place.title)} />
    </div></div></main>}
    <div style={{ position: 'fixed', zIndex: 2000, top: 8, left: 8, padding: 8, background: '#fff9edee', borderRadius: 8, display: 'flex', gap: 8 }}>
      <button type="button" onClick={() => { setRoom(!room); setMessage('') }}>{room ? '校園' : '工作室'}</button>
      {room && <button type="button" onClick={() => { setEditing(!editing); setSelected(null) }}>{editing ? '完成佈置' : '拖曳家具'}</button>}
      <span role="status">{message || '僅本機預覽，不儲存線上資料'}</span>
    </div>
  </>
}

if (import.meta.env.DEV) createRoot(document.getElementById('root')).render(<MemoryRouter><Preview /></MemoryRouter>)
