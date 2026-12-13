import { useRef, useState } from 'react'
import './joystick.css'

// 手機虛擬搖桿（只在觸控裝置顯示）：左下角一整塊範圍都能按，搖桿以手指按下處為中心出現；
// 拖動才算搖桿，只點一下就當成點地圖（穿透給底下的按鈕或地面）。沒在用時只留淡淡的提示圈。
const STICK_RADIUS = 52
const STICK_DEAD_ZONE = 10

export default function TouchJoystick({ onSteer, onStart, onTap }) {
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
