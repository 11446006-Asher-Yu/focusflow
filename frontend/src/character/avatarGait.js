export const STEP_LENGTH = .32
const CYCLE = STEP_LENGTH * 2

// Target footfalls per second for the three walking speeds.
export const WALK_CADENCE = { gentle: 1.7, slow: 2.2, normal: 2.8 }

export function avatarTravelPerSecond(pace) {
  return WALK_CADENCE[pace] * STEP_LENGTH
}

export const FACING_VECTOR = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
}

function footAt(phase, direction) {
  const planted = phase < .5
  const progress = (phase % .5) * 2
  const along = planted
    ? STEP_LENGTH * (.5 - progress)
    : STEP_LENGTH * (progress * progress * (3 - 2 * progress) - .5)
  const lift = planted ? 0 : Math.sin(Math.PI * progress) * .055
  return { x: along * direction.x, y: along * direction.y - lift, lift, knee: lift * direction.x * .7 }
}

export function walkingPose(distance, direction) {
  // Distance and offsets are measured in avatar widths. During stance the foot
  // moves backward at exactly the rate the character advances on the terrain.
  const phase = (distance % CYCLE) / CYCLE
  const weight = -Math.sin(phase * 2 * Math.PI)
  const rise = Math.sin(phase * 2 * Math.PI) ** 2
  return {
    left: footAt(phase, direction),
    right: footAt((phase + .5) % 1, direction),
    sway: weight * .023,
    rise: rise * .025,
    swing: weight * 11,
    hairSway: Math.sin(phase * 2 * Math.PI - Math.PI / 3) * 3.3,
  }
}

export function walkingStyle(pose) {
  const length = (value) => `${(value * 100).toFixed(3)}cqw`
  return {
    '--left-foot-x': length(pose.left.x),
    '--left-foot-y': length(pose.left.y),
    '--right-foot-x': length(pose.right.x),
    '--right-foot-y': length(pose.right.y),
    '--left-knee-bend': length(pose.left.knee),
    '--right-knee-bend': length(pose.right.knee),
    '--body-x': length(pose.sway),
    '--body-y': length(-pose.rise),
    '--arm-swing': `${pose.swing.toFixed(2)}deg`,
    '--hair-sway': `${pose.hairSway.toFixed(2)}deg`,
  }
}
