import assert from 'node:assert/strict'
import test from 'node:test'
import { academyDistance, academyEase, academyFrame, academyGait, academyPhase, ACADEMY_WIDTH } from './academyGait.js'

test('the support boot stays planted when the map position advances', () => {
  const start = { x: 40, y: 81, facing: 'right' }
  const end = { x: 41, y: 81, facing: 'right' }
  const travelled = academyDistance(start, end, 10, .63)
  const oldFoot = academyGait(academyFrame(academyPhase(0))).feet[0]
  const newFoot = academyGait(academyFrame(academyPhase(travelled))).feet[0]
  assert.equal(oldFoot.contact && newFoot.contact, true)
  assert.ok(Math.abs(oldFoot.along - newFoot.along - travelled * ACADEMY_WIDTH) < 1e-8)
})

test('step poses alternate, and the first frame matches the end of the cycle', () => {
  const frontFoot = academyGait(0).feet[0]
  assert.equal(frontFoot.contact, true)
  assert.equal(academyGait(12).feet[0].contact, false)
  assert.deepEqual(academyGait(0), academyGait(24))
  for (let frame = 0; frame < 24; frame++) {
    assert.ok(academyGait(frame).feet.some((foot) => foot.contact && foot.lift === 0))
  }
})

test('settling reduces stride to standing without switching drawings', () => {
  const full = academyGait(8)
  const half = academyGait(8, 1 - academyEase(2))
  const done = academyGait(8, 1 - academyEase(4))
  assert.equal(half.feet[0].along, full.feet[0].along / 2)
  assert.ok(done.feet.every((foot) => foot.along === 0 && foot.lift === 0 && foot.pitch === 0))
})
