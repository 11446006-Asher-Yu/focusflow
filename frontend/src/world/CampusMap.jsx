import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import StoryActor from './StoryActor.jsx'
import { storySheet } from './storyFrames.js'
import CampusPresence from './CampusPresence.jsx'
import TouchJoystick from './TouchJoystick.jsx'
import { PlaceIcon } from './CampusPlaces.jsx'
import { CAMPUS_PLACES } from './campusPlaces.js'
import campusMap from './maps/campus-v2.png'
import MapForeground from './MapForeground.jsx'
import { CAMPUS_ASPECT, CAMPUS_FOREGROUND, groundDepth } from './campusGeometry.js'
import { academyDistance } from './academyGait.js'
import {
  advanceTo, avatarSpanOnMap, clampZoom, DEFAULT_PACE, fitMapCamera, groundScale, keepPersonalSpace, movementKey,
  nearbyScene, pointOnMap, residentMayStep, residentPose, routeTo, spawnAt, walk, walkable, walkToward,
} from './movement.js'
import { SCENES } from './story.js'
import { recallCampus, rememberCampus } from './campusMemory.js'
import { sfx } from '../audio/index.js'

const PLACE_SOUND = { notice: 'paper', gallery: 'reveal', mail: 'mailbox', door: 'door' }

// NPC 目前站的位置（ResidentAvatars 每一格更新）：玩家的碰撞、對話距離都用這個，不再用固定的家
const residentsNow = new Map()
const residentSpots = () => SCENES.map((place) => residentsNow.get(place.id) ?? place.npc)
const livePoints = () => [...SCENES.map((place) => ({ ...place, npc: residentsNow.get(place.id) ?? place.npc })), ...CAMPUS_PLACES]
const spaced = (current, next, options) => keepPersonalSpace(current, next, residentSpots(), undefined, options)

function markerStyle({ x, y }) {
  return { '--map-x': `${x}%`, '--map-y': `${y}%`, '--ground-scale': groundScale(y), zIndex: Math.floor(groundDepth({ x, y }) * 10) }
}

// 地點招牌被畫面左右邊緣切到一部分時往內推，文字不會只露出一半（整塊都在畫面外就不推）
function signShift(x, width, camera, view) {
  if (!camera || !view || !width) return 0
  const center = camera.left + camera.zoom * camera.width * x / 100
  const half = width * camera.zoom / 2
  if (center + half <= 0 || center - half >= view.width) return 0
  const margin = 6
  const inside = Math.min(Math.max(center, margin + half), view.width - margin - half)
  return (inside - center) / camera.zoom
}

function arrivalAt(scene, previous, visitKey) {
  const arrival = previous?.campusArrival
  if (arrival && walkable(arrival) && nearbyScene(arrival, [scene])) return arrival
  const saved = recallCampus(visitKey)
  if (!previous?.campusShortcut && saved.positionMap === 'campus-v2' && saved.positionScene === scene.id && saved.position && walkable(saved.position)) return saved.position
  return spawnAt(scene)
}

