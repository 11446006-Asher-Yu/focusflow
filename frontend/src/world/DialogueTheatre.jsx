import { useLayoutEffect, useRef } from 'react'
import './dialogue-theatre.css'

const art = import.meta.glob('./dialogue-art/*.png', { eager: true, import: 'default' })

export function DialogueArt({ scene, expression }) {
  const background = art[`./dialogue-art/${scene.id}.png`]
  const portrait = art[`./dialogue-art/${scene.host}.png`]
  return (
    <div className="novel-art" aria-hidden="true">
      {background && <img className="novel-background" src={background} alt="" />}
      {portrait && <div className="novel-portrait" data-expression={expression}>
        <img src={portrait} alt="" />
      </div>}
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
