export const STORY_FPS = 24
export const CELL_WIDTH = 192
export const CELL_HEIGHT = 240

const STAND = 0

// Each pair gives the frame number and full-body drawing used at that time.
const TRACKS = {
  reply: [[0, STAND], [6, 9], [11, 9], [18, 10], [28, 10], [36, 11], [42, 11], [48, STAND]],
  wave: [[0, STAND], [7, 9], [13, 9], [20, 10], [34, 10], [41, 11], [47, 11], [54, STAND]],
  explain: [[0, STAND], [10, 9], [20, 9], [29, 10], [41, 10], [50, 11], [62, 11], [72, STAND]],
  read: [[0, STAND], [12, 9], [25, 9], [36, 10], [59, 10], [68, 11], [92, 11], [108, STAND]],
  glance: [[0, STAND], [145, STAND], [155, 9], [170, 9], [180, STAND], [204, STAND]],
}

export function storyFrame(milliseconds) {
  return Math.floor(milliseconds * STORY_FPS / 1000)
}

export function storyTrack(action) {
  return TRACKS[action]
}

export function storyPose(track, frame) {
  for (let index = 1; index < track.length; index += 1) {
    const [end, next] = track[index]
    if (frame > end) continue
    const [start, current] = track[index - 1]
    const ratio = (frame - start) / (end - start)
    return current === next ? [current, next, 0] : [current, next, ratio * ratio * (3 - 2 * ratio)]
  }
  return [STAND, STAND, 0]
}
