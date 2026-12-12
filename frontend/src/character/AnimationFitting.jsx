import { useEffect, useEffectEvent, useState } from 'react'
import StoryActor from '../world/StoryActor.jsx'
import {
  ACADEMY_ANIMATION, CLASSIC_ANIMATION, COAT_COLORS, HAIR_COLORS,
} from '../world/animationAppearance.js'
import { storySheet } from '../world/storyFrames.js'
import { STORY_FRAMES, previewClip, storyFrame } from '../world/storyMotion.js'
import './animation-fitting.css'

const FACINGS = { down: '正面', left: '左側', right: '右側', up: '背面' }

export function AnimationStage({ outfit }) {
  const [facing, setFacing] = useState('down')
  const [action, setAction] = useState('rest')
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [cue, setCue] = useState(0)
  const [size, setSize] = useState('dialogue')
  const currentFrame = useEffectEvent(() => frame)

  useEffect(() => {
    if (!playing) return
    let active = true
    let request
    let start
    const clip = previewClip(facing, action === 'walk', action)
    const assets = [CLASSIC_ANIMATION, outfit].map((look) => storySheet('player', clip, look))

    Promise.all(assets.map((asset) => asset.loaded)).then(() => {
      if (!active) return
      const first = currentFrame()
      function advance(now) {
        start ??= now
        const next = first + storyFrame(now - start)
        if (action === 'wave' && next >= STORY_FRAMES) {
          setFrame(STORY_FRAMES - 1)
          setPlaying(false)
          return
        }
        setFrame(next % STORY_FRAMES)
        request = requestAnimationFrame(advance)
      }
      request = requestAnimationFrame(advance)
    }).catch(() => { if (active) setPlaying(false) })

    return () => {
      active = false
      cancelAnimationFrame(request)
    }
  }, [action, cue, facing, outfit, playing])

  function selectAction(next) {
    if (next === 'wave') setFacing('down')
    setAction(next)
    setFrame(0)
    setPlaying(true)
    setCue((current) => current + 1)
  }

  const animation = { facing, walking: action === 'walk', action, previewFrame: frame }
  return (
    <section className="atelier-preview animation-fitting" aria-label="動畫造型預覽">
      <div className="animation-fitting-stage" data-size={size}>
        <figure>
          <StoryActor motion="player" {...animation} outfit={CLASSIC_ANIMATION} />
          <figcaption>原版動畫</figcaption>
        </figure>
        <figure>
          <StoryActor motion="player" {...animation} outfit={outfit} />
          <figcaption>目前試穿</figcaption>
        </figure>
      </div>
      <div className="animation-fitting-controls">
        <div className="atelier-categories" role="group" aria-label="呈現尺寸">
          <button type="button" className="ghost" aria-pressed={size === 'map'} onClick={() => setSize('map')}>地圖尺寸</button>
          <button type="button" className="ghost" aria-pressed={size === 'dialogue'} onClick={() => setSize('dialogue')}>對話尺寸</button>
        </div>
        <div className="atelier-categories" role="group" aria-label="人物方向">
          {Object.entries(FACINGS).map(([direction, label]) => (
            <button type="button" key={direction} className="ghost" aria-pressed={direction === facing}
              onClick={() => {
                setFacing(direction)
                if (action === 'wave') setAction('rest')
              }}>{label}</button>
          ))}
        </div>
        <div className="atelier-categories" role="group" aria-label="人物動作">
          {Object.entries({ rest: '站立', walk: '走路', wave: '揮手' }).map(([motion, label]) => (
            <button type="button" key={motion} className="ghost" aria-pressed={action === motion}
              onClick={() => selectAction(motion)}>{label}</button>
          ))}
          <button type="button" className="ghost" onClick={() => selectAction(action)}>同步播放</button>
        </div>
        <label>
          畫格 {frame + 1} / {STORY_FRAMES}
          <input type="range" min="1" max={STORY_FRAMES} value={frame + 1} aria-label="動畫畫格"
            onChange={(event) => {
              setPlaying(false)
              setFrame(Number(event.target.value) - 1)
            }} />
        </label>
      </div>
    </section>
  )
}

export function AnimationOptions({ outfit, onChange, busy }) {
  return (
    <fieldset className="atelier-options animation-outfit" disabled={busy}>
      <legend>地圖與劇情造型</legend>
      <div className="atelier-categories" role="group" aria-label="動畫造型">
        <button type="button" className="ghost" aria-pressed={outfit.style === 'classic'}
          onClick={() => onChange(CLASSIC_ANIMATION)}>原版短髮</button>
        <button type="button" className="ghost" aria-pressed={outfit.style === 'academy'}
          onClick={() => onChange(ACADEMY_ANIMATION)}>學院長髮與寬袖外套</button>
      </div>
      {outfit.style === 'academy' && (
        <>
          <div className="atelier-categories" role="group" aria-label="頭部配件">
            <button type="button" className="ghost" aria-pressed={outfit.hat} onClick={() => onChange({ ...outfit, hat: !outfit.hat })}>貝雷帽</button>
            <button type="button" className="ghost" aria-pressed={outfit.glasses} onClick={() => onChange({ ...outfit, glasses: !outfit.glasses })}>圓框眼鏡</button>
          </div>
          <div className="animation-choices">
            <label>
              外套色
              <select value={outfit.coat} onChange={(event) => onChange({ ...outfit, coat: event.target.value })}>
                {Object.entries(COAT_COLORS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>
              髮色
              <select value={outfit.hair} onChange={(event) => onChange({ ...outfit, hair: event.target.value })}>
                {Object.entries(HAIR_COLORS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
        </>
      )}
    </fieldset>
  )
}
