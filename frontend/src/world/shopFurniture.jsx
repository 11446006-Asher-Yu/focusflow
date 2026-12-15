import { useEffect, useState } from 'react'
import { api } from '../api.js'

// 商店買的家具：圖片 API 要登入憑證，<img src> 帶不了 Authorization，所以抓成 blob。
// 同一件家具在房間裡擺好幾個時共用同一份圖片。
const cache = new Map()

function loadImage(itemId) {
  if (!cache.has(itemId)) {
    const token = localStorage.getItem('ff_token')
    cache.set(itemId, fetch(`/api/shop/items/${itemId}/image`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? URL.createObjectURL(b) : null))
      .catch(() => null)
      .then((url) => { if (!url) cache.delete(itemId); return url }))
  }
  return cache.get(itemId)
}

export function ShopFurnitureImage({ itemId }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let alive = true
    loadImage(itemId).then((value) => { if (alive) setUrl(value) })
    return () => { alive = false }
  }, [itemId])
  return url ? <img src={url} alt="" draggable={false} /> : <span className="studio-item-loading" aria-hidden="true" />
}

// 自己在商店買的家具（工作室「我購買的商品」）
export function useOwnedFurniture(enabled) {
  const [items, setItems] = useState([])
  useEffect(() => {
    if (!enabled) return undefined
    let alive = true
    api('/api/me/items').then((res) => {
      if (alive && res.ok) setItems(res.data.items.filter((i) => i.item_type === 'furniture' && i.has_image))
    })
    return () => { alive = false }
  }, [enabled])
  return items
}
