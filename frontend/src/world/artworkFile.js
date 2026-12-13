export async function artworkFile(file) {
  if (!file) return null
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('請選擇小於 12 MB 的 JPEG、PNG 或 WebP 圖片。')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 760 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const image = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', .77))
    if (!image || image.size > 256 * 1024) throw new Error('這張圖片較大，請選擇較小的圖片。')
    return image
  } finally {
    bitmap.close()
  }
}
