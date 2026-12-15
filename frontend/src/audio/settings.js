// 聲音設定：音效／配樂兩個開關＋音量，存在瀏覽器（localStorage），各頁共用
import { useSyncExternalStore } from 'react'

const KEY = 'focusflow:sound:v1'
// 預設：音效開、配樂關（教室、圖書館裡不會突然出聲）
export const DEFAULT_SOUND = Object.freeze({ sfx: true, music: false, volume: 0.6 })

function read() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? 'null')
    if (!saved || typeof saved !== 'object') return DEFAULT_SOUND
    return Object.freeze({
      sfx: typeof saved.sfx === 'boolean' ? saved.sfx : DEFAULT_SOUND.sfx,
      music: typeof saved.music === 'boolean' ? saved.music : DEFAULT_SOUND.music,
      volume: Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : DEFAULT_SOUND.volume,
    })
  } catch {
    return DEFAULT_SOUND
  }
}

let current = typeof window === 'undefined' ? DEFAULT_SOUND : read()
const listeners = new Set()

export function getSound() {
  return current
}

export function setSound(patch) {
  current = Object.freeze({ ...current, ...patch })
  try { window.localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* 私密模式存不了也沒關係 */ }
  listeners.forEach((listener) => listener(current))
}

export function onSound(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// 另一個分頁改了設定，這個分頁也跟著更新
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return
    current = read()
    listeners.forEach((listener) => listener(current))
  })
}

export function useSound() {
  return useSyncExternalStore(onSound, getSound, () => DEFAULT_SOUND)
}
