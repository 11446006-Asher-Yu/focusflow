import { ACADEMY_PARTS, actorPixelLayers, composeActorLayers } from './actorLayers.js'
import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import { academyMapSheet } from './academyMotion.js'
import juniorWaveMask from './actors/layers/junior-wave.png'
import playerIdleArt from './actors/player-idle.png'
import { FRAME_COLUMNS, FRAME_ROWS, STORY_FRAMES, framePosition } from './storyMotion.js'

const sheets = import.meta.glob('./actors/frames/*.webp', { eager: true, import: 'default', query: '?url' })
const nativeWalks = import.meta.glob('./actors/native-walks/*.webp', { eager: true, import: 'default', query: '?url' })
const partMaps = import.meta.glob('./actors/layers/academy-*.png', { eager: true, import: 'default', query: '?url' })
const wearables = import.meta.glob('./actors/wearables/*.png', { eager: true, import: 'default', query: '?url' })
const images = new Map()
const nativeImages = new Map()
const waveSheets = new Map()
const wardrobeSheets = new Map()
const idlePoses = {
  down: { crop: [240, 16, 196, 573] },
  right: { crop: [746, 16, 183, 575] },
  // Keep the satchel on the same hip as the back-view walking frames.
  up: { crop: [247, 672, 193, 570], mirror: true },
  left: { crop: [744, 676, 185, 564] },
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

// 主角四方向走路圖集（每張 2880×2400，6×4 格、每格 480×600）。
// 以 createImageBitmap 在背景解碼，第一次畫出來時不會卡住主執行緒；四個方向都留在快取，轉向時不必重新解碼。
// 手機與小螢幕解成一半解析度（每張約 7 MB，四張約 28 MB），電腦維持原解析度。
const NATIVE_ATLAS = { width: 2880, height: 2400 }
const NATIVE_FRAME = { width: NATIVE_ATLAS.width / FRAME_COLUMNS, height: NATIVE_ATLAS.height / FRAME_ROWS }
const nativeScale = () => (window.matchMedia('(max-width: 900px), (pointer: coarse)').matches ? .5 : 1)

function bitmapAsset(url) {
  const asset = { image: null, ready: false, frameSize: NATIVE_FRAME }
  asset.loaded = (async () => {
    if (typeof createImageBitmap !== 'function') throw new Error('no createImageBitmap')
    const blob = await (await fetch(url)).blob()
    const scale = nativeScale()
    asset.image = await createImageBitmap(blob, scale < 1 ? {
      resizeWidth: Math.round(NATIVE_ATLAS.width * scale),
      resizeHeight: Math.round(NATIVE_ATLAS.height * scale),
      resizeQuality: 'high',
    } : {})
  })().catch(async () => {          // 不支援時退回一般圖片解碼
    const image = new Image()
    image.src = url
    await image.decode()
    asset.image = image
  })
  asset.loaded.then(() => { asset.ready = true }, () => {})
  return asset
}

function nativeWalk(clip) {
  const url = nativeWalks[`./actors/native-walks/player-${clip}.webp`]
  if (!url) return null
  if (!nativeImages.has(url)) nativeImages.set(url, bitmapAsset(url))
  return nativeImages.get(url)
}

// 先載入目前面向，其餘三個方向接著在背景依序載入（一次只解一張，避免同時佔用大量記憶體與頻寬）
export function preloadNativeWalks(first = 'down') {
  const order = [first, ...['down', 'left', 'right', 'up'].filter((direction) => direction !== first)]
  order.reduce((previous, direction) => previous.then(() => nativeWalk(`walk-${direction}`)?.loaded.catch(() => {})),
    Promise.resolve())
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
    if (preferNative && /^(rest|walk)-(down|right|up|left)$/.test(clip)) return academyMapSheet(clip, outfit)
    const named = clip === 'glance' ? 'listen' : clip
    return academySheet(named, outfit)
  }
  if (motion === 'player' && preferNative && clip.startsWith('walk-')) {
    const sheet = nativeWalk(clip)
    if (sheet) return sheet
  }
  if (motion === 'player' && preferNative && clip.startsWith('rest-')) {
    const source = cachedImage(playerIdleArt)
    return { ...source, ...idlePoses[clip.slice('rest-'.length)] }
  }
  const original = authoredStorySheet(motion, clip)
  if (motion !== 'junior' || clip !== 'wave') return original
  const layered = layeredJuniorWave()
  return layered.ready ? layered : original
}

// 主角站姿是單張圖：比照其他角色的站姿動畫（每 24 格一次呼吸、頭部上下約 2.4%），
// 以腳底為基準上下伸縮，站著時也有律動
export const IDLE_BREATH = .012
export const idleBreath = (frame) => 1 + IDLE_BREATH * Math.sin(2 * Math.PI * (frame % STORY_FRAMES) / STORY_FRAMES)

export function paintStoryFrame(context, sheet, frame, options) {
  if (sheet.paint) {
    resizeFrame(context, sheet.width, sheet.height)
    sheet.paint(context, frame, options)
    return
  }
  if (sheet.crop) {
    const [x, y, width, height] = sheet.crop
    const drawnWidth = Math.round(width * 533 / height)
    const drawnHeight = 533 * idleBreath(frame)
    resizeFrame(context, 480, 600)
    if (sheet.mirror) {
      context.save()
      context.translate(480, 0)
      context.scale(-1, 1)
    }
    context.drawImage(sheet.image, x, y, width, height, (480 - drawnWidth) / 2, 586 - drawnHeight, drawnWidth, drawnHeight)
    if (sheet.mirror) context.restore()
    return
  }
  const width = sheet.image.width / FRAME_COLUMNS
  const height = sheet.image.height / FRAME_ROWS
  const { x, y } = framePosition(frame, width, height)
  // 半解析度的走路圖仍畫進原尺寸畫布，和站姿同大小，切換走／停時畫布不必重新配置
  const target = sheet.frameSize ?? { width, height }
  resizeFrame(context, target.width, target.height)
  context.drawImage(sheet.image, x, y, width, height, 0, 0, target.width, target.height)
}

function resizeFrame(context, width, height) {
  if (context.canvas.width !== width || context.canvas.height !== height) {
    context.canvas.width = width
    context.canvas.height = height
  } else {
    context.clearRect(0, 0, width, height)
  }
}
