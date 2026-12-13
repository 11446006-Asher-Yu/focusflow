export const FURNITURE = {
  desk: { label: '木書桌', x: 37, y: 63 },
  chair: { label: '軟墊椅', x: 46, y: 72 },
  plant: { label: '盆栽', x: 71, y: 71 },
  shelf: { label: '書櫃', x: 73, y: 54 },
  rug: { label: '編織地毯', x: 53, y: 74 },
  frame: { label: '作品畫框', x: 40, y: 32 },
}

export const WALLS = { cream: '奶油白', sage: '鼠尾草綠', rose: '乾燥玫瑰' }
export const FLOORS = { oak: '暖橡木', walnut: '深胡桃木', birch: '淺樺木' }
export const VISIBILITY = { private: '僅自己', course: '同課教師與同學', invited: '只限受邀者' }
export const ROOM_START = { x: 50, y: 81, facing: 'up' }

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const round = (value) => Math.round(value * 10) / 10

export function furniturePosition(kind, { x, y }, porch = false) {
  if (kind === 'frame') {
    return { x: round(clamp(x, 18, 59)), y: round(clamp(y, 20, 35)) }
  }
  if (kind === 'plant' && porch) {
    return { x: round(x < 50 ? clamp(x, 23, 41) : clamp(x, 59, 77)), y: round(clamp(y, 88, 93)) }
  }
  return { x: round(clamp(x, 14, 86)), y: round(clamp(y, 47, 84)) }
}

export function studioFloor({ x, y }) {
  return { x: clamp(x, 14, 86), y: clamp(y, 48, 84) }
}
