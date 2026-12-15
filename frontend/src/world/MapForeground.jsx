import { useId } from 'react'
import './map-foreground.css'

// Reuse the unchanged map pixels, clipped to authored silhouettes and sorted by ground depth.
// This does not rescale or regenerate the artwork, and repeated URLs share the browser image cache.
// depthScale：人物的 zIndex 用 y×depthScale，圖層要用同樣的比例才排得準（校園地圖用 10，可分到 0.1%）
export default function MapForeground({ picture, layers, children, depthScale = 1 }) {
  const prefix = useId().replace(/:/g, '')
  return layers.map(({ id, points, depth, contour, bounds, sourceSize }) => {
    if (contour) {
      const [x0, y0, x1, y1] = bounds, [sourceWidth, sourceHeight] = sourceSize
      const clipId = `${prefix}-${id}`
      return <svg key={id} className="map-foreground" aria-hidden="true" focusable="false"
        viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} preserveAspectRatio="none"
        style={{ left: x0 / sourceWidth * 100 + '%', top: y0 / sourceHeight * 100 + '%',
          width: (x1 - x0) / sourceWidth * 100 + '%', height: (y1 - y0) / sourceHeight * 100 + '%',
          zIndex: Math.floor((depth ?? 110) * depthScale) }}>
        <defs><clipPath id={clipId} clipPathUnits="userSpaceOnUse">
          <path d={contour} clipRule="evenodd" fillRule="evenodd" />
        </clipPath></defs>
        <image href={picture} width={sourceWidth} height={sourceHeight} clipPath={`url(#${clipId})`} />
      </svg>
    }
    const left = Math.min(...points.map(([x]) => x)), top = Math.min(...points.map(([, y]) => y))
    const width = Math.max(...points.map(([x]) => x)) - left, height = Math.max(...points.map(([, y]) => y)) - top
    return <div key={id} className="map-foreground" aria-hidden="true"
      style={{ left: left + '%', top: top + '%', width: width + '%', height: height + '%',
        clipPath: `polygon(${points.map(([x, y]) => `${(x - left) / width * 100}% ${(y - top) / height * 100}%`).join(',')})`,
        zIndex: Math.floor((depth ?? 110) * depthScale) }}>
      <div className="map-foreground-art" style={{ left: -left / width * 100 + '%', top: -top / height * 100 + '%',
        width: 10000 / width + '%', height: 10000 / height + '%' }}>
        <img src={picture} alt="" draggable="false" />{children}
      </div>
    </div>
  })
}
