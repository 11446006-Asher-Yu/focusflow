import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CharacterFigure } from '../character/CharacterPortrait.jsx'
import { IconMap } from '../icons.jsx'
import campusMap from './campus-map.jpg'
import {
  advanceTo, avatarSpanOnMap, DEFAULT_PACE, fitMapCamera, footfallsOnMap, groundScale, mapTravel, movementKey,
  nearbyScene, playerGaitOnMap, pointOnMap, residentPose, routeTo, spawnAt, WALK_SPEEDS, walk, walkable,
} from './movement.js'
import { SCENES } from './story.js'
import { recallCampus, rememberCampus } from './campusMemory.js'

function markerStyle({ x, y }) {
  return { '--map-x': `${x}%`, '--map-y': `${y}%`, '--ground-scale': groundScale(y), zIndex: Math.floor(y) }
}

function gaitOnMap(travel, mapWidth, actorWidth, y) {
  if (!travel || !mapWidth || !actorWidth) return null
  return { ...travel, distance: travel.distance / avatarSpanOnMap(mapWidth, actorWidth, y) }
}

function arrivalAt(scene, previous, visitKey) {
  const arrival = previous?.campusArrival
  if (arrival && walkable(arrival) && nearbyScene(arrival, [scene])) return arrival
  const saved = recallCampus(visitKey)
  if (!previous?.campusShortcut && saved.positionScene === scene.id && saved.position && walkable(saved.position)) return saved.position
  return spawnAt(scene)
}

const ResidentAvatars = memo(function ResidentAvatars({ cast, mapWidth, followWidth, actorWidth }) {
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

  return SCENES.map((place, index) => {
    const avatarSpan = avatarSpanOnMap(followWidth, actorWidth, place.npc.y)
    const pose = residentPose(place, elapsed, 0, avatarSpan)
    return (
      <span key={place.id} className="world-resident" style={markerStyle(pose)} aria-hidden="true">
        <span className="world-actor-motion">
          <CharacterFigure appearance={cast[place.host].appearance} facing={pose.facing}
            walking={pose.walking} gait={gaitOnMap(pose.travel, mapWidth, actorWidth, pose.y)}
            blinkPhase={index + 1.3} motion={place.host} action={pose.action} animated />
        </span>
      </span>
    )
  })
})

