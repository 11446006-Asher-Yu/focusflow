import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import { STORY_FRAMES } from './storyMotion.js'
import wardrobeUrl from '../character/academy-preview.png'
import idleUrl from './actors/academy-idle.png'
import sideUrl from './actors/academy-walk-side.png'
import verticalUrl from './actors/academy-walk-vertical.png'

const width = 480
const height = 600
const floor = 586
const idleCells = { down: 0, right: 1, up: 2, left: 3 }
const images = new Map()
const sheets = new Map()
const clamp = (value) => Math.max(0, Math.min(1, value))

function loadArt(url) {
  if (!images.has(url)) {
    const image = new Image()
    image.src = url
    images.set(url, image.decode().then(() => image, (error) => {
      images.delete(url)
      throw error
    }))
  }
  return images.get(url)
}

function surface(w = width, h = height) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d', { willReadFrequently: true })
}

// Locate each illustration within its isolated quadrant and register it by the head and foot line.
function locateArtwork(image, cell) {
  const w = Math.floor(image.width / 2)
  const h = Math.floor(image.height / 2)
  const sx = (cell % 2) * w
  const sy = Math.floor(cell / 2) * h
  const context = surface(w, h)
  context.drawImage(image, sx, sy, w, h, 0, 0, w, h)
  const { data } = context.getImageData(0, 0, w, h)
  const rows = findRows(data, w, h)
  const occupied = rows.filter(Boolean)
  const top = rows.findIndex(Boolean)
  const bottom = rows.lastIndexOf(occupied.at(-1))
  const left = Math.min(...occupied.map((row) => row[0])) - 3
  const right = Math.max(...occupied.map((row) => row[1])) + 3
  const head = rows[top + Math.round((bottom - top) * .12)]
  return { source: [sx + left, sy + top - 3, right - left + 1, bottom - top + 7], headX: (head[0] + head[1]) / 2 - left }
}

function findRows(data, w, h) {
  return Array.from({ length: h }, (_, y) => {
    let start = 0
    let end = w - 1
    const row = y * w * 4
    while (start <= end && data[row + start * 4 + 3] <= 36) start++
    while (end > start && data[row + end * 4 + 3] <= 36) end--
    if (start > end) return null
    // The widest hole distinguishes the two boots without breaking a trouser leg into pieces.
    let gap = 0, gapStart = 0, between = null
    if (y > h * .68) for (let x = start; x <= end; x++) {
      if (data[row + x * 4 + 3] <= 36) {
        if (!gap) gapStart = x
        gap++
      } else {
        if (gap > 8 && (!between || gap > between[1] - between[0])) between = [gapStart, x]
        gap = 0
      }
    }
    return between ? [start, end, ...between] : [start, end]
  })
}

function tintAndMatch(context, outfit, targets) {
  const pixels = context.getImageData(0, 0, width, height)
  const { data } = pixels
  const samples = [[], [], []]
  function material(r, g, b, y) {
    if (y < 159 && r > 142 && r - g > 18 && g - b > 8) return 2
    if (y < 308 && r - b > 17 && (r + g + b) / 3 < 144) return 0
    if (y > 161 && y < 360 && r - b < 13 && (r + g + b) / 3 < 120) return 1
    return -1
  }
  for (let y = 55; y < 360; y += 2) for (let x = 126; x < 354; x += 2) {
    const p = (y * width + x) * 4
    if (data[p + 3] < 240) continue
    const part = material(data[p], data[p + 1], data[p + 2], y)
    if (part >= 0) samples[part].push((data[p] + data[p + 1] + data[p + 2]) / 3)
  }
  const medians = samples.map((values) => values.sort((a, b) => a - b).at(Math.floor(values.length / 2)))
  const shifts = medians.map((value, part) => Number.isFinite(targets?.[part]) && Number.isFinite(value)
    ? Math.max(-18, Math.min(18, targets[part] - value)) : 0)
  const colors = [HAIR_COLORS[outfit.hair].delta, COAT_COLORS[outfit.coat].delta, [0, 0, 0]]
  for (let y = 46; y < 385; y++) for (let x = 108; x < 372; x++) {
    const p = (y * width + x) * 4
    if (!data[p + 3]) continue
    const r = data[p], g = data[p + 1], b = data[p + 2]
    const value = (r + g + b) / 3
    const warm = clamp((r - b - 9) / 12)
    const skin = y < 162 ? clamp((r - 130) / 24) * clamp((r - g - 11) / 9) : 0
    const hair = y < 308 ? warm * clamp((153 - value) / 23) * (1 - skin) : 0
    const coat = y > 155 ? (1 - warm) * clamp((129 - value) / 23) * clamp((385 - y) / 30) : 0
    for (let channel = 0; channel < 3; channel++) {
      data[p + channel] += hair * (shifts[0] + colors[0][channel])
        + coat * (shifts[1] + colors[1][channel]) + skin * shifts[2]
    }
  }
  context.putImageData(pixels, 0, 0)
  return medians
}

