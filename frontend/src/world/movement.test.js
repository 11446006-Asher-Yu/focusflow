import assert from 'node:assert/strict'
import test from 'node:test'
import { followCamera, nearbyScene, movementKey, residentPose, spawnAt, walk, walkable } from './movement.js'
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

test('the follow camera centers the player where possible and clamps to the map edges', () => {
  assert.deepEqual(followCamera({ x: 50, y: 50 }), { zoom: 2, left: -50, top: -50 })
  assert.deepEqual(followCamera({ x: 5, y: 95 }), { zoom: 2, left: 0, top: -100 })
  assert.deepEqual(followCamera({ x: 38, y: 61 }, true), { zoom: 1, left: 0, top: 0 })
})

test('resident motion pauses between footsteps and turns on walkable ground', () => {
  for (const scene of SCENES) {
    const frames = Array.from({ length: 95 }, (_, frame) => residentPose(scene, frame / 10))
    assert(frames.every(walkable))
    assert(frames.some((pose) => !pose.walking))
    assert.deepEqual(new Set(frames.filter((pose) => pose.walking).map((pose) => pose.facing)), new Set(['right', 'down', 'left', 'up']))
  }
})
