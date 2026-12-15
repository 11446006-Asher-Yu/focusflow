import test from 'node:test'
import assert from 'node:assert/strict'

// 模擬瀏覽器的 localStorage：同一個 store 代表「重新整理前後」同一台電腦
const store = new Map()
globalThis.window = {
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
  addEventListener() {},
}

test('聲音設定會記住，重新整理（重新載入模組）後不會還原預設', async () => {
  const first = await import('./settings.js?load=1')
  assert.deepEqual({ ...first.getSound() }, { sfx: true, music: false, volume: 0.6 })
  first.setSound({ sfx: false, music: true, volume: 0.25 })
  const reloaded = await import('./settings.js?load=2')
  assert.deepEqual({ ...reloaded.getSound() }, { sfx: false, music: true, volume: 0.25 })
})

test('存的資料壞掉時退回預設，音量超出範圍會被夾住', async () => {
  store.set('focusflow:sound:v1', '{bad json')
  assert.deepEqual({ ...(await import('./settings.js?load=3')).getSound() }, { sfx: true, music: false, volume: 0.6 })
  store.set('focusflow:sound:v1', JSON.stringify({ sfx: false, volume: 5 }))
  assert.deepEqual({ ...(await import('./settings.js?load=4')).getSound() }, { sfx: false, music: false, volume: 1 })
})
