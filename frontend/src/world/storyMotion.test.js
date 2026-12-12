import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DIRECTIONS_DRAWN, FRAME_COLUMNS, FRAME_HEIGHT, FRAME_ROWS, FRAME_WIDTH, SIGNATURE,
  STORY_FPS, STORY_FRAMES, framePosition, storyFrame,
} from './storyMotion.js'

test('24 frames are displayed per second on a 60 Hz screen', () => {
  const frames = new Set(Array.from({ length: 60 }, (_, index) => storyFrame(index * 1000 / 60)))
  assert.equal(STORY_FPS, 24)
  assert.equal(STORY_FRAMES, 24)
  assert.deepEqual([...frames], Array.from({ length: STORY_FRAMES }, (_, index) => index))
})

test('each actor motion has an atlas containing 24 individually addressable images', () => {
  assert.equal(FRAME_COLUMNS * FRAME_ROWS, STORY_FRAMES)
  const positions = Array.from({ length: STORY_FRAMES }, (_, index) => framePosition(index))
  assert.equal(new Set(positions.map(({ x, y }) => `${x},${y}`)).size, STORY_FRAMES)

  for (const [actor, action] of Object.entries(SIGNATURE)) {
    const variants = DIRECTIONS_DRAWN.flatMap((direction) => [`rest-${direction}`, `walk-${direction}`])
    const clips = [action, 'listen', ...variants, ...(actor === 'player' ? ['glance'] : [])]
    for (const clip of clips) {
      const file = readFileSync(new URL(`./actors/frames/${actor}-${clip}.webp`, import.meta.url))
      assert.equal(file.toString('ascii', 8, 16), 'WEBPVP8X')
      assert.equal(file.readUIntLE(24, 3) + 1, FRAME_COLUMNS * FRAME_WIDTH)
      assert.equal(file.readUIntLE(27, 3) + 1, FRAME_ROWS * FRAME_HEIGHT)
    }
  }
})
