import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import './unity-world.css'
import { unityWorldPath } from './unityConfig.js'

const UnityWorld = forwardRef(function UnityWorld({ map, config, onEvent, stick }, ref) {
  const frame = useRef(null)
  const latest = useRef({ config, onEvent })
  const steering = useRef(null)
  const images = useRef(new Map())
  latest.current = { config, onEvent }
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const source = new URL(unityWorldPath || '/unity-world/index.html', window.location.origin)
  source.searchParams.set('map', map)

  useImperativeHandle(ref, () => ({
    interact() {
      frame.current?.contentWindow?.postMessage({ type: 'focusflow-command', command: 'interact' }, window.location.origin)
    },
    steer(vector) { steering.current = vector },
    image(id, data) {
      images.current.set(id, data)
      if (ready) frame.current?.contentWindow?.postMessage({ type: 'focusflow-image', id, data }, window.location.origin)
    },
    tap(x, y) {
      const bounds = frame.current?.getBoundingClientRect()
      if (!bounds?.width || !bounds.height) return
      frame.current.contentWindow?.postMessage({ type: 'focusflow-command', command: 'tap',
        point: { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height } }, window.location.origin)
    },
  }), [ready])

  useEffect(() => {
    if (ready) for (const [id, data] of images.current)
      frame.current?.contentWindow?.postMessage({ type: 'focusflow-image', id, data }, window.location.origin)
  }, [ready])

  useEffect(() => {
    if (!ready) return
    let active = false
    const timer = setInterval(() => {
      const vector = stick?.current ?? steering.current
      if (!vector && !active) return
      active = Boolean(vector)
      frame.current?.contentWindow?.postMessage({ type: 'focusflow-command', command: 'steer',
        point: { x: (vector?.x || 0) / 52, y: -(vector?.y || 0) / 52 } }, window.location.origin)
    }, 50)
    return () => clearInterval(timer)
  }, [ready, stick])

  useEffect(() => {
    function receive(event) {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return
      const data = event.data
      if (!data || data.type !== 'focusflow-world' || data.map !== map) return
      if (data.kind === 'ready') {
        setReady(true)
        frame.current.contentWindow.postMessage({ type: 'focusflow-config', config: latest.current.config }, window.location.origin)
      } else if (data.kind === 'error') setFailed(true)
      else latest.current.onEvent?.(data)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [map])

  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ type: 'focusflow-config', config }, window.location.origin)
  }, [ready, config])

  if (source.origin !== window.location.origin) return <p role="alert">Unity 場景必須與 FocusFlow 位於相同網站。</p>
  return (
    <div className="unity-world" data-ready={ready}>
      <iframe ref={frame} src={source.href} title={map === 'studio' ? 'Unity 個人工作室' : 'Unity 校園地圖'}
        className="unity-world-frame" allow="fullscreen" onError={() => setFailed(true)} />
      {failed && <p className="unity-world-error" role="alert">Unity 場景載入失敗，請重新整理後再試。</p>}
    </div>
  )
})

export default UnityWorld
