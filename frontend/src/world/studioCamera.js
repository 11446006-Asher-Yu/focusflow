// 工作室全螢幕的鏡頭：縮放倍率以「整間房間剛好放進畫面」為 1
export const STUDIO_ASPECT = 1586 / 992

// 依畫面大小算出縮放範圍：最小 1（看到整間），預設在手機直拿時填滿螢幕高度、其他情況為 1，
// 最大為 3 或預設的 1.5 倍（取較大者）
export function studioZoomRange({ width, height }, phone) {
  const fitWidth = Math.min(width, height * STUDIO_ASPECT)
  const cover = Math.max(1, width / fitWidth, height / (fitWidth / STUDIO_ASPECT))
  const initial = phone ? cover : 1
  return { min: 1, initial, max: Math.max(3, initial * 1.5) }
}

export function clampStudioZoom(value, range) {
  const zoom = Number(value)
  if (value == null || !Number.isFinite(zoom)) return range.initial
  return Math.min(range.max, Math.max(range.min, zoom))
}

// 房間比畫面小時置中，否則讓目標（百分比位置）盡量在畫面中央，但不露出房間外
export function studioPan(viewSize, mapSize, percent) {
  if (mapSize <= viewSize) return (viewSize - mapSize) / 2
  return Math.min(0, Math.max(viewSize - mapSize, viewSize / 2 - mapSize * percent / 100))
}
