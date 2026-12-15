import { ACADEMY_PARTS, actorPixelLayers, composeActorLayers } from './actorLayers.js'
import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import juniorWaveMask from './actors/layers/junior-wave.png'
import playerIdleArt from './actors/player-idle.png'
import { FRAME_COLUMNS, FRAME_ROWS, framePosition } from './storyMotion.js'
import { playerWalkColor } from './playerWalkColor.js'

const sheets = import.meta.glob('./actors/frames/*.webp', { eager: true, import: 'default', query: '?url' })
const nativeWalks = import.meta.glob('./actors/native-walks/*.webp', { eager: true, import: 'default', query: '?url' })
const partMaps = import.meta.glob('./actors/layers/academy-*.png', { eager: true, import: 'default', query: '?url' })
const wearables = import.meta.glob('./actors/wearables/*.png', { eager: true, import: 'default', query: '?url' })
const images = new Map()
const nativeImages = new Map()
const waveSheets = new Map()
const wardrobeSheets = new Map()
const idlePoses = {
  down: [248, 21, 181, 558],
  right: [760, 19, 168, 561],
  up: [253, 675, 181, 561],
  left: [754, 674, 183, 560],
}

function cachedImage(url, cache = images) {
  if (!cache.has(url)) {
    const image = new Image()
    const asset = { image, ready: false }
    image.src = url
    asset.loaded = image.decode()
    asset.loaded.then(() => { asset.ready = true }, () => {})
    cache.set(url, asset)
  }
  return cache.get(url)
}

function nativeWalk(clip) {
  const url = nativeWalks[`./actors/native-walks/player-${clip}.webp`]
  if (!url) return null
  const cached = nativeImages.get(url)
  if (cached) {
    nativeImages.delete(url)
    nativeImages.set(url, cached)
    return cached
  }
  // A decoded atlas uses about 26 MB. Retain the two most recently used directions.
  if (nativeImages.size >= 2) nativeImages.delete(nativeImages.keys().next().value)
  const direction = clip.slice('walk-'.length)
  const sheet = { ready: false }
  sheet.loaded = gradeWalkInBackground(url, direction).then((image) => {
    sheet.image = image
    sheet.ready = true
  }).catch(async () => {
    const fallback = cachedImage(url)
    await fallback.loaded
    sheet.image = fallback.image
    sheet.color = playerWalkColor[direction]
    sheet.ready = true
  })
  sheet.loaded.catch(() => {})
  nativeImages.set(url, sheet)
  return sheet
}

function gradeWalkInBackground(url, direction) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./playerWalkColor.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      worker.terminate()
      if (data.error) reject(new Error(data.error))
      else resolve(data)
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message))
    }
    worker.postMessage({ url: new URL(url, window.location.href).href, direction })
  })
}

export function authoredStorySheet(motion, clip) {
  return cachedImage(sheets[`./actors/frames/${motion}-${clip}.webp`])
}

function imagePixels(image, context) {
  context.clearRect(0, 0, image.width, image.height)
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height).data
}

function compositeWhenReady(source, dependencies, compose) {
  const result = { image: document.createElement('canvas'), ready: false }
  result.loaded = Promise.all([source, ...dependencies].map((asset) => asset.loaded)).then(() => {
    const { width, height } = source.image
    if (dependencies.some(({ image }) => image.width !== width || image.height !== height)) {
      throw new Error('Actor artwork and its registered layer have different dimensions.')
    }
    result.image.width = width
    result.image.height = height
    compose(result.image, width, height)
    result.ready = true
  })
  result.loaded.catch(() => {})
  return result
}

export function layeredJuniorWave(palette = 'original') {
  if (!waveSheets.has(palette)) {
    const source = authoredStorySheet('junior', 'wave')
    const mask = cachedImage(juniorWaveMask)
    waveSheets.set(palette, compositeWhenReady(source, [mask], (canvas, width, height) => {
      const context = canvas.getContext('2d', { willReadFrequently: true })
      const artwork = imagePixels(source.image, context)
      const labels = imagePixels(mask.image, context)
      const composed = composeActorLayers(artwork, labels, palette)
      context.putImageData(new ImageData(composed, width, height), 0, 0)
    }))
  }
  return waveSheets.get(palette)
}

function tintLayer(layer, difference) {
  if (!difference.some(Boolean)) return
  for (let pixel = 0; pixel < layer.length; pixel += 4) {
    if (!layer[pixel + 3]) continue
    const light = (layer[pixel] + layer[pixel + 1] + layer[pixel + 2]) / 3
    const strength = Math.min(1, light / 70)
    for (let channel = 0; channel < 3; channel += 1) {
      layer[pixel + channel] += difference[channel] * strength
    }
  }
}

