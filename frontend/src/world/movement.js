import { avatarTravelPerSecond, WALK_CADENCE } from '../character/avatarGait.js'
import { STORY_FPS, STORY_FRAMES } from './storyMotion.js'

// Positions are percentages of the illustrated map. Distances compensate for its wide aspect ratio.
const ASPECT = 1672 / 941
const DEFAULT_AVATAR_SPAN = 4
export const DEFAULT_PACE = 'slow'
export const WALK_SPEEDS = { gentle: 8, slow: 11, normal: 15 }
const MAX_PLAYER_STEP_LENGTH = .58
const MIN_RESIDENT_WALK_SECONDS = (STORY_FRAMES + 2) / STORY_FPS

export const groundScale = (y) => .72 + .004 * y

export function avatarSpanOnMap(mapWidth, actorWidth, y) {
  if (!mapWidth || !actorWidth) return DEFAULT_AVATAR_SPAN
  return 100 * actorWidth * groundScale(y) / mapWidth
}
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

const DIRECTIONS = {
  up: { dx: 0, dy: -1 },
  left: { dx: -1, dy: 0 },
  down: { dx: 0, dy: 1 },
  right: { dx: 1, dy: 0 },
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

function stride(seconds, pace) {
  // Clamp each frame so a suspended tab cannot advance the player all at once.
  return WALK_SPEEDS[pace] * Math.min(Math.max(0, seconds), .05)
}

export function footfallsOnMap(distance, pace) {
  return distance / WALK_SPEEDS[pace] * WALK_CADENCE[pace]
}

export function playerGaitOnMap(travel, pace, avatarSpan) {
  if (!travel) return null
  const terrainStep = WALK_SPEEDS[pace] / WALK_CADENCE[pace]
  const stepLength = Math.min(MAX_PLAYER_STEP_LENGTH, terrainStep / avatarSpan)
  return { direction: travel.direction, stepLength, distance: travel.footfalls * stepLength }
}

export function walk(position, directions, seconds, pace = DEFAULT_PACE) {
  if (!directions.length) return position
  const { dx, dy } = directions.reduce((sum, direction) => ({
    dx: sum.dx + DIRECTIONS[direction].dx,
    dy: sum.dy + DIRECTIONS[direction].dy,
  }), { dx: 0, dy: 0 })
  if (!dx && !dy) return position
  const length = Math.hypot(dx, dy)
  let { x, y } = position
  const travel = stride(seconds, pace)
  const nextX = x + travel * dx / length
  const nextY = y + travel * ASPECT * dy / length
  if (walkable({ x: nextX, y })) x = nextX
  if (walkable({ x, y: nextY })) y = nextY
  const latest = directions.at(-1)
  const facing = (dx && DIRECTIONS[latest].dx) || (dy && DIRECTIONS[latest].dy) ? latest
    : dx ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')
  return { x, y, facing }
}

// 手機搖桿：依搖桿方向（螢幕座標，y 向下）以固定步速移動，面向取主要軸向
export function walkToward(position, vector, seconds, pace = DEFAULT_PACE) {
  const length = Math.hypot(vector?.x || 0, vector?.y || 0)
  if (!length) return position
  const travel = stride(seconds, pace)
  let { x, y } = position
  const nextX = x + travel * vector.x / length
  const nextY = y + travel * ASPECT * vector.y / length
  if (walkable({ x: nextX, y })) x = nextX
  if (walkable({ x, y: nextY })) y = nextY
  const facing = Math.abs(vector.x) > Math.abs(vector.y)
    ? (vector.x > 0 ? 'right' : 'left') : (vector.y > 0 ? 'down' : 'up')
  return { x, y, facing }
}

function segmentWalkable(from, to) {
  if (!walkable(from) || !walkable(to)) return false
  return OBSTACLES.every(({ x, y, rx, ry }) => {
    const startX = (from.x - x) / rx
    const startY = (from.y - y) / ry
    const dx = (to.x - from.x) / rx
    const dy = (to.y - from.y) / ry
    const lengthSquared = dx * dx + dy * dy
    // Find the point closest to the ellipse's center in its unit-circle coordinates.
    const projected = lengthSquared ? -(startX * dx + startY * dy) / lengthSquared : 0
    const t = Math.min(1, Math.max(0, projected))
    return (startX + t * dx) ** 2 + (startY + t * dy) ** 2 > 1
  })
}

const GRID_NEIGHBORS = [[0, -1], [-1, 0], [0, 1], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]
const gridKey = ({ x, y }) => y * 100 + x
const mapDistance = (a, b) => Math.hypot(a.x - b.x, (a.y - b.y) / ASPECT)

export function mapTravel(from, to) {
  const distance = mapDistance(from, to)
  return distance ? {
    distance,
    direction: { x: (to.x - from.x) / distance, y: (to.y - from.y) / (distance * ASPECT) },
  } : null
}

function gridAnchor(position) {
  const x = Math.round(position.x)
  const y = Math.round(position.y)
  return [{ x, y }, ...GRID_NEIGHBORS.map(([dx, dy]) => ({ x: x + dx, y: y + dy }))]
    .filter((point) => segmentWalkable(position, point))
    .sort((a, b) => mapDistance(position, a) - mapDistance(position, b))[0]
}

export function routeTo(position, destination) {
  if (!walkable(destination)) return []
  if (segmentWalkable(position, destination)) return [destination]
  const start = gridAnchor(position)
  const goal = gridAnchor(destination)
  if (!start || !goal) return []

  const queue = [{ point: start, parent: null }]
  const seen = new Set([gridKey(start)])
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    if (gridKey(current.point) === gridKey(goal)) {
      const path = [destination]
      for (let step = current; step; step = step.parent) path.push(step.point)
      path.reverse()

      // Keep only turning points that cannot be reached in a straight line.
      const waypoints = []
      let from = position
      for (let j = 0; j < path.length; j++) {
        if (j === path.length - 1 || !segmentWalkable(from, path[j + 1])) {
          waypoints.push(path[j])
          from = path[j]
        }
      }
      return waypoints
    }
    for (const [dx, dy] of GRID_NEIGHBORS) {
      const point = { x: current.point.x + dx, y: current.point.y + dy }
      const key = gridKey(point)
      if (seen.has(key) || !segmentWalkable(current.point, point)) continue
      seen.add(key)
      queue.push({ point, parent: current })
    }
  }
  return []
}

