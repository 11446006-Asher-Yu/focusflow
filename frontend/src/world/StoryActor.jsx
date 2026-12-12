import { useEffect, useEffectEvent, useRef } from 'react'
import { FRAME_HEIGHT, FRAME_WIDTH, SIGNATURE, STORY_FRAMES, framePosition, storyFrame } from './storyMotion.js'
import './story-actor.css'

const sheets = import.meta.glob('./actors/frames/*.webp', { eager: true, import: 'default', query: '?url' })
const loaded = new Map()
const GLANCE_PERIOD = 8 * STORY_FRAMES

function findSheet(motion, clip) {
  const key = `./actors/frames/${motion}-${clip}.webp`
  if (!loaded.has(key)) {
    const image = new Image()
    const sheet = { image, ready: false }
    loaded.set(key, sheet)
    image.src = sheets[key]
    image.decode().then(() => { sheet.ready = true }).catch(() => { sheet.ready = false })
  }
  return loaded.get(key)
}

function paint(context, sheet, frame) {
  const { x, y } = framePosition(frame)
  context.clearRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
  context.drawImage(sheet.image, x, y, FRAME_WIDTH, FRAME_HEIGHT, 0, 0, FRAME_WIDTH, FRAME_HEIGHT)
}

export default function StoryActor({ motion, facing = 'down', walking = false, action = 'rest', cue }) {
  const canvas = useRef(null)
  const currentPose = useEffectEvent(() => ({ facing, walking, action, cue }))

  useEffect(() => {
    const context = canvas.current.getContext('2d')
    if (!context) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    let request
    let start
    let previousFrame = -1
    let previousPose
    let poseStart = 0
    let actionStart
    let staticSheet
    let staticFacing

    function show(frame, pose) {
      const resting = findSheet(motion, `rest-${pose.facing}`)
      const poseFrame = frame - poseStart
      let sheet = resting
      let index = poseFrame % STORY_FRAMES

      if (reduce.matches) {
        if (sheet.ready && (staticSheet !== sheet || staticFacing !== pose.facing)) {
          paint(context, sheet, 0)
          staticSheet = sheet
          staticFacing = pose.facing
        }
        return
      }

      staticSheet = undefined
      if (pose.walking) {
        const stride = findSheet(motion, `walk-${pose.facing}`)
        if (stride.ready) sheet = stride
      } else if (pose.action === SIGNATURE[motion] || pose.action === 'listen') {
        const gesture = findSheet(motion, pose.action)
        if (gesture.ready) {
          actionStart ??= frame
          const actionFrame = frame - actionStart
          if (actionFrame < STORY_FRAMES) {
            sheet = gesture
            index = actionFrame
          }
        }
      } else if (motion === 'player' && pose.facing === 'down' && poseFrame >= GLANCE_PERIOD) {
        const glanceFrame = poseFrame % GLANCE_PERIOD
        if (glanceFrame < STORY_FRAMES) {
          const glance = findSheet(motion, 'glance')
          if (glance.ready) {
            sheet = glance
            index = glanceFrame
          }
        }
      }

      if (sheet.ready) paint(context, sheet, index)
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        const changed = !previousPose || pose.facing !== previousPose.facing || pose.walking !== previousPose.walking ||
          pose.action !== previousPose.action || pose.cue !== previousPose.cue
        if (changed) {
          poseStart = frame
          actionStart = undefined
        }
        show(frame, pose)
        previousFrame = frame
        previousPose = pose
      }
      request = requestAnimationFrame(tick)
    }

    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [motion])

  return (
    <span className="character-figure story-actor" aria-hidden="true"
      data-motion={motion} data-action={action} data-facing={facing} data-walking={walking}>
      <canvas ref={canvas} width={FRAME_WIDTH} height={FRAME_HEIGHT} />
    </span>
  )
}