const ResidentAvatars = memo(function ResidentAvatars({ followWidth, actorWidth, nearbyId, player, storyMarks }) {
  const [, setFrame] = useState(0)
  const clocks = useRef({})              // 每位 NPC 自己的時間：被玩家擋住時暫停，等玩家讓開再走
  const waiting = useRef({})
  const spans = useRef({})
  spans.current = Object.fromEntries(SCENES.map((place) => [place.id, avatarSpanOnMap(followWidth, actorWidth, place.npc.y)]))

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame
    let previous
    function advance(now) {
      if (previous !== undefined) {
        const step = Math.min(now - previous, 50) / 1000
        for (const place of SCENES) {
          const time = clocks.current[place.id] ?? 0
          const here = residentPose(place, time, 0, spans.current[place.id])
          const next = residentPose(place, time + step, 0, spans.current[place.id])
          const free = residentMayStep(here, next, player.current)
          if (free) clocks.current[place.id] = time + step
          waiting.current[place.id] = !free
        }
        setFrame((frame) => frame + 1)
      }
      previous = now
      frame = requestAnimationFrame(advance)
    }
    function syncMotion() {
      cancelAnimationFrame(frame)
      previous = undefined
      if (reduced.matches) {
        clocks.current = {}
        setFrame((frame) => frame + 1)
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
  }, [player])

  useEffect(() => () => residentsNow.clear(), [])

  return SCENES.map((place) => {
    let pose = residentPose(place, clocks.current[place.id] ?? 0, 0, spans.current[place.id])
    if (waiting.current[place.id]) {      // 停下來等：轉頭看玩家
      const dx = player.current.x - pose.x, dy = player.current.y - pose.y
      pose = { ...pose, walking: false, action: undefined,
        facing: Math.abs(dx) > Math.abs(dy) * .6 ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up') }
    }
    residentsNow.set(place.id, { x: pose.x, y: pose.y })
    return (
      <span key={place.id} className="world-resident" style={markerStyle(pose)} aria-hidden="true">
        <span className="world-actor-motion">
          <StoryActor motion={place.host} facing={pose.facing} walking={pose.walking} action={pose.action} preloadWalks />
        </span>
        {storyMarks?.has(place.id) && nearbyId !== place.id && <span className="world-story-mark" title="有獨家劇情">✦</span>}
        {nearbyId === place.id && <span className="world-talk-hint">{storyMarks?.has(place.id) && '✦ '}<kbd>E</kbd> 對話</span>}
      </span>
    )
  })
})

export default function CampusMap({ scene, cast, sceneLink, visitKey, expanded, onTalk, onPlace, talkButton, paused = false, storyMarks }) {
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
  const stride = useRef(0)
  const lastSaved = useRef(0)
  const viewport = useRef(null)
  const plane = useRef(null)
  const playerMarker = useRef(null)
  const [size, setSize] = useState(null)
  const [zoom, setZoom] = useState(() => clampZoom(recallCampus(visitKey).zoom))
  const zoomLevel = useRef(zoom)
  const pinch = useRef(null)
  const justPinched = useRef(false)
  const interaction = nearbyScene(position, livePoints())
  const nearbyId = interaction?.id ?? null
  useEffect(() => {                                                  // 走路時的輕腳步聲
    if (!walking) return undefined
    sfx('step')
    const timer = window.setInterval(() => sfx('step'), 330)
    return () => window.clearInterval(timer)
  }, [walking])
  const followCamera = size && fitMapCamera(position, size, false, zoom)
  const camera = overview && size ? fitMapCamera(position, size, true) : followCamera
  const followWidth = followCamera?.width
  const actorWidth = size?.actorWidth
  const academy = cast.player.outfit?.style === 'academy'
  const outfit = cast.player.outfit
  const signs = useRef({})
  const [signWidths, setSignWidths] = useState({})
  useLayoutEffect(() => {      // 招牌維持螢幕尺寸；縮放後重新量測，避免放大按鈕被邊緣切掉。
    function measure() {
      const widths = Object.fromEntries(Object.entries(signs.current).map(([id, node]) => [id, node?.offsetWidth ?? 0]))
      setSignWidths((current) => Object.keys(widths).every((id) => current[id] === widths[id]) ? current : widths)
    }
    const observer = new ResizeObserver(measure)
    Object.values(signs.current).filter(Boolean).forEach((node) => observer.observe(node))
    measure()
    return () => observer.disconnect()
  }, [expanded])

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
    if (moving && academy) {
      if (!storySheet('player', `walk-${next.facing}`, outfit, true).ready
        && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        if (motion.current) {
          motion.current = false
          setWalking(false)
        }
        return false
      }
      const span = avatarSpanOnMap(followWidth, actorWidth, next.y)
      stride.current += academyDistance(player.current, next, span, 1 / CAMPUS_ASPECT)
    }
    if (moving || next.facing !== player.current.facing) {
      player.current = next
      setPosition(next)
      if (Date.now() - lastSaved.current > 200) {
        lastSaved.current = Date.now()
        rememberCampus(visitKey, { positionMap: 'campus-v2', positionScene: scene.id, position: next })
      }
    }
    if (moving !== motion.current) {
      motion.current = moving
      setWalking(moving)
    }
    return true
  }, [visitKey, scene.id, academy, outfit, followWidth, actorWidth])

  const start = useCallback((id, direction) => {
    if (held.current.has(id)) return
    cancelRoute()
    setNotice('')
    held.current.set(id, direction)
    updatePosition(spaced(player.current, walk(player.current, [...new Set(held.current.values())], .035, pace)))
  }, [cancelRoute, pace, updatePosition])

  const talk = useCallback((target = nearbyScene(player.current, livePoints())) => {
    if (!target) return
    held.current.clear()
    cancelRoute()
    setNotice('')
    if (target.icon) {
      sfx(PLACE_SOUND[target.icon] ?? 'open')
      onPlace(target)
      return
    }
    onTalk(target.id)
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
    if (paused) return
    held.current.clear()
    stick.current = null
    const path = routeTo(player.current, target)
    if (!path.length) {
      cancelRoute()
      sfx('bonk')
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
    if (paused) {
      held.current.clear()
      stick.current = null
      cancelRoute()
      motion.current = false
      setWalking(false)
      return
    }
    function animate(now) {
      const seconds = (now - previous) / 1000
      const target = route.current[0]
      if (stick.current) {
        updatePosition(spaced(player.current, walkToward(player.current, stick.current, seconds, pace)))
      } else if (held.current.size) {
        updatePosition(spaced(player.current, walk(player.current, [...new Set(held.current.values())], seconds, pace)))
      } else if (target) {
        const step = advanceTo(player.current, target, seconds, pace)
        // 路上有人就從旁邊繞過去；目的地本身就在某人旁邊時，走到他身邊就停下，當作抵達
        const meeting = residentSpots().some((person) => Math.hypot(person.x - target.x, (person.y - target.y) / (1672 / 941)) < 2.6)
        const next = spaced(player.current, step, { detour: !meeting })
        const tried = step.x !== player.current.x || step.y !== player.current.y
        const stuck = tried && next.x === player.current.x && next.y === player.current.y
        const blocked = meeting ? next !== step : stuck
        if (blocked) route.current = [target]
        const updated = updatePosition(next)
        if (updated && (blocked || (next.x === target.x && next.y === target.y))) {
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
    function storePosition() { rememberCampus(visitKey, { positionMap: 'campus-v2', positionScene: scene.id, position: player.current }) }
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
  }, [cancelRoute, pace, start, talk, updatePosition, visitKey, scene.id, paused])

  return (
    <section className="world-map-card" aria-label="校園地圖">
      <div className="world-map" ref={viewport} data-camera={overview ? 'overview' : 'follow'} onClick={chooseDestination}>
        <div className="world-map-plane" ref={plane} style={camera ? {
          '--camera-width': `${camera.width}px`,
          '--camera-zoom': camera.zoom,
          '--camera-left': `${camera.left}px`,
          '--camera-top': `${camera.top}px`,
        } : undefined}>
        <img src={campusMap} alt="" width="1672" height="941" draggable="false" />
        {CAMPUS_PLACES.map((place) => <button key={place.id} className="campus-map-sign" type="button"
          data-icon={place.icon} ref={(node) => { signs.current[place.id] = node }}
          style={{ ...markerStyle(place.npc), '--sign-shift': `${signShift(place.npc.x, signWidths[place.id], camera, size)}px` }}
          onClick={() => talk(place)}>
          <PlaceIcon name={place.icon} />{place.title}
        </button>)}
        <CampusPresence player={player} moving={motion} />
        {destination && <span className="world-destination" style={markerStyle(destination)} aria-hidden="true" />}
        <ResidentAvatars followWidth={followWidth} actorWidth={actorWidth} nearbyId={interaction?.id} player={player} storyMarks={storyMarks} />
        <span className="world-player-marker" ref={playerMarker} data-facing={position.facing} data-walking={walking} data-pace={pace}
          style={markerStyle(position)} aria-hidden="true">
          <StoryActor motion="player" facing={position.facing} walking={walking}
            outfit={cast.player.outfit} travel={stride} preloadWalks nativeWalk />
        </span>
        <MapForeground picture={campusMap} layers={CAMPUS_FOREGROUND} depthScale={10} />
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
