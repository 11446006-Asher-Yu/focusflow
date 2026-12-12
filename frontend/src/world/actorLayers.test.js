import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTOR_PARTS, composeActorLayers } from './actorLayers.js'

test('layering preserves each pixel of the original, including a transparent edge', () => {
  const rgba = new Uint8ClampedArray([91, 58, 42, 247, 185, 73, 58, 161, 217, 146, 69, 255, 0, 0, 0, 0])
  const labels = new Uint8ClampedArray([1, 0, 0, 255, 6, 0, 0, 255, 3, 0, 0, 255, 0, 0, 0, 255])
  assert.deepEqual(composeActorLayers(rgba, labels), rgba)
  for (const palette of ['indigo', 'moss']) {
    const recolored = composeActorLayers(rgba, labels, palette)
    assert.deepEqual(recolored.slice(0, 4), rgba.slice(0, 4))
    assert.notDeepEqual(recolored.slice(4, 7), rgba.slice(4, 7))
    assert.deepEqual(recolored.slice(7), rgba.slice(7))
  }
})

test('a missing part cannot silently hide a visible pixel', () => {
  const visible = new Uint8ClampedArray([30, 40, 50, 255])
  assert.throws(() => composeActorLayers(visible, new Uint8ClampedArray([ACTOR_PARTS.length+1, 0, 0, 255])), /Missing actor layer/)
})
