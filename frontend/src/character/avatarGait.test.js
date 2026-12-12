import assert from 'node:assert/strict'
import test from 'node:test'
import { FACING_VECTOR, STEP_LENGTH, walkingPose } from './avatarGait.js'

test('the planted foot holds its world position as the avatar advances', () => {
  for (const direction of [...Object.values(FACING_VECTOR), { x: .6, y: -.8 }]) {
    for (const [foot, startStep, endStep] of [['left', .15, .75], ['right', 1.15, 1.75]]) {
      const first = startStep * STEP_LENGTH
      const last = endStep * STEP_LENGTH
      const start = walkingPose(first, direction)[foot]
      const end = walkingPose(last, direction)[foot]
      assert.equal(start.lift, 0)
      assert.equal(end.lift, 0)
      assert(Math.abs(start.x + direction.x * first - end.x - direction.x * last) < 1e-12)
      assert(Math.abs(start.y + direction.y * first - end.y - direction.y * last) < 1e-12)
    }
  }
})

test('the swing knee leads the foot while the hair changes direction after the body', () => {
  const first = walkingPose(.5 * STEP_LENGTH, FACING_VECTOR.right)
  const second = walkingPose(1.5 * STEP_LENGTH, FACING_VECTOR.left)
  assert.equal(first.left.knee, 0)
  assert(first.right.knee > 0)
  assert(second.left.knee < 0)
  assert.equal(Math.abs(second.right.knee), 0)
  const contact = walkingPose(0, FACING_VECTOR.right)
  assert.equal(Math.abs(contact.swing), 0)
  assert(contact.hairSway < 0)
})

test('weight changes sides and each lifted foot returns smoothly to the ground', () => {
  const direction = FACING_VECTOR.down
  const first = walkingPose(.5 * STEP_LENGTH, direction)
  const second = walkingPose(1.5 * STEP_LENGTH, direction)
  assert(first.sway < 0 && second.sway > 0)
  assert(first.right.lift > 0 && second.left.lift > 0)
  const beforeContact = walkingPose(STEP_LENGTH - 1e-6, direction).right
  const atContact = walkingPose(STEP_LENGTH, direction).right
  assert(beforeContact.lift < 1e-5)
  assert.equal(atContact.lift, 0)
  assert(Math.abs(beforeContact.y - atContact.y) < 1e-5)
})