function academySheet(clip, outfit) {
  const key = [clip, outfit.hat, outfit.glasses, outfit.coat, outfit.hair].join(':')
  if (!wardrobeSheets.has(key)) {
    const source = authoredStorySheet('academy', clip)
    const mask = cachedImage(partMaps[`./actors/layers/academy-${clip}.png`])
    const hat = outfit.hat ? cachedImage(wearables[`./actors/wearables/beret-${clip}.png`]) : null
    const glasses = outfit.glasses && !clip.endsWith('-up')
      ? cachedImage(wearables[`./actors/wearables/glasses-${clip}.png`])
      : null
    const dependencies = [mask, hat, glasses].filter(Boolean)
    const result = compositeWhenReady(source, dependencies, (canvas, width, height) => {
      const scratchCanvas = document.createElement('canvas')
      scratchCanvas.width = width
      scratchCanvas.height = height
      const scratch = scratchCanvas.getContext('2d', { willReadFrequently: true })
      const layers = actorPixelLayers(imagePixels(source.image, scratch), imagePixels(mask.image, scratch), ACADEMY_PARTS)
      const background = new Uint8ClampedArray(width * height * 4)
      const context = canvas.getContext('2d')

      for (const [i, layer] of layers.entries()) {
        const part = ACADEMY_PARTS[i]
        if (part === 'coat' || part === 'sleeves') tintLayer(layer, COAT_COLORS[outfit.coat].delta)
        if (part === 'backHair' || part === 'frontHair') tintLayer(layer, HAIR_COLORS[outfit.hair].delta)
        if (part === 'frontHair' && glasses) continue
        for (let pixel = 0; pixel < layer.length; pixel += 4) {
          if (layer[pixel + 3]) background.set(layer.subarray(pixel, pixel + 4), pixel)
        }
      }

      context.putImageData(new ImageData(background, width, height), 0, 0)
      if (glasses) {
        context.drawImage(glasses.image, 0, 0)
        const hair = layers[ACADEMY_PARTS.indexOf('frontHair')]
        scratch.putImageData(new ImageData(hair, width, height), 0, 0)
        context.drawImage(scratchCanvas, 0, 0)
      }
      if (hat) context.drawImage(hat.image, 0, 0)
    })
    if (wardrobeSheets.size >= 24) wardrobeSheets.delete(wardrobeSheets.keys().next().value)
    wardrobeSheets.set(key, result)
  }
  return wardrobeSheets.get(key)
}

export function storySheet(motion, clip, outfit, preferNative = false) {
  if (motion === 'player' && outfit?.style === 'academy') {
    const named = clip === 'glance' ? 'listen' : clip
    return academySheet(named, outfit)
  }
  if (motion === 'player' && preferNative && clip.startsWith('walk-')) {
    const sheet = nativeWalk(clip)
    if (sheet) return sheet
  }
  if (motion === 'player' && preferNative && clip.startsWith('rest-')) {
    const source = cachedImage(playerIdleArt)
    return { ...source, crop: idlePoses[clip.slice('rest-'.length)] }
  }
  const original = authoredStorySheet(motion, clip)
  if (motion !== 'junior' || clip !== 'wave') return original
  const layered = layeredJuniorWave()
  return layered.ready ? layered : original
}

export function paintStoryFrame(context, sheet, frame) {
  if (sheet.crop) {
    const [x, y, width, height] = sheet.crop
    const drawnHeight = 533
    const drawnWidth = Math.round(width * drawnHeight / height)
    resizeFrame(context, 480, 600)
    context.canvas.style.filter = ''
    context.drawImage(sheet.image, x, y, width, height, (480 - drawnWidth) / 2, 586 - drawnHeight, drawnWidth, drawnHeight)
    return
  }
  const width = sheet.image.width / FRAME_COLUMNS
  const height = sheet.image.height / FRAME_ROWS
  const { x, y } = framePosition(frame, width, height)
  resizeFrame(context, width, height)
  context.canvas.style.filter = sheet.color?.[frame] ?? ''
  context.drawImage(sheet.image, x, y, width, height, 0, 0, width, height)
}

function resizeFrame(context, width, height) {
  if (context.canvas.width !== width || context.canvas.height !== height) {
    context.canvas.width = width
    context.canvas.height = height
  } else {
    context.clearRect(0, 0, width, height)
  }
}