export function advanceTo(position, target, seconds, pace = DEFAULT_PACE) {
  const dx = target.x - position.x
  const dy = (target.y - position.y) / ASPECT
  const distance = Math.hypot(dx, dy)
  const travel = stride(seconds, pace)
  if (!distance || !travel) return position
  const ratio = travel / distance
  const facing = Math.abs(dx) >= Math.abs(dy)
    ? (dx > 0 ? 'right' : 'left')
    : (dy > 0 ? 'down' : 'up')
  if (ratio >= 1) return { ...target, facing }
  return { x: position.x + dx * ratio, y: position.y + (target.y - position.y) * ratio, facing }
}

export function pointOnMap({ x, y }, rect) {
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom || !rect.width || !rect.height) return null
  return { x: 100 * (x - rect.left) / rect.width, y: 100 * (y - rect.top) / rect.height }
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

// 地圖縮放：1 約可看到整張地圖，2 為預設，3 為預設的 1.5 倍
export const MAP_ZOOM = { min: 1, initial: 2, max: 3 }
export function clampZoom(value) {
  const zoom = Number(value)
  if (value == null || !Number.isFinite(zoom)) return MAP_ZOOM.initial
  return Math.min(MAP_ZOOM.max, Math.max(MAP_ZOOM.min, zoom))
}

// Fit the illustration to the viewport, then clamp the camera to its edges.
export function fitMapCamera({ x, y }, { width, height }, overview = false, followZoom = MAP_ZOOM.initial) {
  const fit = overview ? Math.min : Math.max
  const planeWidth = fit(width, height * ASPECT)
  const planeHeight = planeWidth / ASPECT
  const zoom = overview ? 1 : clampZoom(followZoom)
  const offset = (viewSize, planeSize, position) => {
    const size = planeSize * zoom
    if (size <= viewSize) return (viewSize - size) / 2
    return Math.min(0, Math.max(viewSize - size, viewSize / 2 - size * position / 100))
  }
  return { width: planeWidth, zoom, left: offset(width, planeWidth, x), top: offset(height, planeHeight, y) }
}

// Stops sit inside each resident's walkable corner of the campus.
const RESIDENTS = {
  junior: {
    pace: 'slow',
    stops: [
      { x: 0, y: 0, facing: 'down', hold: 3.8, action: 'wave' },
      { x: 2.9, y: 0, facing: 'right', hold: 1.25 },
      { x: 2.9, y: 3.2, facing: 'down', hold: .95 },
      { x: 0, y: 3.2, facing: 'left', hold: 1.3 },
    ],
  },
  teacher: {
    pace: 'gentle',
    stops: [
      { x: 0, y: 0, facing: 'down', hold: 4.4, action: 'explain' },
      { x: 2.3, y: 0, facing: 'right', hold: 1.65 },
      { x: 2.3, y: 2.5, facing: 'down', hold: 1.9 },
      { x: 0, y: 2.5, facing: 'left', hold: 1.3 },
    ],
  },
  librarian: {
    pace: 'gentle',
    stops: [
      { x: 0, y: 0, facing: 'down', hold: 5.2, action: 'read' },
      { x: 1.75, y: 0, facing: 'right', hold: 1.9 },
      { x: 1.75, y: 2.2, facing: 'down', hold: 1.8 },
      { x: 0, y: 2.2, facing: 'left', hold: 1.6 },
    ],
  },
}

export function residentPose(scene, seconds, phase = 0, avatarSpan = DEFAULT_AVATAR_SPAN) {
  const home = { ...scene.npc, facing: 'down', walking: false }
  const resident = RESIDENTS[scene.host]
  if (!resident) return home

  const { pace, stops } = resident
  const speed = avatarSpan * avatarTravelPerSecond(pace)
  const sections = stops.map((from, index) => {
    const to = stops[(index + 1) % stops.length]
    return { from, to, duration: from.hold + Math.max(MIN_RESIDENT_WALK_SECONDS, mapDistance(from, to) / speed) }
  })
  const duration = sections.reduce((total, section) => total + section.duration, 0)
  let time = (Math.max(0, seconds) + phase) % duration

  for (const { from, to, duration: sectionDuration } of sections) {
    if (time >= sectionDuration) {
      time -= sectionDuration
      continue
    }
    const start = { x: scene.npc.x + from.x, y: scene.npc.y + from.y }
    if (time <= from.hold) {
      return { ...start, facing: from.facing, walking: false, action: from.action }
    }
    const progress = (time - from.hold) / (sectionDuration - from.hold)
    const position = { x: start.x + (to.x - from.x) * progress, y: start.y + (to.y - from.y) * progress }
    const travel = mapTravel(start, position)
    if (!walkable(position) || !travel) return home
    const facing = to.x > from.x ? 'right' : to.x < from.x ? 'left' : to.y > from.y ? 'down' : 'up'
    return { ...position, facing, walking: true, travel }
  }
  return home
}
