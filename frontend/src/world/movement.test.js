import assert from 'node:assert/strict'
import test from 'node:test'
import { walkingPose, WALK_CADENCE } from '../character/avatarGait.js'
import {
  advanceTo, avatarSpanOnMap, clampZoom, fitMapCamera, footfallsOnMap, keepPersonalSpace, MAP_ZOOM, movementKey, nearbyScene,
  PERSONAL_SPACE, playerGaitOnMap, residentMayStep,
  pointOnMap, residentPose, routeTo, spawnAt, walk, walkable, walkToward, WALK_SPEEDS,
} from './movement.js'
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
  assert(point.y > 25)
  let right = spawnAt(SCENES[0])
  for (let i = 0; i < 200; i++) right = walk(right, ['right'], .05)
  assert(walkable(right))
  assert(right.x < 99)
})

test('a tap takes the direct route when clear and routes around an obstacle when needed', () => {
  const start = { x: 40, y: 50, facing: 'right' }
  const nearby = { x: 42, y: 50 }
  assert.deepEqual(routeTo(start, nearby), [nearby])

  const destination = { x: 59, y: 50 }
  const path = routeTo(start, destination)
  assert(path.length > 1)
  assert.deepEqual(path.at(-1), destination)
  let position = start
  for (const waypoint of path) {
    for (let step = 0; step < 400; step++) {
      position = advanceTo(position, waypoint, .025)
      assert(walkable(position))
      if (position.x === waypoint.x && position.y === waypoint.y) break
    }
    assert.equal(position.x, waypoint.x)
    assert.equal(position.y, waypoint.y)
  }
  assert.deepEqual(routeTo(start, { x: 49, y: 51 }), [])
})

test('each pace applies to both click-to-walk and keyboard movement', () => {
  const start = { x: 48, y: 88, facing: 'right' }
  const target = { x: 60, y: 88 }
  const gentle = advanceTo(start, target, .05, 'gentle')
  const slow = advanceTo(start, target, .05)
  const normal = advanceTo(start, target, .05, 'normal')
  assert(gentle.x < slow.x && slow.x < normal.x)
  assert.deepEqual(slow, walk(start, ['right'], .05))
  assert.deepEqual(advanceTo(start, { x: 48.1, y: 88 }, .05), { x: 48.1, y: 88, facing: 'right' })
})

test('player travel speed and footfall cadence stay independent at different viewport sizes', () => {
  const start = spawnAt(SCENES[0])
  for (const [width, height, actorWidth] of [[390, 844, 35], [1280, 720, 56]]) {
    const camera = fitMapCamera(start, { width, height })
    const span = avatarSpanOnMap(camera.width, actorWidth, start.y)
    for (const [pace, cadence] of Object.entries(WALK_CADENCE)) {
      const next = walk(start, ['right'], .04, pace)
      const distance = next.x - start.x
      const footfalls = footfallsOnMap(distance, pace)
      assert(Math.abs(distance / .04 - WALK_SPEEDS[pace]) < 1e-10)
      assert(Math.abs(footfalls / .04 - cadence) < 1e-10)
      const pointed = advanceTo(start, { x: start.x + 10, y: start.y }, .04, pace)
      assert(Math.abs(next.x - pointed.x) < 1e-9 && Math.abs(next.y - pointed.y) < 1e-9)
      assert.equal(next.facing, pointed.facing)

      const gait = playerGaitOnMap({ footfalls, direction: { x: 1, y: 0 } }, pace, span)
      assert(Math.abs(gait.distance / gait.stepLength - footfalls) < 1e-10)
      assert(gait.stepLength <= .58)
      assert(Number.isFinite(walkingPose(gait.distance, gait.direction, gait.stepLength).left.x))
    }
  }
})

test('screen clicks use the transformed illustration coordinates and ignore letterboxing', () => {
  const illustration = { left: -120, right: 680, top: 80, bottom: 530, width: 800, height: 450 }
  assert.deepEqual(pointOnMap({ x: 280, y: 305 }, illustration), { x: 50, y: 50 })
  assert.equal(pointOnMap({ x: 280, y: 60 }, illustration), null)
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
    const frames = Array.from({ length: 520 }, (_, frame) => residentPose(scene, frame / 24))
    assert(frames.every(walkable), scene.id)
    const expectedAction = { junior: 'wave', teacher: 'explain', librarian: 'read' }[scene.host]
    const standing = frames.filter((pose) => !pose.walking)
    assert.deepEqual(new Set(standing.map((pose) => pose.action).filter(Boolean)), new Set([expectedAction]))
    const walking = frames.filter((pose) => pose.walking)
    assert.deepEqual(new Set(walking.map((pose) => pose.facing)), new Set(['right', 'down', 'left', 'up']))
    assert(walking.every((pose) => !pose.action && pose.travel.distance > 0), scene.id)
  }
})

