// Positions are percentages of the illustrated map. Distances compensate for its wide aspect ratio.
const ASPECT = 1672 / 941
const SPEED = 19
const LIMITS = { left: 5, right: 95, top: 29, bottom: 96 }
const OBSTACLES = [
  { x: 16, y: 22, rx: 25, ry: 15 },
  { x: 84, y: 25, rx: 20, ry: 19 },
  { x: 44, y: 45, rx: 6.4, ry: 8.8 },
  { x: 87, y: 61, rx: 9, ry: 14 },
  { x: 8, y: 78, rx: 9, ry: 19 },
  { x: 89, y: 89, rx: 9, ry: 17 },
  { x: 0, y: 61, rx: 9, ry: 12 },
  { x: 48, y: 65, rx: 7, ry: 7.5 },
]
const TALK_DISTANCE = 7.4

export const DIRECTIONS = {
  up: { dx: 0, dy: -1, label: '向上走', arrow: '↑' },
  left: { dx: -1, dy: 0, label: '向左走', arrow: '←' },
  down: { dx: 0, dy: 1, label: '向下走', arrow: '↓' },
  right: { dx: 1, dy: 0, label: '向右走', arrow: '→' },
}

const MOVE_KEYS = {
  ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down',
  ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right',
}

export function movementKey(key) {
  return Object.hasOwn(MOVE_KEYS, key) ? MOVE_KEYS[key] : undefined
}

export function walkable({ x, y }) {
  return x >= LIMITS.left && x <= LIMITS.right && y >= LIMITS.top && y <= LIMITS.bottom
    && OBSTACLES.every(({ x: cx, y: cy, rx, ry }) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1)
}

export function walk(position, directions, seconds) {
  if (!directions.length) return position
  const { dx, dy } = directions.reduce((sum, direction) => ({
    dx: sum.dx + DIRECTIONS[direction].dx,
    dy: sum.dy + DIRECTIONS[direction].dy,
  }), { dx: 0, dy: 0 })
  if (!dx && !dy) return position
  const length = Math.hypot(dx, dy)
  let { x, y } = position
  // Limit the displacement per frame so a stalled tab cannot move through a building.
  const travel = SPEED * Math.min(Math.max(0, seconds), .05)
  const nextX = x + travel * dx / length
  const nextY = y + travel * ASPECT * dy / length
  if (walkable({ x: nextX, y })) x = nextX
  if (walkable({ x, y: nextY })) y = nextY
  const latest = directions.at(-1)
  const facing = (dx && DIRECTIONS[latest].dx) || (dy && DIRECTIONS[latest].dy) ? latest
    : dx ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')
  return { x, y, facing }
}

export function nearbyScene(position, scenes) {
  let nearest
  let closest = TALK_DISTANCE
  for (const scene of scenes) {
    const distance = Math.hypot(scene.npc.x - position.x, (scene.npc.y - position.y) / ASPECT)
    if (distance <= closest) {
      nearest = scene
      closest = distance
    }
  }
  return nearest
}

export function spawnAt(scene) {
  return { ...scene.spawn, facing: 'up' }
}

// Fit the illustration to the viewport, then clamp the camera to its edges.
export function fitMapCamera({ x, y }, { width, height }, overview = false) {
  const fit = overview ? Math.min : Math.max
  const planeWidth = fit(width, height * ASPECT)
  const planeHeight = planeWidth / ASPECT
  const zoom = overview ? 1 : 2
  const offset = (viewSize, planeSize, position) => {
    const size = planeSize * zoom
    if (size <= viewSize) return (viewSize - size) / 2
    return Math.min(0, Math.max(viewSize - size, viewSize / 2 - size * position / 100))
  }
  return { width: planeWidth, zoom, left: offset(width, planeWidth, x), top: offset(height, planeHeight, y) }
}

// A resident waits at each corner before turning, and keeps all footsteps on the terrain.
const RESIDENT_PATH = [
  { x: 0, y: 0, facing: 'down' },
  { x: 2.9, y: 0, facing: 'right' },
  { x: 2.9, y: 3.8, facing: 'down' },
  { x: 0, y: 3.8, facing: 'left' },
  { x: 0, y: 0, facing: 'up' },
]
const RESIDENT_PAUSE = 1.45
const RESIDENT_WALK = .85

export function residentPose(scene, seconds, phase = 0) {
  const section = RESIDENT_PAUSE + RESIDENT_WALK
  const duration = section * (RESIDENT_PATH.length - 1)
  const time = (Math.max(0, seconds) + phase) % duration
  const index = Math.floor(time / section)
  const progress = Math.max(0, (time % section - RESIDENT_PAUSE) / RESIDENT_WALK)
  const from = RESIDENT_PATH[index]
  const to = RESIDENT_PATH[index + 1]
  const target = {
    x: scene.npc.x + from.x + (to.x - from.x) * progress,
    y: scene.npc.y + from.y + (to.y - from.y) * progress,
    facing: progress > 0 ? to.facing : from.facing,
    walking: progress > 0,
  }
  return walkable(target) ? target : { ...scene.npc, facing: 'down', walking: false }
}
