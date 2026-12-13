// 學分幣（docs/currency-plan.md）：頁面拿到獎勵時廣播，頂部餘額與「獲得學分幣」提示會收到
const EVENT = 'ff-coins'

export const ITEM_TYPE = {
  furniture: '家具', outfit: '服裝', animation: '角色動畫', cg: '角色 CG', story: '角色劇情', map: '新地圖',
}
export const ITEM_TYPES = Object.keys(ITEM_TYPE)

// reward：後端回傳的 { amount, label, balance }；沒有獎勵時只更新餘額
export function announceReward(reward) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: reward ?? null }))
}

export function refreshCoins() {
  announceReward(null)
}

export function onCoins(handler) {
  const listener = (e) => handler(e.detail)
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}

export function newRequestId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID().replaceAll('-', '')
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
}
