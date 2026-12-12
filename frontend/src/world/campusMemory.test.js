import assert from 'node:assert/strict'
import test from 'node:test'
import { recallCampus, rememberCampus } from './campusMemory.js'

test('moving, following a story and watching a video retain each other’s progress', (t) => {
  const stored = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => stored.get(key),
    setItem: (key, value) => stored.set(key, value),
  } })
  const key = 'focusflow:campus:51:2'
  const position = { x: 47, y: 85, facing: 'up' }
  rememberCampus(key, { positionScene: 'plaza', position })
  rememberCampus(key, { videoTimes: { 7: 88 } })
  rememberCampus(key, { scene: 'plaza', step: 'rehearse', teachSession: 2 })
  assert.deepEqual(recallCampus(key), {
    positionScene: 'plaza', position, videoTimes: { 7: 88 }, scene: 'plaza', step: 'rehearse', teachSession: 2,
  })
  assert.deepEqual(recallCampus('focusflow:campus:51:9'), {})
  assert.deepEqual(recallCampus('focusflow:campus:52:2'), {})
})