test('short resident routes have time for a complete 24-frame walk in every direction', () => {
  for (const scene of SCENES) {
    const runs = new Map()
    let direction
    let length = 0
    for (let frame = 0; frame < 720; frame += 1) {
      const pose = residentPose(scene, frame / 24, 0, 12)
      const next = pose.walking ? pose.facing : undefined
      length = direction === next ? length + 1 : 1
      direction = next
      if (direction) runs.set(direction, Math.max(length, runs.get(direction) ?? 0))
    }
    for (const facing of ['up', 'down', 'left', 'right']) {
      assert(runs.get(facing) >= 24, scene.host + ': ' + facing)
    }
  }
})

test('joystick moves toward its direction at walking speed and faces the main axis', () => {
  const point = spawnAt(SCENES[0])
  const right = walkToward(point, { x: 40, y: 0 }, .05)
  assert(right.x > point.x)
  assert.equal(right.facing, 'right')
  assert.equal(walkToward(point, { x: 3, y: 0 }, .05).x, right.x)   // 推多推少同速
  const upLeft = walkToward(point, { x: -10, y: -30 }, .05)
  assert(upLeft.y < point.y && upLeft.x < point.x)
  assert.equal(upLeft.facing, 'up')
  assert.equal(walkToward(point, null, .05), point)
  assert.equal(walkToward(point, { x: 0, y: 0 }, .05), point)
})

test('map zoom stays within its range and still fills and clamps the viewport', () => {
  assert.equal(clampZoom(undefined), MAP_ZOOM.initial)
  assert.equal(clampZoom('abc'), MAP_ZOOM.initial)
  assert.equal(clampZoom(0.2), MAP_ZOOM.min)
  assert.equal(clampZoom(9), MAP_ZOOM.max)
  assert.equal(clampZoom(2.4), 2.4)
  const viewport = { width: 390, height: 844 }
  assert.equal(fitMapCamera({ x: 50, y: 50 }, viewport).zoom, MAP_ZOOM.initial)
  for (const zoom of [MAP_ZOOM.min, 2.5, MAP_ZOOM.max, 7]) {
    const camera = fitMapCamera({ x: 100, y: 100 }, viewport, false, zoom)
    const width = camera.width * camera.zoom
    assert(camera.zoom <= MAP_ZOOM.max)
    assert(width >= viewport.width)
    assert(Math.abs(camera.left - (viewport.width - width)) < 1e-7)
  }
})

test('the player stops beside a resident instead of standing on them, and can still talk or walk away', () => {
  const npc = { x: 50, y: 50 }
  const outside = { x: 50 - PERSONAL_SPACE - .1, y: 50, facing: 'right' }
  const blocked = keepPersonalSpace(outside, { x: 49, y: 50, facing: 'right' }, [npc])
  assert.equal(blocked.x, outside.x)
  const inside = { x: 49.5, y: 50, facing: 'left' }
  assert.equal(keepPersonalSpace(inside, { x: 49, y: 50, facing: 'left' }, [npc]).x, 49)
  assert.equal(nearbyScene(outside, [{ id: 'npc', npc }])?.id, 'npc')
})

test('walking into a resident at an angle slides around them; a head-on route steps aside', () => {
  const npc = { x: 50, y: 70 }
  const from = { x: 50 - PERSONAL_SPACE - .05, y: 69, facing: 'right' }
  const slid = keepPersonalSpace(from, { x: from.x + .5, y: 68.4, facing: 'right' }, [npc])
  assert.notDeepEqual([slid.x, slid.y], [from.x, from.y])
  const gap = (p) => Math.hypot(p.x - npc.x, (p.y - npc.y) / (1672 / 941))
  assert(gap(slid) >= PERSONAL_SPACE - 1e-6)
  const ahead = { x: 50 - PERSONAL_SPACE - .05, y: 70, facing: 'right' }
  const stepped = keepPersonalSpace(ahead, { x: ahead.x + .4, y: 70, facing: 'right' }, [npc], undefined, { detour: true })
  assert(Math.abs(stepped.y - 70) > .05)
  assert(gap(stepped) >= PERSONAL_SPACE - 1e-6)
})

test('a resident waits instead of walking through the player', () => {
  const player = { x: 50, y: 70 }
  assert.equal(residentMayStep({ x: 49, y: 70 }, { x: 49.2, y: 70 }, player), false)
  assert.equal(residentMayStep({ x: 49, y: 70 }, { x: 48.8, y: 70 }, player), true)
  assert.equal(residentMayStep({ x: 40, y: 70 }, { x: 40.2, y: 70 }, player), true)
})
