import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { announceReward } from '../coins.js'
import { useAuth } from '../auth.jsx'

const DONE_RATIO = 0.8          // 看到 80% 或播完就算看完（手冊 FR-12）
const YT_ORIGINS = ['https://www.youtube-nocookie.com', 'https://www.youtube.com']

// 影片播放：已上傳 YouTube 用嵌入播放器（由 YouTube 承擔串流），否則播放主機上的檔案。
// 兩種都從 start 秒開始。學生觀看時記錄開啟與看完（POST /api/videos/:id/views）。
// onRecorded(completed)：紀錄寫入成功後通知外層（課程頁用來即時更新清單狀態）
export default function ClipPlayer({ videoId, start = 0, className = '', courseId = null, onRecorded = null, onPosition = null }) {
  const { user } = useAuth()
  const ref = useRef(null)
  const iframe = useRef(null)
  const [src, setSrc] = useState(null)        // { type: 'youtube', youtube_id } | { type: 'file', url }
  const [error, setError] = useState('')
  const sent = useRef({ open: false, done: false })
  const duration = useRef(0)

  useEffect(() => {
    let alive = true
    setSrc(null)
    sent.current = { open: false, done: false }
    api(`/api/videos/${videoId}/play`).then((res) => {
      if (!alive) return
      if (res.ok) setSrc(res.data)
      else setError(errorMessage(res))
    })
    return () => { alive = false }
  }, [videoId])

  function record(completed) {
    if (user.role !== 'student') return
    if (completed ? sent.current.done : sent.current.open) return
    sent.current.open = true
    if (completed) sent.current.done = true
    api(`/api/videos/${videoId}/views`, {
      method: 'POST', body: { completed, course_id: courseId ? Number(courseId) : null },
    }).then((res) => {                                        // 記錄失敗不影響播放
      if (!res.ok) return
      if (res.data.reward) announceReward(res.data.reward)      // 看完影片的學分幣
      onRecorded?.(completed)
    })
  }

  // YouTube：透過 postMessage 收播放進度（嵌入網址加 enablejsapi=1）
  useEffect(() => {
    if (src?.type !== 'youtube') return
    function onMessage(e) {
      if (!YT_ORIGINS.includes(e.origin) || e.source !== iframe.current?.contentWindow) return
      let data
      try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data } catch { return }
      const info = data?.info
      if (!info || typeof info !== 'object') return
      if (info.duration > 0) duration.current = info.duration       // 長度只在部分訊息裡出現，先記下來
      if (Number.isFinite(info.currentTime)) onPosition?.(info.currentTime)
      if (info.playerState === 1) record(false)                      // 開始播放
      if (info.playerState === 0) record(true)                       // 播完
      if (duration.current > 0 && info.currentTime >= duration.current * DONE_RATIO) record(true)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  })

  function listen() {
    // 告訴 YouTube 播放器把狀態與進度送回來
    const w = iframe.current?.contentWindow
    if (!w) return
    w.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*')
    w.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), '*')
  }

  function seek() {
    if (!ref.current) return
    ref.current.currentTime = start
    ref.current.play().catch(() => { /* 瀏覽器不允許自動播放時由使用者按播放 */ })
  }

  function onTime(e) {
    const v = e.currentTarget
    onPosition?.(v.currentTime)
    if (v.duration > 0 && v.currentTime >= v.duration * DONE_RATIO) record(true)
  }

  if (error) return <p className="error">{error}</p>
  if (!src) return <p className="muted">載入中…</p>
  if (src.type === 'youtube') {
    const q = new URLSearchParams({
      start: String(Math.floor(start)), autoplay: '1', rel: '0', playsinline: '1',
      enablejsapi: '1', origin: window.location.origin,
    })
    return (
      <div className={`yt-frame ${className}`}>
        <iframe ref={iframe} onLoad={listen}
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(src.youtube_id)}?${q}`}
                title="YouTube 影片" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    )
  }
  return <video className={className} ref={ref} src={src.url} controls playsInline preload="metadata"
                onLoadedMetadata={seek} onPlay={() => record(false)} onTimeUpdate={onTime} onEnded={() => record(true)} />
}
