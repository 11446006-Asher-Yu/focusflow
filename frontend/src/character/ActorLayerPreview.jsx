import { useEffect, useRef, useState } from 'react'
import { OVERALL_PALETTES } from '../world/actorLayers.js'
import { authoredStorySheet, layeredJuniorWave, paintStoryFrame } from '../world/storyFrames.js'
import { FRAME_HEIGHT, FRAME_WIDTH, STORY_FRAMES, storyFrame } from '../world/storyMotion.js'
import './actor-layer-preview.css'

function countMatchingFrames(original, layered) {
  const canvas = document.createElement('canvas')
  canvas.width = FRAME_WIDTH
  canvas.height = FRAME_HEIGHT
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let matched = 0
  for (let frame = 0; frame < STORY_FRAMES; frame += 1) {
    paintStoryFrame(context, original, frame)
    const expected = context.getImageData(0, 0, FRAME_WIDTH, FRAME_HEIGHT).data
    paintStoryFrame(context, layered, frame)
    const actual = context.getImageData(0, 0, FRAME_WIDTH, FRAME_HEIGHT).data
    if (actual.every((channel, index) => channel === expected[index])) matched += 1
  }
  return matched
}

function WaveComparison() {
  const originalCanvas = useRef(null)
  const layeredCanvas = useRef(null)
  const [palette, setPalette] = useState('original')
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [images, setImages] = useState(null)
  const [matched, setMatched] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    const original = authoredStorySheet('junior', 'wave')
    const layered = layeredJuniorWave(palette)
    Promise.all([original.loaded, layered.loaded]).then(() => {
      if (!active) return
      if (palette === 'original') setMatched(countMatchingFrames(original, layered))
      setImages({ original, layered })
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [palette])

  useEffect(() => {
    if (!images) return
    paintStoryFrame(originalCanvas.current.getContext('2d'), images.original, frame)
    paintStoryFrame(layeredCanvas.current.getContext('2d'), images.layered, frame)
  }, [frame, images])

  useEffect(() => {
    if (!playing) return
    let start
    let request
    function advance(now) {
      start ??= now
      const next = storyFrame(now - start)
      setFrame(Math.min(next, STORY_FRAMES - 1))
      if (next < STORY_FRAMES - 1) request = requestAnimationFrame(advance)
      else setPlaying(false)
    }
    request = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(request)
  }, [playing])

  return (
    <>
      <div className="atelier-wave-comparison">
        <figure>
          <canvas ref={originalCanvas} width={FRAME_WIDTH} height={FRAME_HEIGHT} aria-label="小傅揮手原版" />
          <figcaption>全身原畫</figcaption>
        </figure>
        <figure>
          <canvas ref={layeredCanvas} width={FRAME_WIDTH} height={FRAME_HEIGHT} aria-label="小傅揮手拆層重組" />
          <figcaption>拆層重組</figcaption>
        </figure>
      </div>
      <div className="atelier-wave-controls">
        <label>
          吊帶褲試色
          <select value={palette} onChange={(event) => { setFailed(false); setPalette(event.target.value) }}>
            {Object.entries(OVERALL_PALETTES).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          畫格 {frame + 1} / {STORY_FRAMES}
          <input type="range" aria-label="揮手畫格" min="1" max={STORY_FRAMES} value={frame + 1}
            disabled={!images} onChange={(event) => { setPlaying(false); setFrame(Number(event.target.value) - 1) }} />
        </label>
        <button type="button" className="ghost" disabled={!images || playing} onClick={() => {
          setFrame(0)
          setPlaying(true)
        }}>一起播放</button>
      </div>
      {failed ? <p role="alert">動畫部件載入失敗。</p> : matched !== null &&
        <p role="status">原色逐格比對，{matched} / {STORY_FRAMES} 格像素一致。</p>}
    </>
  )
}

export default function ActorLayerPreview() {
  const [open, setOpen] = useState(false)

  return (
    <details className="atelier-wave-check" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>小傅揮手逐格驗收</summary>
      {open && <WaveComparison />}
    </details>
  )
}
