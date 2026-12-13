import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import StoryActor from './StoryActor.jsx'
import CampusPresence from './CampusPresence.jsx'
import { PlaceIcon } from './CampusPlaces.jsx'
import { CAMPUS_PLACES } from './campusPlaces.js'
import campusMap from './maps/campus-hd.webp'
import {
  advanceTo, avatarSpanOnMap, clampZoom, DEFAULT_PACE, fitMapCamera, groundScale, movementKey,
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

// 手機虛擬搖桿（只在觸控裝置顯示）：左下角一整塊範圍都能按，搖桿以手指按下處為中心出現；
// 拖動才算搖桿，只點一下就當成點地圖（穿透給底下的按鈕或地面）。沒在用時只留淡淡的提示圈。
const STICK_RADIUS = 52
const STICK_DEAD_ZONE = 10

function TouchJoystick({ onSteer, onStart, onTap }) {
  const zone = useRef(null)
  const touch = useRef(null)
  const [center, setCenter] = useState(null)
  const [knob, setKnob] = useState(null)

  function down(event) {
    if (touch.current) return
    event.preventDefault()
    event.stopPropagation()
    touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false }
    try { zone.current.setPointerCapture(event.pointerId) } catch { /* 無法捕捉時仍可在範圍內操作 */ }
    const rect = zone.current.getBoundingClientRect()
    setCenter({ x: event.clientX - rect.left, y: event.clientY - rect.top })
    setKnob(null)
  }
  function move(event) {
    const current = touch.current
    if (!current || event.pointerId !== current.id) return
    let dx = event.clientX - current.x
    let dy = event.clientY - current.y
    const distance = Math.hypot(dx, dy)
    if (!current.active) {
      if (distance < STICK_DEAD_ZONE) return
      current.active = true
      onStart()
    }
    if (distance > STICK_RADIUS) { dx *= STICK_RADIUS / distance; dy *= STICK_RADIUS / distance }
    setKnob({ x: dx, y: dy })
    onSteer({ x: dx, y: dy })
  }
  function up(event) {
    const current = touch.current
    if (!current || event.pointerId !== current.id) return
    touch.current = null
    setCenter(null)
    setKnob(null)
    if (current.active) onSteer(null)
    else if (event.type === 'pointerup') onTap(event.clientX, event.clientY)
  }

  return (
    <div className="world-joystick-zone" ref={zone} aria-hidden="true"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
      onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
      {center ? (
        <span className="world-joystick" data-active={knob ? 'true' : undefined}
          style={{ left: center.x - STICK_RADIUS, top: center.y - STICK_RADIUS, width: 2 * STICK_RADIUS, height: 2 * STICK_RADIUS }}>
          <span className="world-joystick-knob" style={knob ? { transform: `translate(${knob.x}px, ${knob.y}px)` } : undefined} />
        </span>
      ) : <span className="world-joystick-hint" />}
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
  const [zoom, setZoom] = useState(() => clampZoom(recallCampus(visitKey).zoom))
  const zoomLevel = useRef(zoom)
  const pinch = useRef(null)
  const justPinched = useRef(false)
  const interaction = nearbyScene(position, POINTS)
  const followCamera = size && fitMapCamera(position, size, false, zoom)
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

  const steer = useCallback((vector) => { stick.current = pinch.current ? null : vector }, [])
  const grabStick = useCallback(() => {
    held.current.clear()
    cancelRoute()
    setNotice('')
  }, [cancelRoute])

  // 搖桿範圍內只點一下：交給底下的按鈕／連結，否則當成點地面移動
  function tapThrough(x, y) {
    if (justPinched.current) return
    const under = document.elementsFromPoint(x, y).find((node) => !node.closest('.world-joystick-zone'))
    const control = under?.closest('a, button')
    if (control) { control.click(); return }
    const target = pointOnMap({ x, y }, plane.current.getBoundingClientRect())
    if (target) walkTo(target)
  }

  function chooseDestination(event) {
    if (event.target.closest('a, button, .world-joystick-zone')) return
    if (justPinched.current) return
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

  // 縮放：觸控用雙指、電腦用滾輪（一般模式需按 Ctrl，避免搶走捲動頁面）；縮放程度會記住
  useEffect(() => {
    const node = viewport.current
    let saveTimer
    function apply(next) {
      const value = clampZoom(next)
      if (Math.abs(value - zoomLevel.current) < .001) return
      zoomLevel.current = value
      setZoom(value)
      clearTimeout(saveTimer)
      saveTimer = setTimeout(() => rememberCampus(visitKey, { zoom: value }), 250)
    }
    const spread = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
    function touchStart(event) {
      if (event.touches.length !== 2) return
      pinch.current = { distance: spread(event.touches) || 1, zoom: zoomLevel.current }
      stick.current = null
      held.current.clear()
      cancelRoute()
    }
    function touchMove(event) {
      if (!pinch.current || event.touches.length < 2) return
      if (event.cancelable) event.preventDefault()
      apply(pinch.current.zoom * spread(event.touches) / pinch.current.distance)
    }
    function touchEnd(event) {
      if (!pinch.current || event.touches.length >= 2) return
      pinch.current = null
      justPinched.current = true
      setTimeout(() => { justPinched.current = false }, 400)
    }
    function wheel(event) {
      if (!expanded && !event.ctrlKey) return
      event.preventDefault()
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1)
      apply(zoomLevel.current * Math.exp(-delta * (event.ctrlKey ? .01 : .0015)))
    }
    function gesture(event) { event.preventDefault() }
    const options = { passive: false }
    node.addEventListener('touchstart', touchStart, options)
    node.addEventListener('touchmove', touchMove, options)
    node.addEventListener('touchend', touchEnd)
    node.addEventListener('touchcancel', touchEnd)
    node.addEventListener('wheel', wheel, options)
    node.addEventListener('gesturestart', gesture, options)
    return () => {
      clearTimeout(saveTimer)
      node.removeEventListener('touchstart', touchStart, options)
      node.removeEventListener('touchmove', touchMove, options)
      node.removeEventListener('touchend', touchEnd)
      node.removeEventListener('touchcancel', touchEnd)
      node.removeEventListener('wheel', wheel, options)
      node.removeEventListener('gesturestart', gesture, options)
    }
  }, [cancelRoute, expanded, visitKey])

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
          onClick={() => talk(place)}>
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
        <TouchJoystick onSteer={steer} onStart={grabStick} onTap={tapThrough} />
      </div>
      <div className="world-controls">
        <div className="world-controls-info">
          <small className="world-hint-keys">點擊地面或用 WASD / 方向鍵移動 · 按 E 互動 · {expanded ? '滾輪' : 'Ctrl＋滾輪'}縮放</small>
          <small className="world-hint-touch">在左下角拖動當搖桿，或點擊地面移動 · 雙指縮放 · 靠近人物或地點即可互動</small>
        </div>
        <button type="button" className="world-talk" ref={talkButton} disabled={!interaction} onClick={() => talk(interaction)}>
          {interaction?.icon ? `開啟 · ${interaction.title}` : `對話${interaction ? ` · ${cast[interaction.host].name}` : ''}`}
        </button>
      </div>
      <div className="world-walk-notice" role="status">{notice}</div>
    </section>
  )
}
