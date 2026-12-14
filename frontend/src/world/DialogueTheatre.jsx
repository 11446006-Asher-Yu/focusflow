import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PORTRAIT_ATLASES } from './dialoguePortraits.js'
import './dialogue-theatre.css'

const art = import.meta.glob(
  ['./dialogue-art/{plaza,studio,library}.png', './dialogue-art/*-full.png', './dialogue-art/closeups/*.webp'],
  { eager: true, import: 'default' },
)

const dialogueSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-Hant') : null
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Mount with the utterance as a key so a different line starts at its first character.
export function TypedDialogue({ speaker, text, paused = false }) {
  const characters = useMemo(() => dialogueSegmenter
    ? Array.from(dialogueSegmenter.segment(text), ({ segment }) => segment)
    : Array.from(text), [text])
  const [count, setCount] = useState(() => prefersReducedMotion() ? characters.length : 1)
  const done = count >= characters.length
  useEffect(() => {
    if (paused || done) return
    const delay = /[，。、！？；：]/u.test(characters[count - 1]) ? 165 : 48
    const timer = window.setTimeout(() => setCount((current) => Math.max(current, count + 1)), delay)
    return () => window.clearTimeout(timer)
  }, [characters, count, done, paused])
  return (
    <div className="novel-speech">
      <div className="novel-speaker">
        <strong>{speaker}</strong>
        <button type="button" className="linkish novel-reveal" hidden={done}
          onClick={() => setCount(characters.length)}>顯示整句</button>
      </div>
      <p className="novel-utterance">
        <span className="novel-type-space" aria-hidden="true">{text}</span>
        <span aria-hidden="true" data-reveal>{characters.slice(0, count).join('')}</span>
        <span className="novel-screen-reader" role="status">{text}</span>
      </p>
    </div>
  )
}

function Portrait({ actor, expression, role, speaking }) {
  const [closeup, setCloseup] = useState({ current: null, previous: null })
  const sheet = PORTRAIT_ATLASES[actor]
  const [sheetWidth, sheetHeight] = sheet.size
  const maxAspect = Math.max(...Object.values(sheet.frames).map(([, , w, h]) => w / Math.round(h * .59)))
  const desired = art[`./dialogue-art/closeups/${actor}-${expression}.webp`]
  useEffect(() => {
    if (!desired) return
    let alive = true
    const image = new Image()
    image.src = desired
    image.decode().then(() => {
      if (alive) setCloseup(({ current, previous }) => current === desired
        ? { current, previous } : { current: desired, previous: current })
    }).catch(() => { /* Keep the last ready portrait if the request fails. */ })
    return () => { alive = false }
  }, [desired])
  return (
    <div className="novel-portrait" data-role={role} data-actor={actor} data-expression={expression} data-speaking={speaking}
      style={{ '--portrait-max-aspect': maxAspect }}>
      <div className="novel-portrait-motion">
        {Object.entries(sheet.frames).map(([pose, [left, top, width, fullHeight]]) => {
          const height = Math.round(fullHeight * .59)
          return (
            <div key={pose} className="novel-portrait-frame" data-current={!closeup.current && pose === expression}
              style={{ width: `${width / height / maxAspect * 100}%` }}>
              <img src={art[`./dialogue-art/${actor}-full.png`]} alt="" draggable={false} style={{
                width: `${sheetWidth / width * 100}%`,
                height: `${sheetHeight / height * 100}%`,
                left: `${-left / width * 100}%`,
                top: `${-top / height * 100}%`,
              }} />
            </div>
          )
        })}
        {[closeup.previous, closeup.current].filter(Boolean).map((source) => (
          <div key={source} className="novel-portrait-frame novel-closeup" data-current={source === closeup.current}
            style={{ width: `${(2 / 3) / maxAspect * 100}%` }}>
            <img src={source} alt="" draggable={false} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function DialogueArt({ scene, expression, playerExpression, speaker, cue, paused }) {
  const stage = useRef(null)
  const lastSpoken = useRef(null)
  const background = art[`./dialogue-art/${scene.id}.png`]
  useLayoutEffect(() => {
    if (!cue || paused || prefersReducedMotion()) return
    if (lastSpoken.current?.speaker === speaker && lastSpoken.current.cue === cue) return
    const figure = stage.current.querySelector('[data-speaking="true"] .novel-portrait-motion')
    if (!figure?.getClientRects().length) return
    lastSpoken.current = { speaker, cue }
    const hop = figure.animate(
      [{ transform: 'translateY(0)' }, { transform: 'translateY(-8px)', offset: .4 }, { transform: 'translateY(0)' }],
      { duration: 300, easing: 'ease-in-out' },
    )
    // React cancels the previous speaker's hop before starting the next one.
    return () => hop.cancel()
  }, [speaker, cue, paused])
  return (
    <div ref={stage} className="novel-art" aria-hidden="true">
      {background && <img className="novel-background" src={background} alt="" />}
      <Portrait actor="player" expression={playerExpression} role="player" speaking={speaker === 'player'} />
      <Portrait actor={scene.host} expression={expression} role="host" speaking={speaker === scene.host} />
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
