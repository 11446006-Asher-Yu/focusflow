import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import { fmtTime } from '../labels.js'
import { Layout } from './Dashboard.jsx'

// 影片跳轉頁：LINE 回答裡的連結 /videos/:id?t=秒數，從該時間點開始播放（權限由後端檢查）
export default function WatchPage() {
  const { videoId } = useParams()
  const [params] = useSearchParams()
  const start = Math.max(0, Number(params.get('t')) || 0)
  const { user } = useAuth()
  const ref = useRef(null)
  const [url, setUrl] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/videos/${videoId}/play`).then((res) => {
      if (res.ok) setUrl(res.data.url)
      else setError(errorMessage(res))
    })
  }, [videoId])

  function seek() {
    if (!ref.current) return
    ref.current.currentTime = start
    ref.current.play().catch(() => { /* 瀏覽器不允許自動播放時由使用者按播放 */ })
  }

  return (
    <Layout>
      <p className="small"><Link to={ROLE_HOME[user.role]}>← 回首頁</Link></p>
      <h2>影片片段</h2>
      <p className="muted">從 {fmtTime(start)} 開始播放</p>
      {error && <p className="error">{error}</p>}
      {!url && !error && <p className="muted">載入中…</p>}
      {url && <video className="watch" ref={ref} src={url} controls playsInline preload="metadata" onLoadedMetadata={seek} />}
    </Layout>
  )
}
