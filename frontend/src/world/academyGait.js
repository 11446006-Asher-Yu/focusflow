import { STORY_FRAMES } from './storyMotion.js'

export const ACADEMY_WIDTH = 480
export const ACADEMY_HEIGHT = 600
export const ACADEMY_FLOOR = 574
const NORMAL_STRIDE = .40
export const ACADEMY_DEPTH_STRIDE = .28
const TURN_RISE = 3
const smooth = (x) => x * x * (3 - 2 * x)
const wrap = (p) => ((p % 1) + 1) % 1

export function academyPhase(travel) {
  return wrap(travel / (2 * NORMAL_STRIDE) + .25)
}

export function academyDistance(previous, next, avatarSpan, mapHeightRatio) {
  const distance = Math.hypot(next.x - previous.x, (next.y - previous.y) * mapHeightRatio)
  return distance / Math.max(avatarSpan, 1)
}

export function academyFrame(phase) {
  return wrap(phase) * STORY_FRAMES
}

export function academyEase(frame, duration = 4) {
  return smooth(Math.max(0, Math.min(1, frame / duration)))
}

function footAt(phase, extent, weight) {
  const contact = phase < .5
  const travel = (phase % .5) * 2
  const transfer = .16 * travel + .84 * smooth(travel)
  const along = (contact ? .5 - travel : transfer - .5) * extent * weight
  const lift = contact ? 0 : Math.sin(Math.PI * travel) ** 2 * 48 * weight
  // Take the weight off the toe gradually, and bring the sole back to level before contact.
  const pitch = contact ? 0 : -Math.sin(2 * Math.PI * travel) * .38 * weight
  return { along, lift, pitch, contact }
}

export function academyGait(frame, weight = 1) {
  const phase = wrap(frame / STORY_FRAMES)
  const angle = phase * 2 * Math.PI
  return {
    feet: [footAt(phase, NORMAL_STRIDE * ACADEMY_WIDTH, weight),
      footAt(wrap(phase + .5), NORMAL_STRIDE * ACADEMY_WIDTH, weight)],
    sway: Math.sin(angle) * 6 * weight,
    rise: (1 - Math.cos(angle * 2)) * TURN_RISE * weight,
    swing: Math.cos(angle) * .28 * weight,
    lag: Math.sin(angle - Math.PI / 4) * .018 * weight,
  }
}
