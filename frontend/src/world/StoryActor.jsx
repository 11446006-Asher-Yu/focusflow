import { useEffect, useEffectEvent, useRef } from 'react'
import { STEP_LENGTH, walkingPose } from '../character/avatarGait.js'
import junior from './actors/junior.png'
import librarian from './actors/librarian.png'
import player from './actors/player.png'
import teacher from './actors/teacher.png'
import { CELL_HEIGHT, CELL_WIDTH, STORY_FPS, storyFrame, storyPose, storyTrack } from './storyMotion.js'
import './story-actor.css'

const DRAWINGS = { junior, librarian, player, teacher }
const VIEW = { down: 0, right: 1, left: 1, up: 2 }
const BREATH_SECONDS = { junior: 3.1, librarian: 4.9, player: 4.2, teacher: 4.7 }
const SOLES = 231
const sheets = new Map()

function loadSheet(motion) {
  if (!sheets.has(motion)) {
    const image = new Image()
    image.src = DRAWINGS[motion]
    sheets.set(motion, image.decode().then(() => image).catch((error) => {
      sheets.delete(motion)
      throw error
    }))
  }
  return sheets.get(motion)
}

function paintCell(context, sheet, cell, alpha) {
  if (alpha <= 0) return
  context.globalAlpha = alpha
  context.drawImage(sheet, (cell % 3) * CELL_WIDTH, Math.floor(cell / 3) * CELL_HEIGHT,
    CELL_WIDTH, CELL_HEIGHT, 0, 0, CELL_WIDTH, CELL_HEIGHT)
}

export default function StoryActor({ motion, facing = 'down', walking = false, gait, action = 'rest', cue }) {
  const canvas = useRef(null)
  const currentPose = useEffectEvent(() => ({ facing, walking, gait, action, cue }))

  useEffect(() => {
    const context = canvas.current.getContext('2d')
    if (!context) return

    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let request
    let active = true
    let sheet
    let start
    let previousFrame = -1
    let previousPose
    let actionStart = 0

    function paint(frame, { facing, walking, gait, action }) {
      const column = VIEW[facing]
      const elapsed = frame / STORY_FPS
      const travel = walking && gait
      let poses = [column, column, 0]
      let rise = 0
      let stretch = 1

      if (!preference.matches && travel) {
        const stride = travel.stepLength ?? STEP_LENGTH
        const phase = (travel.distance / stride) % 1
        const separation = Math.abs(phase - .75)
        const cycleGap = Math.min(separation, 1 - separation)
        const passing = Math.min(1, Math.max(0, (.29 - cycleGap) / .08))
        poses = [3 + column, 6 + column, passing]
        rise = -walkingPose(travel.distance, travel.direction, stride).rise * CELL_HEIGHT * .37
      } else if (!preference.matches) {
        const glance = motion === 'player' && facing === 'down' && action === 'rest'
        const track = storyTrack(glance ? 'glance' : action)
        const actionFrame = frame - actionStart
        if (track) poses = storyPose(track, glance ? actionFrame % track.at(-1)[0] : actionFrame)
        stretch += Math.sin(elapsed * Math.PI * 2 / BREATH_SECONDS[motion]) * .007
        if (action === 'listen') {
          stretch -= Math.sin(Math.PI * Math.min(actionFrame / (STORY_FPS * 1.4), 1)) ** 4 * .018
        }
      }

      context.clearRect(0, 0, CELL_WIDTH, CELL_HEIGHT)
      context.save()
      if (facing === 'left') {
        context.translate(CELL_WIDTH, 0)
        context.scale(-1, 1)
      }
      context.translate(0, SOLES + rise)
      context.scale(1, stretch)
      context.translate(0, -SOLES)
      const [current, next, blend] = poses
      paintCell(context, sheet, current, 1 - blend)
      context.globalCompositeOperation = 'lighter'
      paintCell(context, sheet, next, blend)
      context.restore()
    }

    function tick(now) {
      start ??= now
      const frame = storyFrame(now - start)
      if (frame !== previousFrame) {
        const pose = currentPose()
        const changed = !previousPose || pose.facing !== previousPose.facing || pose.walking !== previousPose.walking ||
          pose.action !== previousPose.action || pose.cue !== previousPose.cue
        if (changed) actionStart = frame
        if (!preference.matches || changed) paint(frame, pose)
        previousFrame = frame
        previousPose = pose
      }
      request = requestAnimationFrame(tick)
    }

    function refreshPreference() { previousPose = undefined }

    preference.addEventListener('change', refreshPreference)
    loadSheet(motion).then((image) => {
      if (!active) return
      sheet = image
      request = requestAnimationFrame(tick)
    }).catch(() => {
      // The failed request is cleared from the cache so the next scene can retry.
    })

    return () => {
      active = false
      cancelAnimationFrame(request)
      preference.removeEventListener('change', refreshPreference)
    }
  }, [motion])

  return (
    <span className="character-figure story-actor" aria-hidden="true"
      data-motion={motion} data-action={action} data-facing={facing} data-walking={walking}>
      <canvas ref={canvas} width={CELL_WIDTH} height={CELL_HEIGHT} />
    </span>
  )
}
