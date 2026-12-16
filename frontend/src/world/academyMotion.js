import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import { HEAD_TRACKS, headTransform } from './academyHeadTrack.js'
import { FRAME_COLUMNS, FRAME_ROWS, framePosition } from './storyMotion.js'
import accessoryUrl from '../character/academy-preview.png'

const atlases = import.meta.glob('./actors/academy-sequences/*.webp', { eager: true, import: 'default', query: '?url' })
export const ACADEMY_FRAME = { width: 576, height: 720 }
const { width, height } = ACADEMY_FRAME
const referenceScale = width / 480
const clips = new Map()
let accessories

async function loadImage(url) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

function decodeAtlas(url, walking) {
  return (async () => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Academy animation is unavailable')
    const blob = await response.blob()
    const compact = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches
    const compactWidth = walking ? 384 : 240
    const compactHeight = walking ? 480 : 300
    return await createImageBitmap(blob, compact ? {
      resizeWidth: compactWidth * FRAME_COLUMNS,
      resizeHeight: compactHeight * FRAME_ROWS,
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
  for (let y = Math.ceil(46 * referenceScale); y < 385 * referenceScale; y++) {
    const referenceY = y / referenceScale
    for (let x = Math.ceil(88 * referenceScale); x < 392 * referenceScale; x++) {
      const index = (y * width + x) * 4
      if (!data[index + 3]) continue
      const r = data[index], g = data[index + 1], b = data[index + 2]
      const light = (r + g + b) / 3
      const warm = unit((r - b - 9) / 13)
      const base = unit((145 - light) / 36)
      const hairWeight = referenceY < 315 ? warm * base : 0
      const coatWeight = referenceY > 155 ? (1 - warm) * base * unit((385 - referenceY) / 32) : 0
      for (let channel = 0; channel < 3; channel++) {
        data[index + channel] += hair[channel] * hairWeight + coat[channel] * coatWeight
      }
    }
  }
  context.putImageData(frame, 0, 0)
}

const HAT_ART = [923, 180, 358, 212]
const GLASSES_ART = { down: [906, 590, 384, 120], right: [963, 590, 123, 120], left: [1107, 590, 126, 120] }

function drawAccessories(context, image, outfit, clip, frame) {
  const { hat, glasses } = HEAD_TRACKS[clip]
  context.save()
  context.scale(referenceScale, referenceScale)
  context.transform(...headTransform(clip, frame))
  context.imageSmoothingQuality = 'high'
  if (outfit.glasses && glasses) context.drawImage(image, ...GLASSES_ART[clip.split('-')[1]], ...glasses)
  if (outfit.hat) context.drawImage(image, ...HAT_ART, ...hat)
  context.restore()
}

export function academyMapSheet(clip, outfit) {
  const key = [clip, outfit.hat, outfit.glasses, outfit.coat, outfit.hair].join(':')
  const existing = clips.get(key)
  if (existing && (!existing.retryAt || existing.retryAt > Date.now())) return existing
  const url = atlases[`./actors/academy-sequences/academy-${clip}.webp`]
  const sheet = { width, height, ready: false }
  const walking = clip.startsWith('walk-')
  sheet.loaded = Promise.all([decodeAtlas(url, walking), outfit.hat || outfit.glasses ? loadAccessories() : null]).then(([image, options]) => {
    const frameWidth = image.width / FRAME_COLUMNS
    const frameHeight = image.height / FRAME_ROWS
    const recolor = outfit.coat !== 'indigo' || outfit.hair !== 'auburn'
    sheet.paint = (context, frame) => {
      const { x, y } = framePosition(frame, frameWidth, frameHeight)
      context.imageSmoothingQuality = 'high'
      context.drawImage(image, x, y, frameWidth, frameHeight, 0, 0, width, height)
      if (recolor) tintFrame(context, COAT_COLORS[outfit.coat].delta, HAIR_COLORS[outfit.hair].delta)
      if (options) drawAccessories(context, options, outfit, clip, frame)
    }
    sheet.ready = true
  })
  sheet.loaded.catch(() => { sheet.retryAt = Date.now() + 1500 })
  if (clips.size >= 8) clips.delete(clips.keys().next().value)
  clips.set(key, sheet)
  return sheet
}
