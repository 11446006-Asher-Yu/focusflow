import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import { FRAME_COLUMNS, FRAME_ROWS, framePosition } from './storyMotion.js'
import accessoryUrl from '../character/academy-preview.png'

const atlases = import.meta.glob('./actors/academy-sequences/*.webp', { eager: true, import: 'default', query: '?url' })
const width = 480
const height = 600
const clips = new Map()
let accessories

async function loadImage(url) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

function decodeAtlas(url) {
  return (async () => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Academy animation is unavailable')
    const blob = await response.blob()
    const compact = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
    return await createImageBitmap(blob, compact ? {
      resizeWidth: width * FRAME_COLUMNS / 2,
      resizeHeight: height * FRAME_ROWS / 2,
      resizeQuality: 'high',
    } : {})
  })().catch(() => loadImage(url))
}

function loadAccessories() {
  accessories ??= loadImage(accessoryUrl).catch((error) => {
    accessories = undefined
    throw error
  })
  return accessories
}

const unit = (value) => Math.max(0, Math.min(1, value))

function tintFrame(context, coat, hair) {
  const frame = context.getImageData(0, 0, width, height)
  const { data } = frame
  for (let y = 46; y < 385; y++) for (let x = 88; x < 392; x++) {
    const index = (y * width + x) * 4
    if (!data[index + 3]) continue
    const r = data[index], g = data[index + 1], b = data[index + 2]
    const light = (r + g + b) / 3
    const warm = unit((r - b - 9) / 13)
    const base = unit((145 - light) / 36)
    const hairWeight = y < 315 ? warm * base : 0
    const coatWeight = y > 155 ? (1 - warm) * base * unit((385 - y) / 32) : 0
    for (let channel = 0; channel < 3; channel++) {
      data[index + channel] += hair[channel] * hairWeight + coat[channel] * coatWeight
    }
  }
  context.putImageData(frame, 0, 0)
}

function drawAccessories(context, image, outfit, facing, head) {
  if (outfit.glasses && facing !== 'up') {
    if (facing === 'down') context.drawImage(image, 906, 590, 384, 120, 198, head - 13, 84, 26)
    else if (facing === 'right') context.drawImage(image, 963, 590, 123, 120, 257, head - 13, 28, 26)
    else context.drawImage(image, 1107, 590, 126, 120, 195, head - 13, 28, 26)
  }
  if (outfit.hat) {
    const profile = facing === 'left' || facing === 'right'
    context.drawImage(image, 923, 180, 358, 212, profile ? 181 : 175, head - 98, profile ? 117 : 130, 73)
  }
}

export function academyMapSheet(clip, outfit) {
  const key = [clip, outfit.hat, outfit.glasses, outfit.coat, outfit.hair].join(':')
  const existing = clips.get(key)
  if (existing && (!existing.retryAt || existing.retryAt > Date.now())) return existing
  const url = atlases[`./actors/academy-sequences/academy-${clip}.webp`]
  const [, facing] = clip.split('-')
  const sheet = { width, height, ready: false }
  sheet.loaded = Promise.all([decodeAtlas(url), outfit.hat || outfit.glasses ? loadAccessories() : null]).then(([image, options]) => {
    const frameWidth = image.width / FRAME_COLUMNS
    const frameHeight = image.height / FRAME_ROWS
    const recolor = outfit.coat !== 'indigo' || outfit.hair !== 'auburn'
    sheet.paint = (context, frame) => {
      const { x, y } = framePosition(frame, frameWidth, frameHeight)
      context.drawImage(image, x, y, frameWidth, frameHeight, 0, 0, width, height)
      if (recolor) tintFrame(context, COAT_COLORS[outfit.coat].delta, HAIR_COLORS[outfit.hair].delta)
      if (options) drawAccessories(context, options, outfit, facing, 137)
    }
    sheet.ready = true
  })
  sheet.loaded.catch(() => { sheet.retryAt = Date.now() + 1500 })
  if (clips.size >= 8) clips.delete(clips.keys().next().value)
  clips.set(key, sheet)
  return sheet
}
