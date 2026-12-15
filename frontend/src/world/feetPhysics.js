// Percent coordinates are converted to ground units before measuring a circular foot collider.
const EPSILON = 1e-8
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const finite = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)

export function pointInPolygon(point, polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function segmentsDistance(a, b, c, d) {
  if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0
    && Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPSILON
    && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPSILON) return 0
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b))
}

const edges = (polygon, test) => polygon.every((a, i) => test(a, polygon[(i + 1) % polygon.length]))
export const rectangle = (x, y, width, depth) => [
  { x: x - width / 2, y: y - depth }, { x: x + width / 2, y: y - depth },
  { x: x + width / 2, y }, { x: x - width / 2, y },
]
export const polygon = (points) => points.map(([x, y]) => ({ x, y }))
export function polygonsIntersect(a, b) {
  return a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a))
    || !edges(a, (p, q) => edges(b, (r, s) => segmentsDistance(p, q, r, s) > EPSILON))
}

export function createFeetWorld({ aspect, boundary, obstacles = [], radius = .65, grid = 1 }) {
  const ground = ({ x, y }) => ({ x, y: y / aspect })
  const bounds = boundary.map(ground)
  const blockers = obstacles.map((shape) => shape.points.map(ground))
  function walkable(point) {
    if (!finite(point)) return false
    const p = ground(point)
    return pointInPolygon(p, bounds) && edges(bounds, (a, b) => pointSegmentDistance(p, a, b) > radius)
      && blockers.every((shape) => !pointInPolygon(p, shape) && edges(shape, (a, b) => pointSegmentDistance(p, a, b) > radius))
  }
  function clear(from, to) {
    if (!walkable(from) || !walkable(to)) return false
    const a = ground(from), b = ground(to)
    return edges(bounds, (c, d) => segmentsDistance(a, b, c, d) > radius)
      && blockers.every((shape) => edges(shape, (c, d) => segmentsDistance(a, b, c, d) > radius))
  }
  function slide(from, delta) {
    let point = from
    // Substeps and swept segments also protect against a resumed tab tunnelling through thin objects.
    const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.y / aspect) / .3))
    const du = delta.x / steps, dv = delta.y / steps / aspect     // 換成等比例座標再轉角度
    for (let i = 0; i < steps; i++) {
      const before = point
      const x = { x: point.x + delta.x / steps, y: point.y }
      if (clear(point, x)) point = x
      const y = { x: point.x, y: point.y + delta.y / steps }
      if (clear(point, y)) point = y
      if (point.x !== before.x || point.y !== before.y) continue
      // 先用小步直直貼近牆（不會被推往旁邊）
      const close = [.5, .25, .125].map((k) => ({ x: point.x + delta.x / steps * k, y: point.y + delta.y / steps * k })).find((c) => clear(point, c))
      if (close) { point = close; continue }
      // 已經貼著牆還被擋：多半是斜的牆，試著偏一點角度沿著牆滑過去
      for (const turn of [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3]) {
        const scale = Math.cos(turn), c = Math.cos(turn), s = Math.sin(turn)
        const candidate = { x: point.x + (du * c - dv * s) * scale, y: point.y + (du * s + dv * c) * scale * aspect }
        if (clear(point, candidate)) { point = candidate; break }
      }
    }
    return { ...from, ...point }
  }
  function nearest(point) {
    if (walkable(point)) return point
    for (let ring = .75; ring < 145; ring += .75)
      for (let angle = 0; angle < 24; angle++) {
        const radians = angle * Math.PI / 12
        const candidate = { x: point.x + Math.cos(radians) * ring, y: point.y + Math.sin(radians) * ring * aspect }
        if (walkable(candidate)) return { ...point, ...candidate }
      }
    return null
  }
  function route(from, to) {
    if (!walkable(from) || !walkable(to)) return []
    if (clear(from, to)) return [to]
    const width = Math.ceil(100 / grid) + 1
    const key = (p) => Math.round(p.y / grid) * width + Math.round(p.x / grid)
    function anchor(p) {
      let result, gap = Infinity
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const candidate = { x: (Math.round(p.x / grid) + dx) * grid, y: (Math.round(p.y / grid) + dy) * grid }
        const next = distance(ground(p), ground(candidate))
        if (next < gap && clear(p, candidate)) { result = candidate; gap = next }
      }
      return result
    }
    const start = anchor(from), goal = anchor(to)
    if (!start || !goal) return []
    const queue = [{ point: start, cost: 0, parent: null }]
    const best = new Map([[key(start), 0]])
    const closed = new Set()
    while (queue.length) {
      let pick = 0, score = Infinity
      for (let i = 0; i < queue.length; i++) {
        const rank = queue[i].cost + distance(ground(queue[i].point), ground(goal))
        if (rank < score) { pick = i; score = rank }
      }
      const current = queue.splice(pick, 1)[0], id = key(current.point)
      if (closed.has(id)) continue
      if (id === key(goal)) {
        const path = [to]
        for (let step = current; step; step = step.parent) path.push(step.point)
        path.push(from)
        path.reverse()
        const result = []
        for (let i = 0; i < path.length - 1;) {
          let end = path.length - 1
          while (end > i + 1 && !clear(path[i], path[end])) end--
          result.push(path[end]); i = end
        }
        return result
      }
      closed.add(id)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const point = { x: current.point.x + dx * grid, y: current.point.y + dy * grid }
        const nextId = key(point)
        if (closed.has(nextId) || !clear(current.point, point)) continue
        const cost = current.cost + distance(ground(current.point), ground(point))
        if (best.has(nextId) && best.get(nextId) <= cost) continue
        best.set(nextId, cost)
        queue.push({ point, cost, parent: current })
      }
    }
    return []
  }
  return { walkable, clear, slide, nearest, route }
}