function makePose(image, cell, direction, outfit, wardrobe, targets, mirror = false) {
  const context = surface()
  const { source, headX } = locateArtwork(image, cell)
  const scale = 533 / source[3]
  context.save()
  if (mirror) {
    context.translate(width, 0)
    context.scale(-1, 1)
  }
  context.drawImage(image, ...source, width / 2 - headX * scale, floor - 533, source[2] * scale, 533)
  context.restore()
  if (!targets && (direction === 'left' || direction === 'right')) {
    // Place the far boot behind the planted near boot, at the same floor height.
    const toe = surface()
    toe.drawImage(context.canvas, 0, 527, width, 59, direction === 'left' ? -13 : 13, 527, width, 59)
    context.globalCompositeOperation = 'destination-over'
    context.drawImage(toe.canvas, 0, 0)
    context.globalCompositeOperation = 'source-over'
  }
  const medians = tintAndMatch(context, outfit, targets)
  if (outfit.glasses && direction === 'down') context.drawImage(wardrobe, 906, 590, 384, 120, 198, 109, 84, 26)
  if (outfit.glasses && direction === 'right') context.drawImage(wardrobe, 963, 590, 123, 120, 253, 109, 28, 26)
  if (outfit.glasses && direction === 'left') context.drawImage(wardrobe, 1107, 590, 126, 120, 197, 109, 28, 26)
  if (outfit.hat) {
    const profile = direction === 'left' || direction === 'right'
    context.drawImage(wardrobe, 923, 180, 358, 212, profile ? 181 : 175, 20, profile ? 117 : 130, 73)
  }
  const { data } = context.getImageData(0, 0, width, height)
  return { image: context.canvas, data, rows: findRows(data, width, height), medians }
}

function mapSample(x, left, span, sourceLeft, sourceRight) {
  return Math.round(sourceLeft + clamp((x - left) / Math.max(1, span)) * (sourceRight - sourceLeft))
}

