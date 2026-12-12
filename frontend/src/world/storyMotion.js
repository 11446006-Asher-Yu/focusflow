export const STORY_FPS = 24
export const STORY_FRAMES = 24
export const FRAME_COLUMNS = 6
export const FRAME_ROWS = 4
export const FRAME_WIDTH = 120
export const FRAME_HEIGHT = 150

export const SIGNATURE = { player: 'reply', junior: 'wave', teacher: 'explain', librarian: 'read' }
export const DIRECTIONS_DRAWN = ['down', 'right', 'up', 'left']

export function storyFrame(milliseconds) {
  return Math.floor(milliseconds * STORY_FPS / 1000)
}

export function previewClip(facing, walking, action) {
  if (walking) return `walk-${facing}`
  return action === 'wave' ? 'wave' : `rest-${facing}`
}

export function framePosition(index) {
  return {
    x: (index % FRAME_COLUMNS) * FRAME_WIDTH,
    y: Math.floor(index / FRAME_COLUMNS) * FRAME_HEIGHT,
  }
}
