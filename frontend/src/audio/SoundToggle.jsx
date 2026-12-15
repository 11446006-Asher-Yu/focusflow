import { useEffect, useId, useRef, useState } from 'react'
import { setSound, useSound } from './settings.js'
import './sound.css'

function SpeakerIcon({ muted }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      {muted ? <path d="m16 9 5 6m0-6-5 6" /> : <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></>}
    </svg>
  )
}

function SoundControls({ sound }) {
  return (
    <>
      <label><input type="checkbox" checked={sound.sfx} onChange={(e) => setSound({ sfx: e.target.checked })} />音效</label>
      <label><input type="checkbox" checked={sound.music} onChange={(e) => setSound({ music: e.target.checked })} />配樂</label>
      <label className="sound-volume">音量
        <input type="range" min="0" max="1" step="0.05" value={sound.volume} onChange={(e) => setSound({ volume: Number(e.target.value) })} />
      </label>
    </>
  )
}

// 頭像選單裡的「聲音」：點一下在選單內展開設定，不離開頁面
export function SoundMenuItem() {
  const sound = useSound()
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="menu-sound">
      <button type="button" role="menuitem" className="menu-sound-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span>聲音</span><span className="menu-sound-state">{open ? '收起' : soundSummary(sound)}</span>
      </button>
      {open && <div className="menu-sound-panel" id={id} role="group" aria-label="聲音設定"><SoundControls sound={sound} /></div>}
    </div>
  )
}

function soundSummary(sound) {
  if (!sound.sfx && !sound.music) return '靜音'
  return [sound.sfx && '音效', sound.music && '配樂'].filter(Boolean).join('＋')
}

// 聲音開關：音效／配樂兩個開關＋音量，設定記在瀏覽器（全螢幕的地圖與工作室用）
export default function SoundToggle({ className = '' }) {
  const sound = useSound()
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const id = useId()
  const muted = !sound.sfx && !sound.music
  useEffect(() => {
    if (!open) return undefined
    const away = (event) => { if (!box.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape, true) }
  }, [open])
  return (
    <div className={`sound-toggle ${className}`} ref={box}>
      <button type="button" className="ghost sound-toggle-button" aria-expanded={open} aria-controls={id}
        aria-label="聲音設定" title="聲音設定" onClick={() => setOpen((v) => !v)}>
        <SpeakerIcon muted={muted} /><span className="sound-toggle-label">聲音</span>
      </button>
      {open && (
        <div className="sound-panel" id={id} role="group" aria-label="聲音設定">
          <SoundControls sound={sound} />
        </div>
      )}
    </div>
  )
}
