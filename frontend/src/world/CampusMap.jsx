import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import StoryActor from './StoryActor.jsx'
import CampusPresence from './CampusPresence.jsx'
import { PlaceIcon } from './CampusPlaces.jsx'
import { CAMPUS_PLACES } from './campusPlaces.js'
import campusMap from './maps/campus-hd.webp'
import {
  advanceTo, avatarSpanOnMap, DEFAULT_PACE, fitMapCamera, groundScale, movementKey,
  nearbyScene, pointOnMap, residentPose, routeTo, spawnAt, walk, walkable, walkToward,
} from './movement.js'
import { SCENES } from './story.js'
import { recallCampus, rememberCampus } from './campusMemory.js'

const POINTS = [...SCENES, ...CAMPUS_PLACES]

function markerStyle({ x, y }) {
  return { '--map-x': `${x}%`, '--map-y': `${y}%`, '--ground-scale': groundScale(y), zIndex: Math.floor(y) }
}

function arrivalAt(scene, previous, visitKey) {
  const arrival = previous?.campusArrival
  if (arrival && walkable(arrival) && nearbyScene(arrival, [scene])) return arrival
  const saved = recallCampus(visitKey)
  if (!previous?.campusShortcut && saved.positionScene === scene.id && saved.position && walkable(saved.position)) return saved.position
  return spawnAt(scene)
}

const ResidentAvatars = memo(function ResidentAvatars({ followWidth, actorWidth, nearbyId }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame
    let previous
    let elapsed = 0
    function advance(now) {
      if (previous !== undefined) {
        elapsed += Math.min(now - previous, 50) / 1000
        setElapsed(elapsed)
      }
      previous = now
      frame = requestAnimationFrame(advance)
    }
    function syncMotion() {
      cancelAnimationFrame(frame)
      previous = undefined
      if (reduced.matches) {
        elapsed = 0
        setElapsed(0)
      } else if (!document.hidden) {
        frame = requestAnimationFrame(advance)
      }
    }
    syncMotion()
    reduced.addEventListener('change', syncMotion)
    document.addEventListener('visibilitychange', syncMotion)
    return () => {
      cancelAnimationFrame(frame)
      reduced.removeEventListener('change', syncMotion)
      document.removeEventListener('visibilitychange', syncMotion)
    }
  }, [])

  return SCENES.map((place) => {
    const avatarSpan = avatarSpanOnMap(followWidth, actorWidth, place.npc.y)
    const pose = residentPose(place, elapsed, 0, avatarSpan)
    return (
      <span key={place.id} className="world-resident" style={markerStyle(pose)} aria-hidden="true">
        <span className="world-actor-motion">
          <StoryActor motion={place.host} facing={pose.facing} walking={pose.walking} action={pose.action} preloadWalks />
        </span>
        {nearbyId === place.id && <span className="world-talk-hint"><kbd>E</kbd> 對話</span>}
      </span>
    )
  })
})

// 手機虛擬搖桿（只在觸控裝置顯示）：拖動時回報方向，放開回報 null
function TouchJoystick({ onSteer, onStart }) {
  const base = useRef(null)
  const pointer = useRef(null)
  const [knob, setKnob] = useState(null)

  function steer(event) {
    const rect = base.current.getBoundingClientRect()
    const radius = rect.width / 2
    let dx = event.clientX - (rect.left + radius)
    let dy = event.clientY - (rect.top + radius)
    const distance = Math.hypot(dx, dy)
    if (distance > radius) { dx *= radius / distance; dy *= radius / distance }
    setKnob({ x: dx, y: dy })
    onSteer(distance > radius * .2 ? { x: dx, y: dy } : null)
  }
  function grab(event) {
    event.preventDefault()
    event.stopPropagation()
    pointer.current = event.pointerId
    try { base.current.setPointerCapture(event.pointerId) } catch { /* 無法捕捉時仍可在搖桿範圍內操作 */ }
    onStart()
    steer(event)
  }
  function drag(event) { if (event.pointerId === pointer.current) steer(event) }
  function release(event) {
    if (event.pointerId !== pointer.current) return
    pointer.current = null
    onSteer(null)
    setKnob(null)
  }

  return (
    <div className="world-joystick" ref={base} aria-hidden="true" data-active={knob ? 'true' : undefined}
      onPointerDown={grab} onPointerMove={drag} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
      <span className="world-joystick-knob" style={knob ? { transform: `translate(${knob.x}px, ${knob.y}px)` } : undefined} />
    </div>
  )
}

