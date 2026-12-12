import assert from 'node:assert/strict'
import test from 'node:test'
import { STORY_FPS, storyFrame, storyPose, storyTrack } from './storyMotion.js'

test('a one-second playback window contains 24 character drawings on a 60 Hz display', () => {
  const frames = new Set(Array.from({ length: 60 }, (_, index) => storyFrame(index * 1000 / 60)))
  assert.equal(STORY_FPS, 24)
  assert.deepEqual([...frames], Array.from({ length: 24 }, (_, index) => index))
})

test('each actor uses its own timing and returns to the standing drawing', () => {
  const lengths = { reply: 48, wave: 54, explain: 72, read: 108 }
  for (const [action, duration] of Object.entries(lengths)) {
    const track = storyTrack(action)
    assert.equal(track.at(-1)[0], duration)
    assert.equal(storyPose(track, 0)[0], 0)
    const [current, next, blend] = storyPose(track, 3)
    assert.equal(current, 0)
    assert.equal(next, 9)
    assert(blend > 0 && blend < 1)
    const [, finalPose, finished] = storyPose(track, duration)
    assert.equal(finalPose, 0)
    assert.equal(finished, 1)
    assert.deepEqual(storyPose(track, duration + 1), [0, 0, 0])
  }
})
