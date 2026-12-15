import { createFeetWorld, pointInPolygon, polygon, polygonsIntersect, rectangle } from './feetPhysics.js'

// 前方兩角是花台：最前排（y 85～89）只留中間 24～76，人物不會走進花台裡
export const STUDIO_BOUNDARY = polygon([[15.5,44],[85.4,44],[96.6,85],[76,85],[76,89],[61.3,89],[61.3,96],[38.5,96],[38.5,89],[24,89],[24,85],[3.3,85]])
const DOORWAY = rectangle(50, 96, 18, 11)
const BASES = { desk: [13.1,3.5], chair: [5.8,2.5], plant: [4.3,2], shelf: [12.6,2.5], item: [7.2,3] }
export const STUDIO_FOREGROUND = [
  { id: 'left-wall', points: [[15.3,7],[15.2,43.5],[3.2,84.4],[3,96],[1,95],[1,60],[4.8,20]] },
  { id: 'right-wall', points: [[84,7],[84.8,43.5],[97,84.4],[97.5,96],[99,95],[99,60],[95.3,20]] },
]
export function furnitureFootprint(item) {
  const base = BASES[item.kind]
  return base ? { id: item.id, points: rectangle(item.x, item.y - .3, base[0], base[1]) } : null
}
export function studioFeet(objects) {
  return createFeetWorld({ aspect: 3172 / 1984, boundary: STUDIO_BOUNDARY,
    obstacles: objects.map(furnitureFootprint).filter(Boolean), radius: .8 })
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
