// Measurements from the same jacket panel in each original 480×600 frame.
// A shared exposure and chroma across facings keep turns from changing the palette.
const colorSamples = {
  down: {
    light: [98, 97, 95, 85, 84, 87, 84, 104, 103, 97, 96, 94, 89, 90, 91, 96, 96, 82, 94, 96, 98, 103, 102, 98],
    chroma: [44, 44, 43, 36, 35, 35, 35, 39, 39, 38, 38, 43, 44, 43, 43, 37, 38, 39, 38, 46, 47, 48, 48, 44],
    hair: [76, 76, 76, 69, 68, 71, 70, 75, 75, 75, 75, 74, 75, 74, 78, 75, 73, 71, 74, 76, 73, 74, 72, 77],
    trousers: [76, 78, 77, 61, 59, 59, 59, 72, 74, 75, 76, 79, 83, 82, 82, 75, 75, 63, 73, 77, 79, 78, 80, 80],
  },
  right: {
    light: [99, 104, 100, 100, 100, 99, 99, 98, 99, 102, 107, 103, 107, 104, 105, 102, 100, 99, 102, 101, 89, 97, 95, 94],
    chroma: [46, 47, 44, 44, 36, 36, 36, 36, 43, 45, 45, 44, 37, 36, 36, 36, 42, 41, 42, 42, 42, 45, 44, 44],
    hair: [71, 72, 68, 70, 83, 82, 80, 82, 77, 76, 78, 76, 83, 83, 82, 82, 71, 71, 67, 69, 69, 69, 67, 70],
    trousers: [80, 78, 80, 83, 84, 83, 83, 82, 87, 85, 85, 88, 78, 76, 80, 80, 77, 81, 78, 80, 81, 79, 79, 81],
  },
  up: {
    light: [113, 115, 113, 114, 112, 109, 111, 112, 108, 109, 109, 109, 106, 105, 108, 105, 110, 111, 112, 114, 113, 112, 113, 112],
    chroma: [43, 44, 43, 43, 45, 45, 46, 44, 41, 41, 41, 42, 40, 39, 41, 40, 40, 40, 40, 40, 48, 47, 48, 47],
    hair: [75, 74, 76, 75, 80, 79, 80, 80, 82, 80, 81, 80, 73, 71, 71, 70, 82, 82, 81, 82, 81, 81, 79, 81],
    trousers: [80, 81, 81, 74, 85, 85, 81, 78, 69, 73, 78, 74, 73, 72, 76, 81, 77, 78, 78, 80, 77, 79, 77, 77],
  },
  left: {
    light: [97, 99, 100, 98, 94, 95, 95, 100, 104, 110, 110, 109, 100, 101, 99, 97, 107, 106, 110, 110, 96, 101, 101, 102],
    chroma: [40, 41, 39, 39, 39, 40, 40, 41, 40, 42, 43, 42, 38, 38, 38, 38, 43, 42, 43, 43, 39, 39, 41, 41],
    hair: [75, 75, 75, 75, 66, 68, 67, 70, 78, 77, 79, 80, 77, 76, 73, 72, 74, 75, 75, 75, 70, 73, 70, 73],
    trousers: [77, 75, 79, 81, 77, 79, 80, 78, 81, 80, 80, 85, 77, 77, 79, 79, 87, 90, 87, 90, 85, 82, 84, 83],
  },
}

const coatLight = 99
const coatChroma = 41

const faceSamples = {
  down: {
    light: [157, 148, 144, 182, 181, 176, 178, 164, 162, 140, 138, 134, 135, 135, 134, 158, 154, 165, 153, 155, 147, 146, 149, 155],
    red: [40, 40, 40, 45, 46, 45, 46, 42, 42, 40, 39, 34, 34, 30, 33, 41, 43, 47, 42, 40, 39, 39, 40, 41],
  },
  right: {
    light: [142, 149, 141, 145, 152, 152, 148, 148, 149, 147, 144, 146, 148, 146, 150, 148, 164, 163, 150, 151, 146, 140, 134, 139],
    red: [40, 41, 38, 39, 46, 44, 46, 45, 36, 36, 36, 37, 47, 47, 47, 47, 42, 41, 39, 38, 39, 38, 37, 36],
  },
  left: {
    light: [147, 146, 146, 141, 171, 170, 165, 166, 169, 167, 162, 158, 172, 176, 165, 164, 161, 154, 148, 145, 163, 159, 157, 153],
    red: [44, 46, 46, 46, 43, 43, 41, 41, 40, 40, 40, 40, 45, 46, 45, 43, 38, 38, 37, 37, 48, 47, 47, 46],
  },
}

function blend(y, start, end) {
  const position = Math.max(0, Math.min(1, (y - start) / (end - start)))
  return position * position * (3 - 2 * position)
}

export function gradePlayerWalkFrame(data, width, height, direction, frame) {
  const { light, chroma, hair, trousers } = colorSamples[direction]
  const coatDelta = coatLight - light[frame]
  const hairDelta = 75 - hair[frame]
  const trouserDelta = 78 - trousers[frame]
  const face = faceSamples[direction]
  const skinDelta = face ? 155 - face.light[frame] : 0
  const skinSaturation = face ? 41 / face.red[frame] : 1
  for (let y = 0; y < height; y++) {
    const row = y / height
    const coatTop = blend(row, .26, .44)
    const coatBottom = blend(row, .60, .72)
    const delta = hairDelta * (1 - coatTop) + coatDelta * coatTop * (1 - coatBottom) + trouserDelta * coatBottom
    const saturation = 1 + (coatChroma / chroma[frame] - 1) * coatTop * (1 - coatBottom)
    const end = (y + 1) * width * 4
    for (let pixel = y * width * 4; pixel < end; pixel += 4) {
      if (!data[pixel + 3]) continue
      const r = data[pixel], g = data[pixel + 1], b = data[pixel + 2]
      const gray = .213 * r + .715 * g + .072 * b
      const skin = face && (row < .43 || (row > .52 && row < .75))
        ? blend(r, 108, 133) * blend(r - g, 12, 20) * blend(g - b, 6, 12) * (1 - blend(r - g, 59, 81))
        : 0
      // Keep the coat/hair grade out of the skin tones and keep dark ink lines anchored.
      const strength = Math.min(1, gray / 55, Math.max(0, (200 - gray) / 45))
      for (let channel = 0; channel < 3; channel++) {
        const chroma = data[pixel + channel] - gray
        data[pixel + channel] += (1 - skin) * strength * (delta + chroma * (saturation - 1))
          + skin * (skinDelta + chroma * (skinSaturation - 1))
      }
    }
  }
}
