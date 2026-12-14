import { createFeetWorld, polygon, rectangle } from './feetPhysics.js'
import { CAMPUS_CONTOURS } from './campusContours.js'

export const CAMPUS_ASPECT = 1672 / 941
const shape = (id, points) => ({ id, points: polygon(points) })
// Ground footprints, traced against campus-v2.png. Roof silhouettes are separate render masks.
export const CAMPUS_OBSTACLES = [
  shape('teaching-hall', [[1,1],[40,1],[40,27],[34,29],[33,25],[22,25],[21,30],[10,32],[2,28]]),
  shape('library', [[64,1],[99,1],[99,30],[87,33],[86,27],[75,27],[74,30],[68,29]]),
  { id: 'noticeboard', points: rectangle(18.1, 61, 12.6, 5) },
  { id: 'exhibition-left', points: rectangle(41, 45.8, 8.6, 2) },
  { id: 'exhibition-center', points: rectangle(49.5, 45.5, 8.5, 2) },
  { id: 'exhibition-right', points: rectangle(58.7, 46.3, 8.6, 2) },
  { id: 'display-table', points: rectangle(49.2, 52.4, 9.2, 3.4) },
  { id: 'mailbox', points: rectangle(75.1, 53, 5.8, 4.1) },
  shape('atelier', [[73,66],[98,66],[98,87],[88,87],[87,82],[78,82],[77,87],[73,84]]),
  { id: 'bench-left', points: rectangle(28.3, 69.3, 5.8, 2.6) },
  { id: 'bench-right', points: rectangle(65.3, 70.3, 6.2, 2.6) },
  { id: 'entry-post-left', points: rectangle(34.7, 95, 3.4, 3.3) },
  { id: 'entry-post-right', points: rectangle(57.3, 95, 3.4, 3.3) },
  { id: 'tree-top-center', points: rectangle(45.5, 23, 2.2, 3) },
  { id: 'tree-top-right', points: rectangle(61, 17.5, 1.9, 2.8) },
  { id: 'tree-left-middle', points: rectangle(3.5, 61, 2, 3) },
  { id: 'tree-left-front', points: rectangle(3, 96.5, 2.8, 4) },
  shape('left-entry-bed', [[18.9,91.1],[23,89],[30,90.1],[33.2,93],[33,97],[26.5,97.3],[19.2,95.8]]),
  shape('right-entry-bed', [[59,91.3],[64,90],[70.1,91.4],[72.2,95.1],[69.8,97.5],[59,96.8]]),
  shape('hall-flowerbed', [[9,32],[19,32],[21,34],[19,36],[11,35]]),
  shape('library-flowerbed-left', [[64,28.7],[73.3,29.4],[73.3,32.8],[67.2,32.1]]),
  shape('library-flowerbed-right', [[88,31],[97,30],[97,33.5],[88,34.7]]),
  { id: 'gallery-planter-left', points: rectangle(34.8, 52.2, 4.1, 2.5) },
  { id: 'gallery-planter-right', points: rectangle(63.5, 52.2, 4.1, 2.5) },
  shape('mailbox-flowerbed', [[70,50.5],[79.8,50],[81.3,53.1],[79.8,55.5],[70.2,55.2],[68.8,53.2]]),
  shape('notice-flowerbed', [[8.3,57.3],[11,55.7],[12,60.5],[23.7,59],[24.4,61.5],[12,63.1],[8.5,61.4]]),
  shape('bench-flowerbed-left', [[21,71.4],[25.4,71.1],[27.7,73],[26.2,74.6],[20.8,73.8]]),
  shape('bench-flowerbed-right', [[66.5,72.2],[70,71.8],[72,73.5],[70.6,75],[66.7,74.6]]),
]
export const campusFeet = createFeetWorld({
  aspect: CAMPUS_ASPECT, boundary: polygon([[1,1],[99,1],[99,99],[1,99]]), obstacles: CAMPUS_OBSTACLES, radius: .65,
})

export const CAMPUS_FOREGROUND = [
  { id: 'teaching-hall', depth: 30, points: [[1,13],[10,7],[16,1],[32,0],[40,11],[40,27],[34,29],[32,27],[22,27],[21,32],[10,34],[2,29]] },
  { id: 'library', depth: 31, points: [[64,9],[70,0],[97,0],[99,10],[99,30],[87,33],[86,28],[74,28],[74,32],[68,30],[64,25]] },
  { id: 'noticeboard', depth: 61, points: [[10.2,42.4],[12.5,37],[21,36],[24.7,40.1],[23.3,44.3],[24,60.8],[20.8,61],[11.5,61],[11.2,45.2]] },
  { id: 'exhibit-panels', depth: 46.3, points: [[36.4,31.4],[44.7,29.5],[45,26.9],[53.5,26.9],[54.5,29.8],[62.4,32.8],[62.3,46.6],[54,44.5],[45,44.5],[36.4,46.4]] },
  { id: 'display-table', depth: 52.4, points: [[44.6,46.5],[46.9,45.2],[46.5,42.4],[48.1,41.4],[49.3,42.5],[49.9,44.4],[50.5,43.5],[51.3,42.9],[52.5,43.9],[52.7,45.4],[54.4,46.4],[54.1,51.7],[45.1,52.6]] },
  { id: 'mailbox', depth: 53, points: [[70.3,42.5],[72.6,39.1],[76.2,39.5],[78,42.1],[78.2,52.6],[72.5,53.5],[72,46.2]] },
  { id: 'atelier', depth: 86, points: [[73,62],[83,53.7],[96,54.9],[98.7,65.9],[97.5,67.8],[97.5,85.2],[87.3,87],[77,86.8],[73.4,81.4]] },
  { id: 'bench-left', depth: 69.3, points: [[25.1,64],[29.4,61.7],[31.7,66.3],[30.6,69.8],[25.7,68.4]] },
  { id: 'bench-right', depth: 70.3, points: [[61.6,62.3],[67.8,64.1],[68.8,68.5],[66.6,70.7],[61.7,67.2]] },
  { id: 'gallery-planter-left', depth: 52.2, points: [[33.4,41.1],[35.4,41.3],[37.1,45.3],[36.9,52.2],[32.8,52.2],[32.5,46.2]] },
  { id: 'gallery-planter-right', depth: 52.2, points: [[62.3,42],[64.8,42.3],[66,46],[65.5,52.2],[61.3,52.2],[61.1,46.1]] },
  { id: 'entry-post-left', depth: 95, points: [[33,79],[34.6,78.9],[36,80.7],[35.8,84],[36.9,85],[36.4,95.3],[33,95.4],[32.6,84.3],[33.5,83.7]] },
  { id: 'entry-post-right', depth: 95, points: [[55.9,79],[57.4,78.9],[58.9,80.7],[58.7,84],[59.6,85],[59.3,95.3],[55.8,95.4],[55.3,84.3],[56.3,83.7]] },
].map((layer) => ({ ...layer, ...CAMPUS_CONTOURS[layer.id] }))
