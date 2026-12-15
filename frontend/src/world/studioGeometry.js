import { createFeetWorld, pointInPolygon, polygon, polygonsIntersect, rectangle } from './feetPhysics.js'

// 前方兩角是花台：最前排（y 85～89）只留中間 24～76，人物不會走進花台裡
export const STUDIO_BOUNDARY = polygon([[15.5,44],[85.4,44],[96.6,85],[76,85],[76,89],[61.3,89],[61.3,96],[38.5,96],[38.5,89],[24,89],[24,85],[3.3,85]])
const DOORWAY = rectangle(50, 96, 18, 11)
const BASES = { desk: [13.1,3.5], chair: [5.8,2.5], plant: [4.3,2], shelf: [12.6,2.5], item: [7.2,3] }
// 側牆的內面在人物後方，不遮人；只有最靠近鏡頭的兩根前柱會擋在人物前面
export const STUDIO_FOREGROUND = [
  { id: 'left-post', points: [[0.8,56],[3.2,56],[3.5,84.4],[3.4,96],[0.8,96]] },
  { id: 'right-post', points: [[96.8,56],[99.2,56],[99.2,96],[96.6,96],[96.5,84.4]] },
]
export function furnitureFootprint(item) {
  const base = BASES[item.kind]
  return base ? { id: item.id, points: rectangle(item.x, item.y - .3, base[0], base[1]) } : null
}
export function studioFeet(objects) {
  return createFeetWorld({ aspect: 3172 / 1984, boundary: STUDIO_BOUNDARY,
    obstacles: objects.map(furnitureFootprint).filter(Boolean), radius: .45 })
}
export function placementIssue(objects, item) {
  const footprint = furnitureFootprint(item)
  if (!footprint) return null
  if (item.kind === 'plant' && item.y >= 87) return null
  if (footprint.points.some((p) => !pointInPolygon(p, STUDIO_BOUNDARY))) return '家具底座超出地板範圍。'
  if (polygonsIntersect(footprint.points, DOORWAY)) return '請保留門口與出入口通道。'
  if (objects.some((other) => {
    const base = other.id !== item.id && furnitureFootprint(other)
    return base && polygonsIntersect(footprint.points, base.points)
  })) return '這裡已有家具，請換一個位置。'
  return null
}
export function freeFurniturePosition(objects, item) {
  if (!placementIssue(objects, item)) return item
  for (let ring = 2; ring <= 70; ring += 2)
    for (let angle = 0; angle < 24; angle++) {
      const candidate = { ...item, x: Math.round((item.x + Math.cos(angle * Math.PI / 12) * ring) * 10) / 10,
        y: Math.round((item.y + Math.sin(angle * Math.PI / 12) * ring) * 10) / 10 }
      if (candidate.y >= 87 || candidate.y < 47 || !Number.isFinite(candidate.x)) continue
      if (!placementIssue(objects, candidate)) return candidate
    }
  return null
}
