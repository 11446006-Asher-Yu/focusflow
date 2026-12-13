import { useEffect, useState } from 'react'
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

export function ArtworkCard({ work }) {
  return (
    <article className="studio-art-card">
      {work.has_image && <ArtworkImage work={work} className="studio-art-picture" />}
      <h3>{work.title}</h3>
      {work.artist && <span>{work.artist}</span>}
      {work.caption && <p>{work.caption}</p>}
    </article>
  )
}
