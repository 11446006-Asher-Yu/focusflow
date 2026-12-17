import { fetchImage } from '../api.js'

// Send a small rendered image, never the login token, into the Unity frame.
export async function unityImage(path) {
  const url = await fetchImage(path)
  if (!url) return null
  try {
    const image = await new Promise((resolve, reject) => {
      const picture = new Image()
      picture.onload = () => resolve(picture)
      picture.onerror = reject
      picture.src = url
    })
    const ratio = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/png').split(',')[1]
    if (data.length <= 1800000) return data
    const smaller = document.createElement('canvas')
    smaller.width = Math.max(1, Math.floor(canvas.width / 2))
    smaller.height = Math.max(1, Math.floor(canvas.height / 2))
    smaller.getContext('2d').drawImage(canvas, 0, 0, smaller.width, smaller.height)
    return smaller.toDataURL('image/png').split(',')[1]
  } finally { URL.revokeObjectURL(url) }
}
