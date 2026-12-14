import { useLayoutEffect, useRef } from 'react'
import { PORTRAIT_ATLASES } from './dialoguePortraits.js'
import './dialogue-theatre.css'

const art = import.meta.glob(
  ['./dialogue-art/{plaza,studio,library}.png', './dialogue-art/*-full.png'],
  { eager: true, import: 'default' },
)

function Portrait({ actor, expression, role }) {
  const sheet = PORTRAIT_ATLASES[actor]
  const [left, top, width, height, shoeWidth] = sheet.frames[expression] ?? sheet.frames.rest
  const [sheetWidth, sheetHeight] = sheet.size
  const maxAspect = Math.max(...Object.values(sheet.frames).map(([, , w, h]) => w / h))
  return (
    <div className="novel-portrait" data-role={role} data-actor={actor} data-expression={expression}
      style={{
        '--portrait-aspect': width / height,
        '--portrait-max-aspect': maxAspect,
        '--portrait-shadow-width': `${Math.min(100, shoeWidth / width * 118)}%`,
      }}>
      <div className="novel-portrait-frame">
        <img src={art[`./dialogue-art/${actor}-full.png`]} alt="" draggable={false} style={{
          width: `${sheetWidth / width * 100}%`,
          height: `${sheetHeight / height * 100}%`,
          left: `${-left / width * 100}%`,
          top: `${-top / height * 100}%`,
        }} />
      </div>
    </div>
  )
}

export function DialogueArt({ scene, expression, playerExpression }) {
  const background = art[`./dialogue-art/${scene.id}.png`]
  return (
    <div className="novel-art" data-scene={scene.id} aria-hidden="true">
      {background && <img className="novel-background" src={background} alt="" />}
      <Portrait actor="player" expression={playerExpression} role="player" />
      <Portrait actor={scene.host} expression={expression} role="host" />
    </div>
  )
}

export default function DialogueTheatre({ open, talking, titleId, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog ref={ref} className="novel-theatre" data-talking={talking ? 'true' : undefined}
      aria-labelledby={titleId} onCancel={(event) => event.preventDefault()}>
      {children}
    </dialog>
  )
}
