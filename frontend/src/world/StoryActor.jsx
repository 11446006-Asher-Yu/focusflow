import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { DIRECTIONS_DRAWN, FRAME_HEIGHT, FRAME_WIDTH, SIGNATURE, STORY_FRAMES, previewClip, storyFrame } from './storyMotion.js'
import { paintStoryFrame, preloadNativeWalks, storySheet } from './storyFrames.js'
import { academyEase, academyFrame, academyPhase } from './academyGait.js'
import './story-actor.css'

const GLANCE_PERIOD = 8 * STORY_FRAMES

export default function StoryActor({
  motion, facing = 'down', walking = false, action = 'rest', cue, outfit, previewFrame, preloadWalks = false,
  nativeWalk = false, travel,
}) {
  const canvas = useRef(null)
  const isPreview = previewFrame !== undefined
  const nativePlayer = nativeWalk && motion === 'player'
  const academy = nativePlayer && outfit?.style === 'academy'
  const requestedClip = previewClip(facing, walking, action)
  const currentPose = useEffectEvent(() => ({ facing, walking, action, cue, outfit, distance: travel?.current }))
  const startWalk = useEffectEvent(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const sheet = storySheet(motion, `walk-${facing}`, outfit, nativeWalk)
    const context = canvas.current.getContext('2d')
    if (sheet.ready && context) paintStoryFrame(context, sheet, 0)
  })

  useLayoutEffect(() => {
    if (motion === 'player' && walking && !isPreview && !academy) startWalk()
  }, [motion, walking, facing, isPreview, academy])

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
    let gaitIndex = 6
    let gaitWeight = 0
    let settleFrom = 0
    let settleStart = 0
    let turnStart = -10

    if (preloadWalks && !reduce.matches) {
      const { facing: initialFacing, outfit: initialOutfit } = currentPose()
      if (nativePlayer && initialOutfit?.style !== 'academy') preloadNativeWalks(initialFacing)
      else if (nativePlayer) {
        const directions = [initialFacing, ...DIRECTIONS_DRAWN.filter((direction) => direction !== initialFacing)]
        directions.reduce((ready, direction) => ready.then(() =>
          storySheet(motion, `walk-${direction}`, initialOutfit, nativeWalk).loaded.catch(() => {})),
        Promise.resolve())
      } else for (const direction of DIRECTIONS_DRAWN) storySheet(motion, `walk-${direction}`, initialOutfit, nativeWalk)
    }

    function show(frame, pose) {
      const resting = storySheet(motion, `rest-${pose.facing}`, pose.outfit, nativePlayer)
      const poseFrame = frame - poseStart
      let sheet = resting
      let index = poseFrame % STORY_FRAMES

      if (reduce.matches) {
        const sprite = sheet.image ?? sheet
        if (sheet.ready && (staticSheet !== sprite || staticFacing !== pose.facing)) {
          paintStoryFrame(context, sheet, 0)
          staticSheet = sprite
          staticFacing = pose.facing
        }
        return
      }

      staticSheet = undefined
      if (academy) {
        if (pose.walking) {
          if (!previousPose?.walking) {
            walkStart = frame
            settleFrom = gaitWeight
          } else if (pose.facing !== previousPose.facing) turnStart = frame
          const stride = storySheet(motion, `walk-${pose.facing}`, pose.outfit, true)
          if (stride.ready) {
            sheet = stride
            gaitIndex = pose.distance === undefined
              ? (frame - walkStart + 6) % STORY_FRAMES
              : academyFrame(academyPhase(pose.distance))
            const turn = .68 + .32 * academyEase(frame - turnStart, 4)
            gaitWeight = (settleFrom + (1 - settleFrom) * academyEase(frame - walkStart + 1)) * turn
          }
        } else {
          if (previousPose?.walking) {
            settleStart = frame
            settleFrom = gaitWeight
          }
          gaitWeight = settleFrom * (1 - academyEase(frame - settleStart + 1))
        }
        if (sheet.ready) paintStoryFrame(context, sheet, gaitIndex, { weight: gaitWeight, idleFrame: frame })
        return
      }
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
      paintStoryFrame(context, sheet, index)
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        if (!academy && pose.walking && (!previousPose?.walking || pose.facing !== previousPose.facing)) walkStart = frame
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
  }, [isPreview, motion, preloadWalks, nativeWalk, nativePlayer, academy])

  return (
    <span className="character-figure story-actor" aria-hidden="true"
      data-motion={motion} data-action={action} data-facing={facing} data-walking={walking} data-outfit={outfit?.style}>
      <canvas ref={canvas} width={nativePlayer ? 480 : FRAME_WIDTH} height={nativePlayer ? 600 : FRAME_HEIGHT} />
    </span>
  )
}
