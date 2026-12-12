import { useEffect, useEffectEvent, useRef } from 'react'
import { DIRECTIONS_DRAWN, FRAME_HEIGHT, FRAME_WIDTH, SIGNATURE, STORY_FRAMES, storyFrame } from './storyMotion.js'
import { authoredStorySheet, paintStoryFrame, storySheet } from './storyFrames.js'
import './story-actor.css'

const GLANCE_PERIOD = 8 * STORY_FRAMES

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
    let walkStart = 0
    let actionStart
    let staticSheet
    let staticFacing

    if (motion === 'player' && currentPose().action === 'rest' && !reduce.matches) {
      for (const direction of DIRECTIONS_DRAWN) authoredStorySheet(motion, `walk-${direction}`)
    }

    function show(frame, pose) {
      const resting = storySheet(motion, `rest-${pose.facing}`)
      const poseFrame = frame - poseStart
      let sheet = resting
      let index = poseFrame % STORY_FRAMES

      if (reduce.matches) {
        if (sheet.ready && (staticSheet !== sheet || staticFacing !== pose.facing)) {
          paintStoryFrame(context, sheet, 0)
          staticSheet = sheet
          staticFacing = pose.facing
        }
        return
      }

      staticSheet = undefined
      if (pose.walking) {
        const stride = storySheet(motion, `walk-${pose.facing}`)
        if (stride.ready) {
          sheet = stride
          index = (frame - walkStart) % STORY_FRAMES
        }
      } else if (pose.action === SIGNATURE[motion] || pose.action === 'listen') {
        const gesture = storySheet(motion, pose.action)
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
          const glance = storySheet(motion, 'glance')
          if (glance.ready) {
            sheet = glance
            index = glanceFrame
          }
        }
      }

      if (sheet.ready) paintStoryFrame(context, sheet, index)
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        if (pose.walking && !previousPose?.walking) walkStart = frame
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
