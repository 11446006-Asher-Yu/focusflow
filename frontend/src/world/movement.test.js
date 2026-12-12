import assert from 'node:assert/strict'
import test from 'node:test'
import { fitMapCamera, nearbyScene, movementKey, residentPose, spawnAt, walk, walkable } from './movement.js'
import { SCENES } from './story.js'

test('every map entrance and resident can be reached on the floor', () => {
  for (const scene of SCENES) {
    assert(walkable(scene.spawn), scene.id)
    assert(walkable(scene.npc), scene.id)
    assert.equal(nearbyScene(scene.spawn, SCENES)?.id, scene.id)
  }

  const reach = new Set()
  const checked = new Set()
  const points = [SCENES[0].spawn]
  for (let next = 0; next < points.length; next++) {
    const point = points[next]
    const key = `${point.x},${point.y}`
    if (checked.has(key) || !walkable(point)) continue
    checked.add(key)
    const near = nearbyScene(point, SCENES)
    if (near) reach.add(near.id)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      points.push({ x: point.x + dx, y: point.y + dy })
    }
  }
  assert.deepEqual(reach, new Set(SCENES.map(({ id }) => id)))
})

test('four directions change real coordinates and opposing keys cancel', () => {
  const point = spawnAt(SCENES[0])
  assert(walk(point, [movementKey('ArrowUp')], .05).y < point.y)
  assert(walk(point, [movementKey('s')], .05).y > point.y)
  assert(walk(point, [movementKey('A')], .05).x < point.x)
  assert(walk(point, [movementKey('ArrowRight')], .05).x > point.x)
  assert.equal(walk(point, ['left', 'right'], .05), point)
  assert.equal(walk(point, ['down', 'left'], .05).facing, 'left')
  assert.equal(movementKey('Tab'), undefined)
})

test('characters cannot cross buildings or jump past an obstacle after a stalled frame', () => {
  let point = spawnAt(SCENES[1])
  for (let i = 0; i < 200; i++) point = walk(point, ['up'], 5)
  assert(walkable(point))
  assert(point.y > 35)
  let right = spawnAt(SCENES[0])
  for (let i = 0; i < 200; i++) right = walk(right, ['right'], .05)
  assert(walkable(right))
  assert(right.x <= 95)
})

test('the follow camera fills portrait and wide viewports and clamps to the map edges', () => {
  const aspect = 1672 / 941
  for (const viewport of [{ width: 390, height: 844 }, { width: 1920, height: 900 }]) {
    const center = fitMapCamera({ x: 50, y: 50 }, viewport)
    const width = center.width * center.zoom
    const height = (center.width / aspect) * center.zoom
    assert(width >= viewport.width)
    assert(height >= viewport.height)
    assert(Math.abs(center.left - (viewport.width - width) / 2) < 1e-7)
    assert(Math.abs(center.top - (viewport.height - height) / 2) < 1e-7)

    const start = fitMapCamera({ x: 0, y: 0 }, viewport)
    assert.equal(start.left, 0)
    assert.equal(start.top, 0)
    const end = fitMapCamera({ x: 100, y: 100 }, viewport)
    assert.equal(end.left, viewport.width - width)
    assert.equal(end.top, viewport.height - height)
  }
})

test('the overview fits the entire illustration without stretching it', () => {
  const portrait = fitMapCamera({ x: 5, y: 95 }, { width: 390, height: 844 }, true)
  assert.equal(portrait.width, 390)
  assert.equal(portrait.zoom, 1)
  assert.equal(portrait.left, 0)
  assert(portrait.top > 0)

  const wide = fitMapCamera({ x: 95, y: 5 }, { width: 1920, height: 900 }, true)
  assert(wide.left > 0)
  assert.equal(wide.top, 0)
})

test('resident motion pauses between footsteps and turns on walkable ground', () => {
  for (const scene of SCENES) {
    const frames = Array.from({ length: 95 }, (_, frame) => residentPose(scene, frame / 10))
    assert(frames.every(walkable))
    assert(frames.some((pose) => !pose.walking))
    assert.deepEqual(new Set(frames.filter((pose) => pose.walking).map((pose) => pose.facing)), new Set(['right', 'down', 'left', 'up']))
  }
})
