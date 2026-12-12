import { composeActorLayers } from './actorLayers.js'
import juniorWaveMask from './actors/layers/junior-wave.png'
import { FRAME_HEIGHT, FRAME_WIDTH, framePosition } from './storyMotion.js'

const sheets = import.meta.glob('./actors/frames/*.webp', { eager: true, import: 'default', query: '?url' })
const images = new Map()
const waveSheets = new Map()

function loadImage(url) {
  const image = new Image()
  const asset = { image, ready: false }
  image.src = url
  asset.loaded = image.decode()
  asset.loaded.then(() => { asset.ready = true }, () => {})
  return asset
}

function cachedImage(url) {
  if (!images.has(url)) images.set(url, loadImage(url))
  return images.get(url)
}

export function authoredStorySheet(motion, clip) {
  return cachedImage(sheets[`./actors/frames/${motion}-${clip}.webp`])
}

function imagePixels(image, context) {
  context.clearRect(0, 0, image.width, image.height)
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height).data
}

export function layeredJuniorWave(palette = 'original') {
  if (!waveSheets.has(palette)) {
    const source = authoredStorySheet('junior', 'wave')
    const mask = cachedImage(juniorWaveMask)
    const result = { image: document.createElement('canvas'), ready: false }
    result.loaded = Promise.all([source.loaded, mask.loaded]).then(() => {
      const { width, height } = source.image
      if (width !== mask.image.width || height !== mask.image.height) {
        throw new Error('Junior wave and its layer map have different dimensions.')
      }
      result.image.width = width
      result.image.height = height
      const context = result.image.getContext('2d', { willReadFrequently: true })
      const artwork = imagePixels(source.image, context)
      const labels = imagePixels(mask.image, context)
      const composed = composeActorLayers(artwork, labels, palette)
      context.putImageData(new ImageData(composed, width, height), 0, 0)
      result.ready = true
    })
    result.loaded.catch(() => {})
    waveSheets.set(palette, result)
  }
  return waveSheets.get(palette)
}

export function storySheet(motion, clip) {
  const original = authoredStorySheet(motion, clip)
  if (motion !== 'junior' || clip !== 'wave') return original
  const layered = layeredJuniorWave()
  return layered.ready ? layered : original
}

export function paintStoryFrame(context, sheet, frame) {
  const { x, y } = framePosition(frame)
  context.clearRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
  context.drawImage(sheet.image, x, y, FRAME_WIDTH, FRAME_HEIGHT, 0, 0, FRAME_WIDTH, FRAME_HEIGHT)
}
