import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { DIRECTIONS_DRAWN, FRAME_HEIGHT, FRAME_WIDTH, SIGNATURE, STORY_FRAMES, previewClip, storyFrame } from './storyMotion.js'
import { paintStoryFrame, storySheet } from './storyFrames.js'
import './story-actor.css'

const GLANCE_PERIOD = 8 * STORY_FRAMES

export default function StoryActor({
  motion, facing = 'down', walking = false, action = 'rest', cue, outfit, previewFrame, preloadWalks = false,
  nativeWalk = false,
}) {
  const canvas = useRef(null)
  const isPreview = previewFrame !== undefined
  const nativePlayer = nativeWalk && motion === 'player' && outfit?.style !== 'academy'
  const requestedClip = previewClip(facing, walking, action)
  const currentPose = useEffectEvent(() => ({ facing, walking, action, cue, outfit }))
  const startWalk = useEffectEvent(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const sheet = storySheet(motion, `walk-${facing}`, outfit, nativeWalk)
    const context = canvas.current.getContext('2d')
    if (sheet.ready && context) paintStoryFrame(context, sheet, 0)
  })

  useLayoutEffect(() => {
    if (motion === 'player' && walking && !isPreview) startWalk()
  }, [motion, walking, facing, isPreview])

  useEffect(() => {
    if (!isPreview) return
    const context = canvas.current.getContext('2d')
    if (!context) return
    const sheet = storySheet(motion, requestedClip, outfit, nativeWalk)
    let active = true
    if (sheet.ready) paintStoryFrame(context, sheet, previewFrame)
    else sheet.loaded.then(() => {
      if (active) paintStoryFrame(context, sheet, previewFrame)
    }).catch(() => {})
    return () => { active = false }
  }, [isPreview, motion, outfit, previewFrame, requestedClip, nativeWalk])

  useEffect(() => {
    if (isPreview) return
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
    let lastIdle

    if (preloadWalks && !reduce.matches) {
      const { facing: initialFacing, outfit: initialOutfit } = currentPose()
      const directions = nativeWalk && initialOutfit?.style !== 'academy' ? [initialFacing] : DIRECTIONS_DRAWN
      for (const direction of directions) storySheet(motion, `walk-${direction}`, initialOutfit, nativeWalk)
    }

    function show(frame, pose) {
      const resting = storySheet(motion, `rest-${pose.facing}`, pose.outfit, nativePlayer)
      const poseFrame = frame - poseStart
      let sheet = resting
      let index = poseFrame % STORY_FRAMES

      if (reduce.matches) {
        if (sheet.ready && (staticSheet !== sheet.image || staticFacing !== pose.facing)) {
          paintStoryFrame(context, sheet, 0)
          staticSheet = sheet.image
          staticFacing = pose.facing
        }
        return
      }

      staticSheet = undefined
      if (pose.walking) {
        const stride = storySheet(motion, `walk-${pose.facing}`, pose.outfit, nativePlayer)
        if (stride.ready) {
          sheet = stride
          index = (frame - walkStart) % STORY_FRAMES
        } else {
          walkStart = frame + 1
        }
      } else if (pose.action === SIGNATURE[motion] || pose.action === 'listen' || pose.action === 'wave') {
        const gesture = storySheet(motion, pose.action, pose.outfit)
        if (gesture.ready) {
          actionStart ??= frame
          const actionFrame = frame - actionStart
          if (actionFrame < STORY_FRAMES) {
            sheet = gesture
            index = actionFrame
          }
        }
      } else if (!nativePlayer && motion === 'player' && pose.facing === 'down' && poseFrame >= GLANCE_PERIOD) {
        const glanceFrame = poseFrame % GLANCE_PERIOD
        if (glanceFrame < STORY_FRAMES) {
          const glance = storySheet(motion, 'glance', pose.outfit)
          if (glance.ready) {
            sheet = glance
            index = glanceFrame
          }
        }
      }

      if (!sheet.ready) return
      if (sheet.crop && lastIdle === sheet.crop) return
      paintStoryFrame(context, sheet, index)
      lastIdle = sheet.crop
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        if (pose.walking && (!previousPose?.walking || pose.facing !== previousPose.facing)) walkStart = frame
        const changed = !previousPose || pose.facing !== previousPose.facing || pose.walking !== previousPose.walking ||
          pose.action !== previousPose.action || pose.cue !== previousPose.cue || pose.outfit !== previousPose.outfit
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
  }, [isPreview, motion, preloadWalks, nativeWalk, nativePlayer])

  return (
    <span className="character-figure story-actor" aria-hidden="true"
      data-motion={motion} data-action={action} data-facing={facing} data-walking={walking} data-outfit={outfit?.style}>
      <canvas ref={canvas} width={nativePlayer ? 480 : FRAME_WIDTH} height={nativePlayer ? 600 : FRAME_HEIGHT} />
    </span>
  )
}
