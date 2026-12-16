import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gradePlayerWalkFrame } from './playerWalkColor.js'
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

test('a 480 × 600 atlas keeps all 24 source rectangles on the native pixel grid', () => {
  const positions = Array.from({ length: STORY_FRAMES }, (_, index) => framePosition(index, 480, 600))
  assert.equal(new Set(positions.map(({ x, y }) => `${x},${y}`)).size, 24)
  assert.deepEqual(positions[0], { x: 0, y: 0 })
  assert.deepEqual(positions[6], { x: 0, y: 600 })
  assert.deepEqual(positions[23], { x: 2400, y: 1800 })
})

function assertAtlasSize(file, frameWidth = FRAME_WIDTH, frameHeight = FRAME_HEIGHT) {
  assert.equal(file.toString('ascii', 8, 12), 'WEBP')
  const chunk = file.toString('ascii', 12, 16)
  let width
  let height
  if (chunk === 'VP8L') {
    assert.equal(file[20], 0x2f)
    const packed = file.readUInt32LE(21)
    width = (packed & 0x3fff) + 1
    height = ((packed >>> 14) & 0x3fff) + 1
  } else {
    assert.equal(chunk, 'VP8X')
    width = file.readUIntLE(24, 3) + 1
    height = file.readUIntLE(27, 3) + 1
  }
  assert.equal(width, FRAME_COLUMNS * frameWidth)
  assert.equal(height, FRAME_ROWS * frameHeight)
}

test('native player walking atlases provide 480 × 600 frames in all four directions', () => {
  for (const facing of DIRECTIONS_DRAWN) {
    const path = `./actors/native-walks/player-walk-${facing}.webp`
    assertAtlasSize(readFileSync(new URL(path, import.meta.url)), 480, 600)
  }
})

test('the academy has 576 × 720 walk frames and 480 × 600 standing frames in all directions', () => {
  for (const direction of DIRECTIONS_DRAWN) {
    const asset = (motion) => readFileSync(new URL(`./actors/academy-sequences/academy-${motion}-${direction}.webp`, import.meta.url))
    assertAtlasSize(asset('walk'), 576, 720)
    assertAtlasSize(asset('rest'), 480, 600)
  }
  for (const expression of ['rest', 'warm', 'think', 'gesture']) {
    const path = `./dialogue-art/closeups/academy-${expression}.png`
    const png = readFileSync(new URL(path, import.meta.url))
    assert.equal(png.toString('ascii', 12, 16), 'IHDR', expression)
    assert.ok(png.readUInt32BE(16) >= 1024 && png.readUInt32BE(20) >= 1536, expression)
    assert.equal(png[25], 6, expression)
  }
})

test('the back view keeps matching hair exposure across the walk loop seam', () => {
  function frame(luma, index) {
    const pixels = new Uint8ClampedArray(2 * 4 * 600)
    const offset = 120 * 2 * 4
    pixels.set([luma, luma, luma, 255, 0, 0, 0, 0], offset)
    gradePlayerWalkFrame(pixels, 2, 600, 'up', index)
    return [...pixels.subarray(offset, offset + 8)]
  }
  assert.deepEqual(frame(81, 23), [75, 75, 75, 255, 0, 0, 0, 0])
  assert.deepEqual(frame(75, 0), frame(81, 23))
})

test('each actor motion has an atlas containing 24 individually addressable images', () => {
  assert.equal(FRAME_COLUMNS * FRAME_ROWS, STORY_FRAMES)
  const positions = Array.from({ length: STORY_FRAMES }, (_, index) => framePosition(index))
  assert.equal(new Set(positions.map(({ x, y }) => `${x},${y}`)).size, STORY_FRAMES)

  for (const [actor, action] of Object.entries(SIGNATURE)) {
    const variants = DIRECTIONS_DRAWN.flatMap((direction) => [`rest-${direction}`, `walk-${direction}`])
    const clips = [action, 'listen', ...variants, ...(actor === 'player' ? ['glance', 'wave'] : [])]
    for (const clip of clips) {
      const file = readFileSync(new URL(`./actors/frames/${actor}-${clip}.webp`, import.meta.url))
      assertAtlasSize(file)
    }
  }
})

test('the academy outfit has registered parts for every direction, gesture, and frame', () => {
  const variants = DIRECTIONS_DRAWN.flatMap((direction) => ['rest-' + direction, 'walk-' + direction])
  function readAsset(file) {
    return readFileSync(new URL('./actors/' + file, import.meta.url))
  }
  function assertLayerSize(file) {
    const png = readAsset(file)
    assert.equal(png.toString('ascii', 12, 16), 'IHDR')
    assert.equal(png.readUInt32BE(16), FRAME_COLUMNS * FRAME_WIDTH)
    assert.equal(png.readUInt32BE(20), FRAME_ROWS * FRAME_HEIGHT)
  }
  for (const clip of ['wave', 'reply', 'listen', ...variants]) {
    assertAtlasSize(readAsset('frames/academy-' + clip + '.webp'))
    assertLayerSize('layers/academy-' + clip + '.png')
    assertLayerSize('wearables/beret-' + clip + '.png')
    if (!clip.endsWith('-up')) assertLayerSize('wearables/glasses-' + clip + '.png')
  }
})
