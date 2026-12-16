import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { ACADEMY_FRAME } from './academyMotion.js'
import { DIRECTIONS_DRAWN, FRAME_HEIGHT, FRAME_WIDTH, SIGNATURE, STORY_FRAMES, previewClip, storyFrame } from './storyMotion.js'
import { paintStoryFrame, preloadNativeWalks, storySheet } from './storyFrames.js'
import './story-actor.css'

const GLANCE_PERIOD = 8 * STORY_FRAMES
const SETTLE_FRAMES = 9
const smooth = (t) => t * t * (3 - 2 * t)

function captureAcademyHair(context, facing) {
  const { width, height } = context.canvas
  const top = Math.round(height * .235)
  const bottom = Math.round(height * .615)
  const image = context.getImageData(0, top, width, bottom - top)
  const { data } = image
  const half = width / 2
  for (let y = 0; y < image.height; y++) {
    const vertical = Math.min(1, y / 19, (image.height - y) / 26)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (!data[i + 3]) continue
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const outward = facing === 'right' ? half - x : facing === 'left' ? x - half : Math.abs(x - half)
      const side = Math.max(0, Math.min(1, (outward - width * .055) / 26))
      const brown = Math.max(0, Math.min(1, (r - g - 9) / 12, (r - b - 12) / 15, (165 - r) / 27))
      data[i + 3] *= side * vertical * brown
    }
  }
  const hair = document.createElement('canvas')
  hair.width = width
  hair.height = bottom - top
  hair.getContext('2d').putImageData(image, 0, 0)
  return { hair, top }
}

function paintSettlingHair(context, { hair, top }, elapsed) {
  const { width, height } = context.canvas
  const weight = smooth(elapsed / SETTLE_FRAMES)
  const inset = width * .22 * weight
  const drop = height * .018 * weight
  context.save()
  // The standing body stays opaque. Only the trailing locks slide in behind it.
  context.globalCompositeOperation = 'destination-over'
  context.globalAlpha = 1 - weight
  context.drawImage(hair, inset, top + drop, width - 2 * inset, hair.height)
  context.restore()
}

export default function StoryActor({
  motion, facing = 'down', walking = false, action = 'rest', cue, outfit, previewFrame, preloadWalks = false,
  nativeWalk = false,
}) {
  const canvas = useRef(null)
  const isPreview = previewFrame !== undefined
  const nativePlayer = nativeWalk && motion === 'player'
  const academy = nativePlayer && outfit?.style === 'academy'
  const width = academy ? ACADEMY_FRAME.width : nativePlayer ? 480 : FRAME_WIDTH
  const height = academy ? ACADEMY_FRAME.height : nativePlayer ? 600 : FRAME_HEIGHT
  const requestedClip = previewClip(facing, walking, action)
  const currentPose = useEffectEvent(() => ({ facing, walking, action, cue, outfit }))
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
    let settle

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
        settle = undefined
        const sprite = sheet.image ?? sheet
        if (sheet.ready && (staticSheet !== sprite || staticFacing !== pose.facing)) {
          paintStoryFrame(context, sheet, 0)
          staticSheet = sprite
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
      paintStoryFrame(context, sheet, index)
      if (settle && sheet === resting && poseFrame < SETTLE_FRAMES) {
        paintSettlingHair(context, settle, poseFrame)
        return
      }
      settle = undefined
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        if (pose.walking && (!previousPose?.walking || (!academy && pose.facing !== previousPose.facing))) walkStart = frame
        const changed = !previousPose || pose.facing !== previousPose.facing || pose.walking !== previousPose.walking ||
          pose.action !== previousPose.action || pose.cue !== previousPose.cue || pose.outfit !== previousPose.outfit
        if (changed) {
          if (academy && previousPose?.walking && !pose.walking && previousPose.facing === pose.facing &&
              previousPose.outfit === pose.outfit && !reduce.matches) {
            settle = captureAcademyHair(context, pose.facing)
          } else {
            settle = undefined
          }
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
      <canvas ref={canvas} width={width} height={height} />
    </span>
  )
}