export default function CampusMap({ scene, cast, sceneLink, visitKey, expanded, onTalk, onPlace, talkButton }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [position, setPosition] = useState(() => arrivalAt(scene, location.state, visitKey))
  const [walking, setWalking] = useState(false)
  const overview = false            // 地圖一律跟隨人物（總覽切換已移除）
  const pace = DEFAULT_PACE         // 移動速度固定（速度選單已移除）
  const [destination, setDestination] = useState(null)
  const [notice, setNotice] = useState('')
  const player = useRef(position)
  const held = useRef(new Map())
  const stick = useRef(null)
  const route = useRef([])
  const placeOnArrival = useRef(null)
  const motion = useRef(false)
  const lastSaved = useRef(0)
  const viewport = useRef(null)
  const plane = useRef(null)
  const playerMarker = useRef(null)
  const [size, setSize] = useState(null)
  const interaction = nearbyScene(position, POINTS)
  const followCamera = size && fitMapCamera(position, size)
  const camera = overview && size ? fitMapCamera(position, size, true) : followCamera
  const followWidth = followCamera?.width
  const actorWidth = size?.actorWidth

  useLayoutEffect(() => {
    const node = viewport.current
    const figure = playerMarker.current.firstElementChild
    function measure() {
      const { width, height } = node.getBoundingClientRect()
      const actorWidth = Number.parseFloat(window.getComputedStyle(figure).width)
      if (!width || !height || !actorWidth) return
      setSize((current) => current?.width === width && current.height === height && current.actorWidth === actorWidth
        ? current : { width, height, actorWidth })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    observer.observe(figure)
    return () => observer.disconnect()
  }, [expanded])

  const cancelRoute = useCallback(() => {
    placeOnArrival.current = null
    if (!route.current.length) return
    route.current = []
    setDestination(null)
  }, [])

  const updatePosition = useCallback((next) => {
    const moving = next.x !== player.current.x || next.y !== player.current.y
    if (moving || next.facing !== player.current.facing) {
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
    cancelRoute()
    setNotice('')
    held.current.set(id, direction)
    updatePosition(walk(player.current, [...new Set(held.current.values())], .035, pace))
  }, [cancelRoute, pace, updatePosition])

  const talk = useCallback((target = nearbyScene(player.current, POINTS)) => {
    if (!target) return
    held.current.clear()
    cancelRoute()
    setNotice('')
    if (target.icon) {
      onPlace(target)
      return
    }
    onTalk()
    if (target.id !== scene.id) navigate(sceneLink(target.id), { state: { campusArrival: player.current } })
  }, [cancelRoute, navigate, onPlace, onTalk, scene.id, sceneLink])

  const steer = useCallback((vector) => { stick.current = vector }, [])
  const grabStick = useCallback(() => {
    held.current.clear()
    cancelRoute()
    setNotice('')
  }, [cancelRoute])

  function chooseDestination(event) {
    if (event.target.closest('a, button, .world-joystick')) return
    const target = pointOnMap({ x: event.clientX, y: event.clientY }, plane.current.getBoundingClientRect())
    if (target) walkTo(target)
  }

  function walkTo(target, place = null) {
    held.current.clear()
    stick.current = null
    const path = routeTo(player.current, target)
    if (!path.length) {
      cancelRoute()
      setNotice('這裡走不過去，請點步道或廣場。')
      return
    }
    route.current = path
    placeOnArrival.current = place
    setDestination(target)
    setNotice('')
  }

  useEffect(() => {
    let frame
    let previous = performance.now()
    function animate(now) {
      const seconds = (now - previous) / 1000
      const target = route.current[0]
      if (stick.current) {
        updatePosition(walkToward(player.current, stick.current, seconds, pace))
      } else if (held.current.size) {
        updatePosition(walk(player.current, [...new Set(held.current.values())], seconds, pace))
      } else if (target) {
        const next = advanceTo(player.current, target, seconds, pace)
        updatePosition(next)
        if (next.x === target.x && next.y === target.y) {
          route.current.shift()
          if (!route.current.length) {
            setDestination(null)
            storePosition()
            const place = placeOnArrival.current
            placeOnArrival.current = null
            if (place) talk(place)
          }
        }
      } else if (motion.current) {
        motion.current = false
        setWalking(false)
      }
      previous = now
      frame = requestAnimationFrame(animate)
    }
    function press(event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable], [role="menu"], video, audio, iframe')) return
      if (target?.closest('[data-campus-activity]')) return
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
    function stop() {
      held.current.clear()
      stick.current = null
      cancelRoute()
      storePosition()
    }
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
  }, [cancelRoute, pace, start, talk, updatePosition, visitKey, scene.id])

  return (
    <section className="world-map-card" aria-label="校園地圖">
      <div className="world-map" ref={viewport} data-camera={overview ? 'overview' : 'follow'} onClick={chooseDestination}>
        <div className="world-map-plane" ref={plane} style={camera ? {
          '--camera-width': `${camera.width}px`,
          '--camera-zoom': camera.zoom,
          '--camera-left': `${camera.left}px`,
          '--camera-top': `${camera.top}px`,
        } : undefined}>
        <img src={campusMap} alt="" width="3344" height="1882" draggable="false" />
        {CAMPUS_PLACES.map((place) => <button key={place.id} className="campus-map-sign" type="button"
          data-icon={place.icon} style={markerStyle(place.npc)}
          onClick={() => nearbyScene(player.current, [place]) ? talk(place) : walkTo(place.npc, place)}>
          <PlaceIcon name={place.icon} />{place.title}
        </button>)}
        <CampusPresence player={player} moving={motion} />
        {destination && <span className="world-destination" style={markerStyle(destination)} aria-hidden="true" />}
        <ResidentAvatars followWidth={followWidth} actorWidth={actorWidth} nearbyId={interaction?.id} />
        <span className="world-player-marker" ref={playerMarker} data-facing={position.facing} data-walking={walking} data-pace={pace}
          style={markerStyle(position)} aria-hidden="true">
          <StoryActor motion="player" facing={position.facing} walking={walking} outfit={cast.player.outfit} preloadWalks />
          <span className="world-player-label">你</span>
        </span>
        </div>
        <TouchJoystick onSteer={steer} onStart={grabStick} />
      </div>
      <div className="world-controls">
        <div className="world-controls-info">
          <small className="world-hint-keys">點擊地面或用 WASD / 方向鍵移動 · 按 E 互動</small>
          <small className="world-hint-touch">用左下角搖桿或點擊地面移動 · 靠近人物或地點即可互動</small>
        </div>
        <button type="button" className="world-talk" ref={talkButton} disabled={!interaction} onClick={() => talk(interaction)}>
          {interaction?.icon ? `開啟 · ${interaction.title}` : `對話${interaction ? ` · ${cast[interaction.host].name}` : ''}`}
        </button>
      </div>
      <div className="world-walk-notice" role="status">{notice}</div>
    </section>
  )
}
