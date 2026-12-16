import { useEffect, useRef } from 'react'
import { COAT_COLORS, HAIR_COLORS } from '../world/animationAppearance.js'
import source from './academy-preview.png'

const width = 480
const height = 600
const body = [286, 8, 365, 1005]
const beret = [923, 180, 358, 212]
const glasses = [906, 590, 384, 120]
let artwork

function loadArtwork() {
  if (!artwork) {
    const image = new Image()
    image.src = source
    artwork = image.decode().then(() => image, (error) => {
      artwork = null
      throw error
    })
  }
  return artwork
}

const unit = (value) => Math.max(0, Math.min(1, value))

function tintOutfit(context, coat, hair) {
  if (coat === 'indigo' && hair === 'auburn') return
  const pixels = context.getImageData(0, 0, width, height)
  const { data } = pixels
  const coatDelta = COAT_COLORS[coat].delta
  const hairDelta = HAIR_COLORS[hair].delta

  // Use the palette of this illustration to separate warm hair and neutral fabric.
  // Stay inside the respective parts of the body to protect skin, collar and boots.
  for (let y = 48; y < 380; y++) {
    for (let x = 140; x < 340; x++) {
      const index = (y * width + x) * 4
      if (!data[index + 3]) continue
      const r = data[index], g = data[index + 1], b = data[index + 2]
      const value = (r + g + b) / 3
      const hairWeight = y < 280 ? unit((r - b - 11) / 12) * unit((148 - value) / 35) : 0
      const coatWeight = y > 160
        ? unit((17 - r + b) / 13) * unit((130 - value) / 36) * unit((386 - y) / 13)
          * (y < 262 ? 1 : unit((Math.abs(x - 240) - 10) / 10))
        : 0
      for (let channel = 0; channel < 3; channel++) {
        data[index + channel] += 1.35 * (hairDelta[channel] * hairWeight + coatDelta[channel] * coatWeight)
      }
    }
  }
  context.putImageData(pixels, 0, 0)
}

export default function AcademyPreview({ outfit }) {
  const canvas = useRef(null)
  const { hat, glasses: hasGlasses, coat, hair } = outfit

  useEffect(() => {
    let active = true
    loadArtwork().then((image) => {
      if (!active) return
      const context = canvas.current.getContext('2d', { willReadFrequently: true })
      if (!context) return
      context.clearRect(0, 0, width, height)
      context.drawImage(image, ...body, 143, 53, 194, 533)
      tintOutfit(context, coat, hair)
      if (hasGlasses) context.drawImage(image, ...glasses, 197, 109, 84, 26)
      if (hat) context.drawImage(image, ...beret, 173, 15, 130, 77)
    }).catch(() => {})
    return () => { active = false }
  }, [hat, hasGlasses, coat, hair])

  return <span className="character-figure story-actor me-academy-preview" aria-hidden="true">
    <canvas ref={canvas} width={width} height={height} />
  </span>
}
