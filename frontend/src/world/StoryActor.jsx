import { STEP_LENGTH, walkingPose } from '../character/avatarGait.js'
import junior from './actors/junior.png'
import librarian from './actors/librarian.png'
import player from './actors/player.png'
import teacher from './actors/teacher.png'
import './story-actor.css'

const DRAWINGS = { junior, librarian, player, teacher }
const VIEW = { down: 0, right: 1, left: 1, up: 2 }

// Each action has its own timing for anticipation, the main pose, and recovery.
const ACTIONS = {
  reply: { seconds: 1.9, poses: [[8, 23], [25, 65], [69, 89]] },
  wave: { seconds: 2.25, poses: [[7, 22], [24, 67], [69, 87]] },
  explain: { seconds: 2.9, poses: [[6, 26], [28, 66], [68, 88]] },
  read: { seconds: 4.4, poses: [[4, 21], [23, 55], [57, 88]] },
  glance: { seconds: 8.4, poses: [[72, 84]] },
}

function frameStyle(column, row) {
  return { '--frame-x': `${column * 50}%`, '--frame-y': `${row * 100 / 3}%` }
}

function opacityCurve(start, end, fade, base = false) {
  const off = base ? 1 : 0
  const on = 1 - off
  return `linear(${off} 0%, ${off} ${start - fade}%, ${on} ${start}%, ${on} ${end}%, ${off} ${end + fade}%, ${off} 100%)`
}

export default function StoryActor({ motion, facing = 'down', walking = false, gait, action = 'rest' }) {
  const column = VIEW[facing]
  const distance = gait?.distance ?? 0
  const stride = gait?.stepLength ?? STEP_LENGTH
  const phase = (distance / stride) % 1
  const separation = Math.abs(phase - .75)
  const cycleGap = Math.min(separation, 1 - separation)
  const passingOpacity = Math.min(1, Math.max(0, (.29 - cycleGap) / .08))
  const lift = walking && gait ? walkingPose(distance, gait.direction, stride).rise : 0
  const glance = motion === 'player' && action === 'rest' && facing === 'down' && !walking
  const gesture = walking ? undefined : ACTIONS[glance ? 'glance' : action]
  const fade = gesture ? 4 / gesture.seconds : 0
  const sheet = DRAWINGS[motion]

  return (
    <span className="character-figure story-actor" aria-hidden="true"
      data-motion={motion} data-action={action} data-facing={facing} data-walking={walking}
      style={{
        '--actor-sheet': `url("${sheet}")`,
        '--stand-x': `${column * 50}%`,
        '--stride-lift': `${-lift * 33}%`,
        '--gesture-duration': `${gesture?.seconds ?? 0}s`,
        '--gesture-repeat': glance ? 'infinite' : 1,
      }}>
      <span className="story-actor-art">
        <span className="story-actor-frame story-actor-base"
          style={{
            ...frameStyle(column, 0),
            '--frame-opacity': gesture ? opacityCurve(gesture.poses[0][0], gesture.poses.at(-1)[1], fade, true) : undefined,
          }} />
        {walking && <>
          <span className="story-actor-frame story-actor-step" style={{ ...frameStyle(column, 1), opacity: 1 - passingOpacity }} />
          <span className="story-actor-frame story-actor-step" style={{ ...frameStyle(column, 2), opacity: passingOpacity }} />
        </>}
        {gesture?.poses.map(([start, end], index) => (
          <span className="story-actor-frame story-actor-gesture" key={index}
            style={{ ...frameStyle(index, 3), '--frame-opacity': opacityCurve(start, end, fade) }} />
        ))}
      </span>
    </span>
  )
}
