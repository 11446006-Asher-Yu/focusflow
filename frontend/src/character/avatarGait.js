const STEP = .23
const CYCLE = STEP * 2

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
    ? STEP * (.5 - progress)
    : STEP * (progress * progress * (3 - 2 * progress) - .5)
  const lift = planted ? 0 : Math.sin(Math.PI * progress) * .055
  return { x: along * direction.x, y: along * direction.y - lift, lift }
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
  }
}

export function walkingStyle(pose) {
  const length = (value) => `${(value * 100).toFixed(3)}cqw`
  return {
    '--left-foot-x': length(pose.left.x),
    '--left-foot-y': length(pose.left.y),
    '--right-foot-x': length(pose.right.x),
    '--right-foot-y': length(pose.right.y),
    '--left-foot-lift': length(pose.left.lift),
    '--right-foot-lift': length(pose.right.lift),
    '--body-x': length(pose.sway),
    '--body-y': length(-pose.rise),
    '--arm-swing': `${pose.swing.toFixed(2)}deg`,
  }
}
