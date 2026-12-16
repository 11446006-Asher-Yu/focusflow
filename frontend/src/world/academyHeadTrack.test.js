import assert from 'node:assert/strict'
import test from 'node:test'
import { HEAD_TRACKS, headTransform } from './academyHeadTrack.js'
import { DIRECTIONS_DRAWN, STORY_FRAMES } from './storyMotion.js'

const CLIPS = ['rest', 'walk'].flatMap((move) => DIRECTIONS_DRAWN.map((facing) => `${move}-${facing}`))

test('every academy map clip tracks the head on all of its frames', () => {
  assert.deepEqual(Object.keys(HEAD_TRACKS).sort(), [...CLIPS].sort())
  for (const clip of CLIPS) {
    const { frames, hat, glasses } = HEAD_TRACKS[clip]
    assert.equal(frames.length, STORY_FRAMES, clip)
    assert.ok(frames.every((frame) => frame.length === 4 && frame.every(Number.isFinite)), clip)
    assert.equal(hat.length, 4, clip)
    assert.equal(glasses?.length, clip.endsWith('-up') ? undefined : 4, clip)
  }
})

test('the hat and glasses move, scale and tilt around the tracked head', () => {
  for (const clip of CLIPS) {
    const { pivot: [x, y], frames } = HEAD_TRACKS[clip]
    frames.forEach(([dx, dy, scale, degrees], index) => {
      const [a, b, c, d, e, f] = headTransform(clip, index)
      assert.ok(Math.abs(a * x + c * y + e - (x + dx)) < 1e-9, `${clip} ${index}`)
      assert.ok(Math.abs(b * x + d * y + f - (y + dy)) < 1e-9, `${clip} ${index}`)
      assert.ok(Math.abs(Math.hypot(a, b) - scale) < 1e-9, `${clip} ${index}`)
      assert.ok(Math.abs(Math.atan2(b, a) * 180 / Math.PI - degrees) < 1e-9, `${clip} ${index}`)
    })
    assert.deepEqual(headTransform(clip, STORY_FRAMES), headTransform(clip, 0))
  }
})
