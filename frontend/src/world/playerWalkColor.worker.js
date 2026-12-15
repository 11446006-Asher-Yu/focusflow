import { FRAME_COLUMNS, FRAME_ROWS, STORY_FRAMES, framePosition } from './storyMotion.js'
import { gradePlayerWalkFrame } from './playerWalkColor.js'

self.onmessage = async ({ data: { url, direction } }) => {
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Unable to load the walking atlas')
    const image = await createImageBitmap(await response.blob())
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    image.close()
    const width = canvas.width / FRAME_COLUMNS
    const height = canvas.height / FRAME_ROWS
    for (let frame = 0; frame < STORY_FRAMES; frame++) {
      const { x, y } = framePosition(frame, width, height)
      const pixels = context.getImageData(x, y, width, height)
      gradePlayerWalkFrame(pixels.data, width, height, direction, frame)
      context.putImageData(pixels, x, y)
    }
    const graded = canvas.transferToImageBitmap()
    self.postMessage(graded, [graded])
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
