import { useEffect, useRef, useState } from 'react'
import { fetchImage } from '../api.js'

export function ArtworkImage({ work, className }) {
  const url = work.has_image ? `/api/campus/artwork/${work.artwork_id}/image` : null
  const [image, setImage] = useState(null)

  useEffect(() => {
    if (!url) return
    let active = true
    let blobUrl
    fetchImage(url).then((source) => {
      if (!active) {
        if (source) URL.revokeObjectURL(source)
        return
      }
      blobUrl = source
      if (source) setImage({ url, source })
    })
    return () => {
      active = false
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [url])

  return image && image.url === url ? <img className={className} src={image.source} alt={work.title} /> : null
}

// 點作品圖放大欣賞：用原生 <dialog>，疊在校園地點視窗上面也不會被蓋住；Esc、點背景或 ✕ 關閉
function ArtworkViewer({ work, onClose }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  return (
    <dialog ref={ref} className="art-viewer" aria-label={`${work.title}（放大）`} onClose={onClose}
      onCancel={(event) => event.stopPropagation()}
      onClick={(event) => { if (event.target === ref.current) onClose() }}>
      <button type="button" className="art-viewer-close" onClick={onClose} aria-label="關閉放大檢視" autoFocus>✕</button>
      <ArtworkImage work={work} className="art-viewer-image" />
      <div className="art-viewer-info">
        <h3>{work.title}</h3>
        {work.artist && <span>{work.artist}</span>}
        {work.caption && <p>{work.caption}</p>}
      </div>
    </dialog>
  )
}

export function ArtworkCard({ work }) {
  const [zoom, setZoom] = useState(false)
  return (
    <article className="studio-art-card">
      {work.has_image && (
        <button type="button" className="studio-art-zoom" onClick={() => setZoom(true)} aria-label={`放大欣賞「${work.title}」`}>
          <ArtworkImage work={work} className="studio-art-picture" />
        </button>
      )}
      {zoom && <ArtworkViewer work={work} onClose={() => setZoom(false)} />}
      <h3>{work.title}</h3>
      {work.artist && <span>{work.artist}</span>}
      {work.caption && <p>{work.caption}</p>}
    </article>
  )
}
