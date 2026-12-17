import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import UnityWorld from './UnityWorld.jsx'
import TouchJoystick from './TouchJoystick.jsx'
import { PlaceIcon } from './CampusPlaces.jsx'
import { api } from '../api.js'
import { SCENES } from './story.js'
import { CAMPUS_PLACES } from './campusPlaces.js'
import { recallCampus, rememberCampus } from './campusMemory.js'
import { walkable } from './movement.js'

export default function UnityCampusMap({ scene, cast, sceneLink, visitKey, onTalk, onPlace, talkButton, paused, conversation, playerSpeaking }) {
  const navigate = useNavigate()
  const engine = useRef(null)
  const [initial] = useState(() => recallCampus(visitKey).position ?? scene.spawn)
  const position = useRef(initial)
  const [nearby, setNearby] = useState(null)
  const [notice, setNotice] = useState('')
  const [people, setPeople] = useState([])
  const [markers, setMarkers] = useState([])
  const moving = useRef(false)
  const lastSaved = useRef(0)
  const config = useMemo(() => ({ position: initial, paused: Boolean(paused), editable: false,
    places: CAMPUS_PLACES.map((place) => ({ id: place.id, title: place.title, ...place.npc })),
    conversation: conversation || '', playerSpeaking,
    people: people.map((person) => ({ id: String(person.user_id), x: person.x, y: person.y, facing: person.facing, walking: person.walking })),
  }), [initial, paused, conversation, playerSpeaking, people])

  useEffect(() => {
    let alive = true
    let pending = false
    let timer
    async function heartbeat() {
      if (!alive || document.hidden || pending) return
      pending = true
      const { x, y, facing } = position.current
      const response = await api('/api/campus/presence', { method: 'PUT', body: { x, y, facing, walking: moving.current } })
      pending = false
      if (!alive) return
      setPeople(response.ok ? response.data.people : [])
      timer = setTimeout(heartbeat, 3000)
    }
    function visibility() { clearTimeout(timer); if (document.hidden) setPeople([]); else heartbeat() }
    heartbeat()
    document.addEventListener('visibilitychange', visibility)
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [visitKey])

  function interact(id) {
    if (paused) return
    const place = CAMPUS_PLACES.find((point) => point.id === id)
    if (place) { onPlace(place); return }
    const target = SCENES.find((point) => point.id === id)
    if (!target) return
    onTalk()
    if (target.id !== scene.id) navigate(sceneLink(target.id), { state: { campusArrival: position.current } })
  }

  function receive(event) {
    if (event.kind === 'pose' && Number.isFinite(event.x) && Number.isFinite(event.y)) {
      const next = { x: event.x, y: event.y, facing: event.facing }
      if (Math.hypot(next.x - position.current.x, next.y - position.current.y) > .01) setNotice('')
      position.current = next
      moving.current = event.walking === true
      if (Date.now() - lastSaved.current > 250 && walkable(next)) {
        lastSaved.current = Date.now()
        rememberCampus(visitKey, { position: next, positionScene: scene.id })
      }
      if (Array.isArray(event.markers)) setMarkers(event.markers.filter((marker) => typeof marker.id === 'string' && Number.isFinite(marker.x) && Number.isFinite(marker.y)))
      setNearby([...SCENES, ...CAMPUS_PLACES].find((point) => point.id === event.id) ?? null)
    } else if (event.kind === 'notice') setNotice('這裡走不過去，試著點附近的步道。')
    else if (event.kind === 'interact') interact(event.id)
    else if (event.kind === 'route' && event.id === 'studios') interact('studios')
  }

  return (
    <section className="world-map-card" aria-label="校園地圖">
      <div className="world-map unity-campus-map">
        <UnityWorld ref={engine} map="campus" config={config} onEvent={receive} />
        <div className="unity-map-labels">
          {markers.map((marker) => {
            const place = CAMPUS_PLACES.find((entry) => entry.id === marker.id)
            const person = marker.id.startsWith('peer:') ? people.find((entry) => String(entry.user_id) === marker.id.slice(5)) : null
            const style = { left: marker.x + '%', top: marker.y + '%' }
            if (place) return <button type="button" className="unity-place-sign" key={marker.id} style={style} onClick={() => interact(place.id)}>
              <PlaceIcon name={place.icon} />{place.title}
            </button>
            return person ? <span className="unity-peer-name" key={marker.id} style={style}>{person.name}</span> : null
          })}
        </div>
        {!paused && <TouchJoystick onStart={() => {}} onSteer={(vector) => engine.current?.steer(vector)}
          onTap={(x, y) => engine.current?.tap(x, y)} />}
      </div>
      {notice && <div className="world-walk-notice" role="status">{notice}</div>}
      <div className="world-controls">
        <div className="world-controls-info"><small>點擊地面或用 WASD／方向鍵移動，靠近人物後按 E 互動</small></div>
        <button type="button" className="world-talk" ref={talkButton} disabled={!nearby || paused}
          onClick={() => engine.current?.interact()}>
          {nearby?.icon ? `開啟 · ${nearby.title}` : `對話${nearby ? ` · ${cast[nearby.host].name}` : ''}`}
        </button>
      </div>
    </section>
  )
}