export default function CampusMap({ scene, cast, sceneLink, visitKey, paceKey, expanded, onTalk, talkButton }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [position, setPosition] = useState(() => arrivalAt(scene, location.state, visitKey))
  const [walking, setWalking] = useState(false)
  const [travel, setTravel] = useState(null)
  const [overview, setOverview] = useState(false)
  const [pace, setPace] = useState(() => {
    const saved = recallCampus(paceKey).pace
    return Object.hasOwn(WALK_SPEEDS, saved) ? saved : DEFAULT_PACE
  })
  const [destination, setDestination] = useState(null)
  const [notice, setNotice] = useState('')
  const player = useRef(position)
  const held = useRef(new Map())
  const route = useRef([])
  const motion = useRef(false)
  const lastSaved = useRef(0)
  const viewport = useRef(null)
  const plane = useRef(null)
  const playerMarker = useRef(null)
  const [size, setSize] = useState(null)
  const interaction = nearbyScene(position, SCENES)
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
    if (!route.current.length) return
    route.current = []
    setDestination(null)
  }, [])

  const updatePosition = useCallback((next) => {
    const step = mapTravel(player.current, next)
    const moving = Boolean(step)
    if (step) {
      setTravel((current) => {
        const alignment = current && (current.direction.x * step.direction.x + current.direction.y * step.direction.y)
        const footfalls = (alignment > .88 ? current.footfalls : 0) + footfallsOnMap(step.distance, pace)
        return { direction: step.direction, footfalls }
      })
    }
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
      if (!moving) setTravel(null)
    }
  }, [pace, visitKey, scene.id])

  const start = useCallback((id, direction) => {
    if (held.current.has(id)) return
    cancelRoute()
    setNotice('')
    held.current.set(id, direction)
    updatePosition(walk(player.current, [...new Set(held.current.values())], .035, pace))
  }, [cancelRoute, pace, updatePosition])

  const talk = useCallback((target = nearbyScene(player.current, SCENES)) => {
    if (!target) return
    held.current.clear()
    cancelRoute()
    setNotice('')
    onTalk()
    if (target.id !== scene.id) navigate(sceneLink(target.id), { state: { campusArrival: player.current } })
  }, [cancelRoute, navigate, onTalk, scene.id, sceneLink])

  function chooseDestination(event) {
    if (event.target.closest('a')) return
    const target = pointOnMap({ x: event.clientX, y: event.clientY }, plane.current.getBoundingClientRect())
    if (!target) return
    held.current.clear()
    const path = routeTo(player.current, target)
    if (!path.length) {
      cancelRoute()
      setNotice('這裡走不過去，請點步道或廣場。')
      return
    }
    route.current = path
    setDestination(target)
    setNotice('')
    setOverview(false)
  }

  function changePace(event) {
    const next = event.target.value
    setPace(next)
    rememberCampus(paceKey, { pace: next })
  }

  useEffect(() => {
    let frame
    let previous = performance.now()
    function animate(now) {
      const seconds = (now - previous) / 1000
      const target = route.current[0]
      if (held.current.size) {
        updatePosition(walk(player.current, [...new Set(held.current.values())], seconds, pace))
      } else if (target) {
        const next = advanceTo(player.current, target, seconds, pace)
        updatePosition(next)
        if (next.x === target.x && next.y === target.y) {
          route.current.shift()
          if (!route.current.length) {
            setDestination(null)
            storePosition()
          }
        }
      } else if (motion.current) {
        motion.current = false
        setWalking(false)
        setTravel(null)
      }
      previous = now
      frame = requestAnimationFrame(animate)
    }
    function press(event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable], [role="menu"], video, audio, iframe')) return
      const direction = movementKey(event.key)
      if (direction && !target?.closest('[data-campus-activity]')) {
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
        <img src={campusMap} alt="" width="1672" height="941" draggable="false" />
        <nav aria-label="校園地點捷徑" aria-hidden={!overview}>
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
        {destination && <span className="world-destination" style={markerStyle(destination)} aria-hidden="true" />}
        <ResidentAvatars cast={cast} mapWidth={camera?.width} followWidth={followWidth} actorWidth={actorWidth} />
        <span className="world-player-marker" ref={playerMarker} data-facing={position.facing} data-walking={walking} data-pace={pace}
          style={markerStyle(position)} aria-hidden="true">
          <CharacterFigure appearance={cast.player.appearance} facing={position.facing} walking={walking}
            gait={playerGaitOnMap(travel, pace, avatarSpanOnMap(camera?.width, actorWidth, position.y))} animated />
          <span className="world-player-label">你</span>
        </span>
        </div>
      </div>
      <div className="world-controls">
        <label className="world-speed">
          <span>移動速度</span>
          <select value={pace} onChange={changePace}>
            <option value="gentle">更慢</option>
            <option value="slow">慢速</option>
            <option value="normal">一般</option>
          </select>
        </label>
        <div className="world-controls-info">
          <span className="world-location"><IconMap size={17} /> <strong>{interaction?.title ?? '校園步道'}</strong></span>
          <small>點擊地面或用 WASD / 方向鍵移動 · 按 E 對話</small>
        </div>
        <button type="button" className="world-talk" ref={talkButton} disabled={!interaction} onClick={() => talk(interaction)}>
          對話{interaction ? ` · ${cast[interaction.host].name}` : ''}
        </button>
      </div>
      <div className="world-walk-notice" role="status">{notice}</div>
      <div className="world-map-footer">
        <button type="button" className="ghost" aria-pressed={overview} onClick={() => setOverview((show) => !show)}>
          {overview ? '跟隨人物' : '地圖總覽'}
        </button>
        <Link to="/character">編輯我的人物</Link>
      </div>
    </section>
  )
}
