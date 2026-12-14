import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeetWorld, polygon, rectangle } from './feetPhysics.js'
import { campusFeet, CAMPUS_FOREGROUND } from './campusGeometry.js'
import { CAMPUS_PLACES } from './campusPlaces.js'
import { SCENES } from './story.js'
import { freeFurniturePosition, placementIssue, studioFeet } from './studioGeometry.js'

test('feet sweep blocks thin furniture and slides along its side', () => {
  const world = createFeetWorld({ aspect: 1, boundary: polygon([[0,0],[100,0],[100,100],[0,100]]),
    obstacles: [{ id: 'wall', points: rectangle(50,80,.8,60) }], radius: 1 })
  const moved = world.slide({ x: 45, y: 40 }, { x: 20, y: 10 })
  assert(moved.x < 49 && moved.y > 49)
  assert(world.walkable(moved))
  assert(!world.clear({ x: 45, y: 40 }, { x: 60, y: 40 }))
})

test('routes reach exact targets without cutting a diagonal through an obstacle', () => {
  const world = createFeetWorld({ aspect: 1.6, boundary: polygon([[10,10],[90,10],[90,90],[10,90]]),
    obstacles: [{ id: 'desk', points: rectangle(50,65,10,30) }], radius: .8 })
  const from = { x: 35, y: 50 }, to = { x: 65.2, y: 50.3 }
  const route = world.route(from, to)
  assert(route.length > 1)
  assert.deepEqual(route.at(-1), to)
  let previous = from
  for (const point of route) { assert(world.clear(previous, point)); previous = point }
  assert.deepEqual(world.route(from, { x: 50, y: 50 }), [])
})

test('all new campus facilities and residents remain reachable from the entrance', () => {
  const start = SCENES[0].spawn
  for (const place of [...CAMPUS_PLACES, ...SCENES]) {
    assert(campusFeet.walkable(place.npc), place.id)
    assert(campusFeet.route(start, place.npc).length, place.id)
  }
  assert(!campusFeet.walkable({ x: 18, y: 58 }), 'noticeboard base is solid')
  assert(campusFeet.walkable({ x: 18, y: 49 }), 'noticeboard roof does not become an air wall')
  assert(!campusFeet.walkable({ x: 49, y: 51 }), 'display table is solid')
  assert(campusFeet.walkable({ x: 49, y: 67 }), 'plaza center remains open')
  assert(CAMPUS_FOREGROUND.some((layer) => layer.id === 'noticeboard' && layer.depth === 61))
})

test('studio floor follows perspective and a moved desk updates collision immediately', () => {
  const desk = { id: 'desk', kind: 'desk', x: 37, y: 63 }
  const before = studioFeet([desk]), after = studioFeet([{ ...desk, x: 68 }])
  assert(!before.walkable({ x: 37, y: 61 }))
  assert(after.walkable({ x: 37, y: 61 }))
  assert(!after.walkable({ x: 68, y: 61 }))
  assert(before.walkable({ x: 9, y: 82 }), 'floor beside the front side wall is usable')
  assert(!before.walkable({ x: 9, y: 50 }), 'side wall narrows the floor at the back')
  assert(before.walkable({ x: 50, y: 92 }), 'door step is reachable')
  assert(!before.walkable({ x: 25, y: 92 }), 'front flowerbed is not floor')
})

test('rugs and wall frames stay passable; solid furniture routes around their feet', () => {
  const world = studioFeet([{ id: 'rug', kind: 'rug', x: 50, y: 76 }, { id: 'frame', kind: 'frame', x: 40, y: 32 },
    { id: 'desk', kind: 'desk', x: 50, y: 70 }])
  assert(world.walkable({ x: 50, y: 76 }))
  const from = { x: 35, y: 68 }, to = { x: 65, y: 68 }
  const route = world.route(from, to)
  assert(route.length > 1)
  let previous = from
  for (const point of route) { assert(world.clear(previous, point)); previous = point }
})

test('placement protects door, floor and other furniture; repeated additions find free space', () => {
  const desk = { id: 'one', kind: 'desk', x: 37, y: 63 }
  assert(placementIssue([desk], { ...desk, id: 'two' }))
  assert(placementIssue([], { ...desk, x: 50, y: 87 }))
  assert(placementIssue([], { ...desk, x: 10, y: 49 }))
  const next = freeFurniturePosition([desk], { ...desk, id: 'two' })
  assert(next)
  assert.equal(placementIssue([desk], next), null)
})
