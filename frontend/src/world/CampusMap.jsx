import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CharacterFigure } from '../character/CharacterPortrait.jsx'
import { IconMap } from '../icons.jsx'
import campusMap from './campus-map.jpg'
import { DIRECTIONS, fitMapCamera, movementKey, nearbyScene, residentPose, spawnAt, walk, walkable } from './movement.js'
import { SCENES } from './story.js'
import { recallCampus, rememberCampus } from './campusMemory.js'

function markerStyle({ x, y }) {
  return { '--map-x': `${x}%`, '--map-y': `${y}%`, '--ground-scale': .72 + .004 * y, zIndex: Math.floor(y) }
}

function arrivalAt(scene, previous, visitKey) {
  const arrival = previous?.campusArrival
  if (arrival && walkable(arrival) && nearbyScene(arrival, [scene])) return arrival
  const saved = recallCampus(visitKey)
  if (!previous?.campusShortcut && saved.positionScene === scene.id && saved.position && walkable(saved.position)) return saved.position
  return spawnAt(scene)
}

const ResidentAvatars = memo(function ResidentAvatars({ cast }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (reduced.matches) return
    const start = performance.now()
    const interval = window.setInterval(() => {
      if (!document.hidden) setElapsed((performance.now() - start) / 1000)
    }, 75)
    return () => window.clearInterval(interval)
  }, [])

  return SCENES.map((place, index) => {
    const pose = residentPose(place, elapsed, elapsed ? index * 1.9 : 0)
    return (
      <span key={place.id} className="world-resident" style={markerStyle(pose)} aria-hidden="true">
        <span className="world-actor-motion">
          <CharacterFigure appearance={cast[place.host].appearance} facing={pose.facing}
            walking={pose.walking} blinkPhase={index + 1.3} animated />
        </span>
      </span>
    )
  })
})

export default function CampusMap({ scene, cast, sceneLink, visitKey, expanded, onTalk, talkButton }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [position, setPosition] = useState(() => arrivalAt(scene, location.state, visitKey))
  const [walking, setWalking] = useState(false)
  const [overview, setOverview] = useState(false)
  const player = useRef(position)
  const held = useRef(new Map())
  const motion = useRef(false)
  const lastSaved = useRef(0)
  const viewport = useRef(null)
  const [size, setSize] = useState(null)
  const interaction = nearbyScene(position, SCENES)
  const camera = size && fitMapCamera(position, size, overview)

  useLayoutEffect(() => {
    const node = viewport.current
    function measure() {
      const { width, height } = node.getBoundingClientRect()
      if (!width || !height) return
      setSize((current) => current?.width === width && current.height === height ? current : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [expanded])

  const move = useCallback((directions, seconds) => {
    const next = walk(player.current, directions, seconds)
    const moving = next.x !== player.current.x || next.y !== player.current.y
    if (next.x !== player.current.x || next.y !== player.current.y || next.facing !== player.current.facing) {
      player.current = next
      setPosition(next)
      if (Date.now() - lastSaved.current > 200) {
        lastSaved.current = Date.now()
        rememberCampus(visitKey, { positionScene: scene.id, position: next })
      }
    }
    if (moving !== motion.current) {
      motion.current = moving
      setWalking(moving)
    }
  }, [visitKey, scene.id])

  const start = useCallback((id, direction) => {
    if (held.current.has(id)) return
    held.current.set(id, direction)
    move([...new Set(held.current.values())], .035)
  }, [move])

  const talk = useCallback((target = nearbyScene(player.current, SCENES)) => {
    if (!target) return
    held.current.clear()
    onTalk()
    if (target.id !== scene.id) navigate(sceneLink(target.id), { state: { campusArrival: player.current } })
  }, [navigate, onTalk, scene.id, sceneLink])

  useEffect(() => {
    let frame
    let previous = performance.now()
    function animate(now) {
      if (held.current.size) move([...new Set(held.current.values())], (now - previous) / 1000)
      else if (motion.current) {
        motion.current = false
        setWalking(false)
      }
      previous = now
      frame = requestAnimationFrame(animate)
    }
    function press(event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
          || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="menu"], [data-campus-activity], video, audio, iframe')) return
      const direction = movementKey(event.key)
      if (direction) {
        event.preventDefault()
        start(event.code || event.key, direction)
      } else if (!event.repeat && event.key.toLowerCase() === 'e') {
        event.preventDefault()
        talk()
      }
    }
    function release(event) { held.current.delete(event.code || event.key) }
    function storePosition() { rememberCampus(visitKey, { positionScene: scene.id, position: player.current }) }
    function stop() { held.current.clear(); storePosition() }
    frame = requestAnimationFrame(animate)
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', stop)
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', stop)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', stop)
      window.removeEventListener('pagehide', stop)
      storePosition()
      document.removeEventListener('visibilitychange', stop)
    }
  }, [move, start, talk, visitKey, scene.id])

  return (
    <section className="world-map-card" aria-label="校園地圖">
      <div className="world-map" ref={viewport} data-camera={overview ? 'overview' : 'follow'}>
        <div className="world-map-plane" style={camera ? {
          '--camera-width': `${camera.width}px`,
          '--camera-zoom': camera.zoom,
          '--camera-left': `${camera.left}px`,
          '--camera-top': `${camera.top}px`,
        } : undefined}>
        <img src={campusMap} alt="" width="1672" height="941" draggable="false" />
        <nav aria-label="校園地點捷徑">
          {SCENES.map((place) => (
            <Link
              key={place.id}
              to={sceneLink(place.id)} state={{ campusShortcut: true }} onClick={onTalk}
              className="world-map-marker" tabIndex={overview ? 0 : -1}
              style={markerStyle(place.marker)}
              aria-current={interaction?.id === place.id ? 'location' : undefined}
            >
              {place.title}
            </Link>
          ))}
        </nav>
        <ResidentAvatars cast={cast} />
        <span className="world-player-marker" data-facing={position.facing} data-walking={walking}
          style={markerStyle(position)} aria-hidden="true">
          <CharacterFigure appearance={cast.player.appearance} facing={position.facing} walking={walking} animated />
          <span className="world-player-label">你</span>
        </span>
        </div>
      </div>
      <div className="world-controls">
        <div className="world-dpad" role="group" aria-label="方向控制">
          {Object.entries(DIRECTIONS).map(([direction, { label, arrow }]) => (
            <button
              key={direction}
              type="button"
              className="world-direction"
              data-direction={direction}
              aria-label={label}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId)
                start(event.pointerId, direction)
              }}
              onLostPointerCapture={(event) => held.current.delete(event.pointerId)}
              onPointerUp={(event) => held.current.delete(event.pointerId)}
              onPointerCancel={(event) => held.current.delete(event.pointerId)}
              onClick={(event) => {
                if (event.detail === 0) move([direction], .05)
              }}
            >{arrow}</button>
          ))}
        </div>
        <div className="world-controls-info">
          <span className="world-location"><IconMap size={17} /> <strong>{interaction?.title ?? '校園步道'}</strong></span>
          <small>方向鍵 / WASD 移動 · 靠近後按 E 對話</small>
        </div>
        <button type="button" className="world-talk" ref={talkButton} disabled={!interaction} onClick={() => talk(interaction)}>
          對話{interaction ? ` · ${cast[interaction.host].name}` : ''}
        </button>
      </div>
      <div className="world-map-footer">
        <button type="button" className="ghost" aria-pressed={overview} onClick={() => setOverview((show) => !show)}>
          {overview ? '跟隨人物' : '地圖總覽'}
        </button>
        <Link to="/character">編輯我的人物</Link>
      </div>
    </section>
  )
}
