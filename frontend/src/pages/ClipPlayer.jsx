import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../api.js'

// 影片播放：已上傳 YouTube 用嵌入播放器（由 YouTube 承擔串流），否則播放主機上的檔案。
// 兩種都從 start 秒開始。
export default function ClipPlayer({ videoId, start = 0, className = '' }) {
  const ref = useRef(null)
  const [src, setSrc] = useState(null)        // { type: 'youtube', youtube_id } | { type: 'file', url }
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setSrc(null)
    api(`/api/videos/${videoId}/play`).then((res) => {
      if (!alive) return
      if (res.ok) setSrc(res.data)
      else setError(errorMessage(res))
    })
    return () => { alive = false }
  }, [videoId])

  function seek() {
    if (!ref.current) return
    ref.current.currentTime = start
    ref.current.play().catch(() => { /* 瀏覽器不允許自動播放時由使用者按播放 */ })
  }

  if (error) return <p className="error">{error}</p>
  if (!src) return <p className="muted">載入中…</p>
  if (src.type === 'youtube') {
    const q = new URLSearchParams({ start: String(Math.floor(start)), autoplay: '1', rel: '0', playsinline: '1' })
    return (
      <div className={`yt-frame ${className}`}>
        <iframe src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(src.youtube_id)}?${q}`}
                title="YouTube 影片" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    )
  }
  return <video className={className} ref={ref} src={src.url} controls playsInline preload="metadata" onLoadedMetadata={seek} />
}
