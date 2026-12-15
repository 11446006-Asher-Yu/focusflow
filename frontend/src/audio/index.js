// 聲音的對外入口：頁面只從這裡 import
import { useEffect } from 'react'
import { requestMusic } from './engine.js'

export { sfx, blip, requestMusic, requestAmbience } from './engine.js'
export { useSound, getSound, setSound } from './settings.js'

// 頁面在畫面上時放指定的配樂（campus／plaza／studio／library／home），離開就停
export function useMusic(theme) {
  useEffect(() => (theme ? requestMusic(theme) : undefined), [theme])
}