// Match the contours before transitioning between the original poses. Keep one
// silhouette at a time so a moving hand or boot cannot leave a transparent trail.
function tween(context, buffer, first, second, mix, bob) {
  const data = buffer.data
  data.fill(0)
  for (let y = 12; y < floor + 1; y++) {
    const sy = Math.min(height - 1, Math.round(y + bob * (floor - y) / height))
    const a = first.rows[sy]
    const b = second.rows[sy]
    const useFirst = mix < .5
    if (!(useFirst ? a : b)) continue
    const from = a ?? b
    const to = b ?? a
    const start = Math.round(from[0] + (to[0] - from[0]) * mix)
    const end = Math.round(from[1] + (to[1] - from[1]) * mix)
    const split = from.length === 4 && to.length === 4
    const gapLeft = split ? from[2] + (to[2] - from[2]) * mix : end
    const gapRight = split ? from[3] + (to[3] - from[3]) * mix : end
    for (let x = start; x <= end; x++) {
      if (split && x >= gapLeft && x < gapRight) continue
      const near = !split || x < gapLeft
      const left = near ? start : gapRight
      const right = near ? gapLeft : end
      const ax = mapSample(x, left, right - left, from[near ? 0 : 3], from[near && split ? 2 : 1])
      const bx = mapSample(x, left, right - left, to[near ? 0 : 3], to[near && split ? 2 : 1])
      const ai = (sy * width + ax) * 4
      const bi = (sy * width + bx) * 4
      const primary = useFirst ? first.data : second.data
      const other = useFirst ? second.data : first.data
      const primaryPixel = useFirst ? ai : bi
      const otherPixel = useFirst ? bi : ai
      const alpha = primary[primaryPixel + 3]
      if (!alpha) continue
      const pi = (y * width + x) * 4
      data[pi + 3] = alpha
      const difference = Math.abs(primary[primaryPixel] - other[otherPixel])
        + Math.abs(primary[primaryPixel + 1] - other[otherPixel + 1]) + Math.abs(primary[primaryPixel + 2] - other[otherPixel + 2])
      const weight = other[otherPixel + 3] / 255 * (useFirst ? mix : 1 - mix) * clamp((90 - difference) / 55)
      for (let c = 0; c < 3; c++) data[pi + c] = primary[primaryPixel + c] + (other[otherPixel + c] - primary[primaryPixel + c]) * weight
    }
  }
  context.putImageData(buffer, 0, 0)
}

function walkingPainter(poses) {
  const buffer = new ImageData(width, height)
  return (context, frame) => {
    const phase = (frame % STORY_FRAMES) / (STORY_FRAMES / poses.length)
    const index = Math.floor(phase)
    const mix = phase - index
    const bob = 5 * Math.sin(phase * Math.PI)
    tween(context, buffer, poses[index], poses[(index + 1) % poses.length], mix, bob)
  }
}

export function academyMapSheet(clip, outfit) {
  const key = [clip, outfit.hat, outfit.glasses, outfit.coat, outfit.hair].join(':')
  if (sheets.has(key)) return sheets.get(key)
  const [motion, direction] = clip.split('-')
  const side = direction === 'left' || direction === 'right'
  const atlas = motion === 'rest' ? idleUrl : side ? sideUrl : verticalUrl
  const sheet = { ready: false, width, height }
  sheet.loaded = Promise.all([loadArt(idleUrl), loadArt(atlas), loadArt(wardrobeUrl)]).then(([idle, walk, wardrobe]) => {
    const stand = makePose(idle, idleCells[direction], direction, outfit, wardrobe)
    if (motion === 'rest') {
      sheet.paint = (context, frame) => {
        const phase = frame / STORY_FRAMES * 2 * Math.PI
        const motionHeight = height + 5 * Math.sin(phase)
        const sway = .003 * Math.cos(phase)
        context.save()
        context.transform(1, 0, sway, 1, -floor * sway, 0)
        context.drawImage(stand.image, 0, floor * (1 - motionHeight / height), width, motionHeight)
        context.restore()
      }
    } else {
      const pose = (cell) => makePose(walk, cell, direction, outfit, wardrobe, stand.medians,
        direction === 'left' || (direction === 'up' && cell === 3))
      const first = direction === 'down' ? 0 : 2
      const poses = side ? [0, 1, 2, 3].map(pose) : [pose(first), stand, pose(first + 1), stand]
      sheet.paint = walkingPainter(poses)
    }
    sheet.ready = true
  })
  sheet.loaded.catch(() => {
    if (sheets.get(key) === sheet) sheets.delete(key)
  })
  if (sheets.size >= 12) sheets.delete(sheets.keys().next().value)
  sheets.set(key, sheet)
  return sheet
}
