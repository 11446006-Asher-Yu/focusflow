export const ACTOR_PARTS = ['hair', 'face', 'scarf', 'sleeves', 'hands', 'overalls', 'shoes']

export const OVERALL_PALETTES = {
  original: { label: '原版陶土色' },
  indigo: { label: '靛藍吊帶褲', chroma: [-16, 0, 29] },
  moss: { label: '苔綠吊帶褲', chroma: [-13, 5, -11] },
}

export const ACADEMY_PARTS = ['base', 'backHair', 'coat', 'sleeves', 'skin', 'frontHair', 'shoes']

export function actorPixelLayers(pixels, labels, parts = ACTOR_PARTS) {
  if (pixels.length !== labels.length) throw new Error('Actor artwork and layer map have different sizes.')
  const layers = parts.map(() => new Uint8ClampedArray(pixels.length))
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue
    const layer = layers[labels[i] - 1]
    if (!layer) throw new Error(`Missing actor layer at pixel ${i / 4}`)
    layer.set(pixels.subarray(i, i + 4), i)
  }
  return layers
}

export function composeActorLayers(pixels, labels, palette = 'original') {
  const layers = actorPixelLayers(pixels, labels)
  const output = new Uint8ClampedArray(pixels.length)
  const tint = OVERALL_PALETTES[palette]?.chroma

  for (const [part, layer] of layers.entries()) {
    for (let i = 0; i < output.length; i += 4) {
      if (!layer[i + 3]) continue
      output.set(layer.subarray(i, i + 4), i)
      if (!tint || ACTOR_PARTS[part] !== 'overalls') continue

      const [red, green, blue] = layer.subarray(i, i + 3)
      const light = .2126 * red + .7152 * green + .0722 * blue
      const strength = Math.min(1, light / 96)
      output[i] = light + tint[0] * strength
      output[i + 1] = light + tint[1] * strength
      output[i + 2] = light + tint[2] * strength
    }
  }
  return output
}
