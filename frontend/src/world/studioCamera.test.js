import assert from 'node:assert/strict'
import test from 'node:test'
import { clampStudioZoom, STUDIO_ASPECT, studioPan, studioZoomRange } from './studioCamera.js'

test('studio zoom fills a portrait phone by default and stays within range', () => {
  const phone = studioZoomRange({ width: 375, height: 812 }, true)
  assert.equal(phone.min, 1)
  assert(Math.abs(phone.initial * 375 / STUDIO_ASPECT - 812) < 1e-6)
  assert(Math.abs(phone.max - phone.initial * 1.5) < 1e-9)

  const desktop = studioZoomRange({ width: 1280, height: 800 }, false)
  assert.equal(desktop.initial, 1)
  assert.equal(desktop.max, 3)

  assert.equal(clampStudioZoom(undefined, desktop), 1)
  assert.equal(clampStudioZoom('x', desktop), 1)
  assert.equal(clampStudioZoom(.2, desktop), 1)
  assert.equal(clampStudioZoom(9, desktop), 3)
  assert.equal(clampStudioZoom(2, desktop), 2)
})

test('studio pan centers a small room and clamps a large one to its edges', () => {
  assert.equal(studioPan(800, 600, 10), 100)
  assert.equal(studioPan(400, 1200, 50), -400)
  assert.equal(studioPan(400, 1200, 0), 0)
  assert.equal(studioPan(400, 1200, 100), -800)
})
