import './map-foreground.css'

// Reuse the unchanged map pixels, clipped to authored silhouettes and sorted by ground depth.
// This does not rescale or regenerate the artwork, and repeated URLs share the browser image cache.
export default function MapForeground({ picture, layers, children }) {
  return layers.map(({ id, points, depth }) => {
    const left = Math.min(...points.map(([x]) => x)), top = Math.min(...points.map(([, y]) => y))
    const width = Math.max(...points.map(([x]) => x)) - left, height = Math.max(...points.map(([, y]) => y)) - top
    return <div key={id} className="map-foreground" aria-hidden="true"
      style={{ left: left + '%', top: top + '%', width: width + '%', height: height + '%',
        clipPath: `polygon(${points.map(([x, y]) => `${(x - left) / width * 100}% ${(y - top) / height * 100}%`).join(',')})`,
        zIndex: Math.floor(depth ?? 110) }}>
      <div className="map-foreground-art" style={{ left: -left / width * 100 + '%', top: -top / height * 100 + '%',
        width: 10000 / width + '%', height: 10000 / height + '%' }}>
        <img src={picture} alt="" draggable="false" />{children}
      </div>
    </div>
  })
}
