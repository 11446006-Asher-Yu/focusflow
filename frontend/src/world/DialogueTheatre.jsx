import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './dialogue-theatre.css'
import { blip } from '../audio/index.js'
import { speechPlan } from './speech.js'
import { useAuth } from '../auth.jsx'

const art = import.meta.glob(
  ['./dialogue-art/{plaza,studio,library}.png', './dialogue-art/closeups/*.webp', './dialogue-art/closeups/academy-*.png'],
  { eager: true, import: 'default' },
)

const dialogueSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-Hant') : null
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Mount with the utterance as a key so a different line starts at its first character.
export function TypedDialogue({ speaker, text, paused = false, voice = null, mood = 'rest' }) {
  const characters = useMemo(() => dialogueSegmenter
    ? Array.from(dialogueSegmenter.segment(text), ({ segment }) => segment)
    : Array.from(text), [text])
  const [count, setCount] = useState(() => prefersReducedMotion() ? characters.length : 1)
  const done = count >= characters.length
  // 語氣決定節奏：開心講得快、思考講得慢，句尾標點再調整速度與音高
  const plan = useMemo(() => speechPlan(characters, mood), [characters, mood])
  useEffect(() => {
    if (paused || done) return
    const delay = plan[count - 1]?.delay ?? 50
    const timer = window.setTimeout(() => {
      const next = plan[count]
      if (voice && next?.sound) blip(voice, next.pitch)      // 每打出一個字，角色「說」一聲
      setCount((current) => Math.max(current, count + 1))
    }, delay)
    return () => window.clearTimeout(timer)
  }, [plan, count, done, paused, voice])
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

// 場景背景圖（plaza／studio／library），劇情播放也用同一組
export const sceneBackground = (id) => art[`./dialogue-art/${id}.png`]

export function Portrait({ actor, expression, role, speaking }) {
  const auth = useAuth()
  const [closeup, setCloseup] = useState({ current: null, previous: null })
  const academy = actor === 'player' && auth?.user?.character?.animation?.style === 'academy'
  const pose = academy ? `academy-${expression}.png` : `${actor}-${expression}.webp`
  const desired = art[`./dialogue-art/closeups/${pose}`]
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
    <div className="novel-portrait" data-role={role} data-actor={actor} data-expression={expression} data-speaking={speaking}>
      <div className="novel-portrait-motion">
        {[closeup.previous, closeup.current].filter(Boolean).map((source) => (
          <div key={source} className="novel-portrait-frame" data-current={source === closeup.current}>
            <img src={source} alt="" draggable={false} />
          </div>
        ))}
      </div>
    </div>
  )
}

// 換人說話（或同一人說下一句）時，說話的立繪輕輕跳一下；劇情播放也用同一個效果
export function useSpeakerHop(stage, speaker, cue, paused) {
  const lastSpoken = useRef(null)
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
  }, [stage, speaker, cue, paused])
}

export function DialogueArt({ scene, expression, playerExpression, speaker, cue, paused }) {
  const stage = useRef(null)
  const background = art[`./dialogue-art/${scene.id}.png`]
  useSpeakerHop(stage, speaker, cue, paused)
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
