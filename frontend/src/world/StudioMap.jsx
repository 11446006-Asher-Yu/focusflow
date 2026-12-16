import { useEffect, useMemo, useRef, useState } from 'react'
import StoryActor from './StoryActor.jsx'
import { animationAppearance } from './animationAppearance.js'
import { storySheet } from './storyFrames.js'
import { academyDistance } from './academyGait.js'
import { movementKey, pointOnMap } from './movement.js'
import { ArtworkImage } from './StudioArtwork.jsx'
import { ShopFurnitureImage } from './shopFurniture.jsx'
import { FURNITURE, ROOM_START } from './studioLayout.js'
import { studioFeet, STUDIO_FOREGROUND } from './studioGeometry.js'
import MapForeground from './MapForeground.jsx'
import { sfx } from '../audio/index.js'
import studioPicture from './maps/studio-hd.webp'

const sprites = import.meta.glob('./maps/furniture/*.webp', { eager: true, import: 'default', query: '?url' })

export default function StudioMap({ layout, works, outfit, editable, selected, onSelect, onMove, onDetails, stick, paused }) {
  const plane = useRef(null)
  const location = useRef(ROOM_START)
  const destination = useRef(null)
  const drag = useRef(null)
  const [pose, setPose] = useState(ROOM_START)
  const [walking, setWalking] = useState(false)
  const motion = useRef(false)
  const stride = useRef(0)
  const player = useRef(null)
  const avatarSpan = useRef(16)
  const held = useRef(new Set())
  const path = useRef([])
  const physics = useMemo(() => studioFeet(layout.objects), [layout.objects])
  const [collisionNotice, setCollisionNotice] = useState('')
  const appearance = useMemo(() => animationAppearance(outfit), [outfit])
  const stepping = !editable && !paused && walking
  useEffect(() => {
    if (appearance.style !== 'academy') return undefined
    const map = plane.current
    const figure = player.current.firstElementChild
    const measure = () => {
      if (map.clientWidth && figure.offsetWidth) avatarSpan.current = 100 * figure.offsetWidth / map.clientWidth
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(map)
    observer.observe(figure)
    return () => observer.disconnect()
  }, [appearance.style])
  useEffect(() => {                                   // 走在木地板上的腳步聲
    if (!stepping) return undefined
    sfx('stepWood')
    const timer = window.setInterval(() => sfx('stepWood'), 340)
    return () => window.clearInterval(timer)
  }, [stepping])

  useEffect(() => {
    destination.current = null
    path.current = []
    const safe = physics.nearest(location.current)
    if (safe && (safe.x !== location.current.x || safe.y !== location.current.y)) {
      location.current = safe
      setPose(safe)
    }
  }, [physics])

  useEffect(() => {
    if (editable || paused) return
    let frame
    let last = performance.now()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    // 等走路圖準備好再移動，腳步才對得上；但最多等 0.3 秒，網路慢時不會按了沒反應
    let waitingSince = null
    const strideReady = (facing) => {
      if (reduceMotion.matches || storySheet('player', `walk-${facing}`, appearance, true).ready) { waitingSince = null; return true }
      if (appearance.style === 'academy') return false
      waitingSince ??= performance.now()
      return performance.now() - waitingSince > 300
    }
    function move(now) {
      const next = destination.current
      const current = location.current
      // 手機搖桿或電腦方向鍵：依推動方向移動，限制在地板範圍內。
      // 方向鍵比照校園地圖記住「正被按著的鍵」，按住連續移動、放開立刻停，同時按兩個方向可斜走
      const keys = held.current
      const keyX = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0)
      const keyY = (keys.has('down') ? 1 : 0) - (keys.has('up') ? 1 : 0)
      const steer = stick?.current ?? (keyX || keyY ? { x: keyX * 52, y: keyY * 52 } : null)
      if (steer) {
        destination.current = null
        const length = Math.hypot(steer.x, steer.y) || 1
        const step = 16 * Math.min(.05, (now - last) / 1000) * Math.min(1, length / 52)
        const dx = steer.x / length * step
        const dy = steer.y / length * step / .63
        const facing = Math.abs(steer.x) > Math.abs(steer.y) ? steer.x < 0 ? 'left' : 'right' : steer.y < 0 ? 'up' : 'down'
        path.current = []
        if (strideReady(facing)) {
          const end = { ...physics.slide(current, { x: dx, y: dy }), facing }
          location.current = end
          setPose(end)
        }
      } else if (next) {
        const dx = next.x - current.x
        const dy = next.y - current.y
        const distance = Math.hypot(dx, dy * .63)
        const travel = 16 * Math.min(.05, (now - last) / 1000)
        const fraction = Math.min(1, travel / Math.max(.01, distance))
        const facing = Math.abs(dx) > Math.abs(dy * .63)
          ? dx < 0 ? 'left' : 'right'
          : dy < 0 ? 'up' : 'down'
        if (strideReady(facing)) {
          const end = { ...physics.slide(current, { x: dx * fraction, y: dy * fraction }), facing }
          location.current = end
          setPose(end)
          if (fraction === 1) destination.current = path.current.shift() ?? null
        }
      }
      const moving = location.current.x !== current.x || location.current.y !== current.y
      if (moving && appearance.style === 'academy') {
        stride.current += academyDistance(current, location.current, avatarSpan.current, .63)
      }
      if (moving !== motion.current) {
        motion.current = moving
        setWalking(moving)
      }
      last = now
      frame = requestAnimationFrame(move)
    }

    // 在整個頁面監聽（不必先點地圖）；在輸入框、下拉選單打字或按著 Ctrl／Alt／Cmd 時不觸發
    function typing(target) {
      return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
    }
    function press(event) {
      const direction = movementKey(event.key)
      if (!direction || event.ctrlKey || event.altKey || event.metaKey || typing(event.target)) return
      event.preventDefault()
      destination.current = null
      held.current.add(direction)
    }
    function release(event) {
      const direction = movementKey(event.key)
      if (direction) held.current.delete(direction)
    }
    function stop() { held.current.clear() }
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', stop)
    document.addEventListener('visibilitychange', stop)
    frame = requestAnimationFrame(move)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', stop)
      document.removeEventListener('visibilitychange', stop)
      stop()
      destination.current = null
      motion.current = false
    }
  }, [editable, stick, physics, paused, appearance])

  function getPoint(event) {
    return pointOnMap({ x: event.clientX, y: event.clientY }, plane.current.getBoundingClientRect())
  }

  function ground(event) {
    if (event.target.closest('button')) return
    const point = getPoint(event)
    if (!point) return
    if (paused) return
    if (!editable) {
      path.current = physics.route(location.current, point)
      destination.current = path.current.shift() ?? null
      setCollisionNotice(destination.current ? '' : '這裡走不過去，請點地板上的空位。')
    }
    else if (selected) onMove(selected, point)
  }

  function grab(event, item) {
    if (!editable || event.button !== 0) return
    onSelect(item.id)
    const point = getPoint(event)
    if (!point) return
    drag.current = { id: item.id, pointer: event.pointerId, dx: item.x - point.x, dy: item.y - point.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function pull(event) {
    const held = drag.current
    if (held?.pointer !== event.pointerId) return
    const point = getPoint(event)
    if (point) onMove(held.id, { x: point.x + held.dx, y: point.y + held.dy })
  }

  return (
    <div className="studio-map" data-wall={layout.wall} data-floor={layout.floor} data-editing={editable}
      ref={plane} onClick={ground} tabIndex={0} aria-label="工作室地圖">
      <img className="studio-landscape" src={studioPicture} width="3172" height="1984" alt="" draggable={false} />
      <div className="studio-wall-tint" aria-hidden="true" />
      <div className="studio-floor-tint" aria-hidden="true" />
      {layout.objects.map((item) => {
        const work = works.find((entry) => entry.artwork_id === item.work)
        return (
          <button type="button" key={item.id} className="studio-object" data-kind={item.kind}
            data-selected={item.id === selected} style={{ left: item.x + '%', top: item.y + '%',
              zIndex: item.kind === 'rug' ? 2 : Math.round(item.y * 10) }}
            aria-label={work?.title ?? item.title ?? FURNITURE[item.kind]?.label ?? '家具'} onPointerDown={(event) => grab(event, item)}
            onPointerMove={pull} onLostPointerCapture={() => { drag.current = null }}
            onClick={() => { if (editable) onSelect(item.id); else if (work) onDetails(work) }}
            tabIndex={editable || work ? 0 : -1}>
            {item.kind === 'item' ? <ShopFurnitureImage itemId={item.item} />
              : <img src={sprites[`./maps/furniture/${item.kind}.webp`]} alt="" draggable={false} />}
            {work && <span className="studio-frame-print"><ArtworkImage work={work} /></span>}
          </button>
        )
      })}
      <span className="studio-player" ref={player} style={{ left: pose.x + '%', top: pose.y + '%', zIndex: Math.round(pose.y * 10) }}>
        <StoryActor motion="player" facing={pose.facing} walking={!editable && !paused && walking}
          outfit={appearance} travel={stride} preloadWalks nativeWalk />
      </span>
      <MapForeground picture={studioPicture} layers={STUDIO_FOREGROUND} depthScale={10}>
        <div className="studio-wall-tint" />
      </MapForeground>
      {collisionNotice && <p className="studio-collision-notice" role="status">{collisionNotice}</p>}
    </div>
  )
}
