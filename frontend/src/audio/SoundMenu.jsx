import { useId, useState } from 'react'
import { setSound, useSound } from './settings.js'
import './sound.css'

function soundSummary(sound) {
  if (!sound.sfx && !sound.music) return '靜音'
  return [sound.sfx && '音效', sound.music && '配樂'].filter(Boolean).join('＋')
}

// 頭像選單裡的「聲音」：點一下在選單內展開音效／配樂／音量，設定記在瀏覽器（重新整理也不會還原）
export function SoundMenuItem() {
  const sound = useSound()
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="menu-sound">
      <button type="button" role="menuitem" className="menu-sound-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span>聲音</span><span className="menu-sound-state">{open ? '收起' : soundSummary(sound)}</span>
      </button>
      {open && (
        <div className="menu-sound-panel" id={id} role="group" aria-label="聲音設定">
          <label><input type="checkbox" checked={sound.sfx} onChange={(e) => setSound({ sfx: e.target.checked })} />音效</label>
          <label><input type="checkbox" checked={sound.music} onChange={(e) => setSound({ music: e.target.checked })} />配樂</label>
          <label className="sound-volume">音量
            <input type="range" min="0" max="1" step="0.05" value={sound.volume} onChange={(e) => setSound({ volume: Number(e.target.value) })} />
          </label>
        </div>
      )}
    </div>
  )
}
