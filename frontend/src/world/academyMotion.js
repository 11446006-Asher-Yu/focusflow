import { COAT_COLORS, HAIR_COLORS } from './animationAppearance.js'
import { STORY_FRAMES } from './storyMotion.js'
import { academyGait, ACADEMY_WIDTH as width, ACADEMY_HEIGHT as height, ACADEMY_FLOOR as floor, ACADEMY_DEPTH_STRIDE } from './academyGait.js'
import wardrobeUrl from '../character/academy-preview.png'
import sideUrl from './actors/academy-rig-side.png'
import verticalUrl from './actors/academy-rig-vertical.png'

const loaded = new Map()
const rigs = new Map()
const neutral = [0, 0, 0]
const centered = (w) => (width - w) / 2
const unit = (value) => Math.max(0, Math.min(1, value))

function loadArt(url) {
  if (!loaded.has(url)) {
    const image = new Image()
    image.src = url
    loaded.set(url, image.decode().then(() => image, (error) => {
      loaded.delete(url)
      throw error
    }))
  }
  return loaded.get(url)
}

function piece(image, index, columns, split, coat = neutral, hair = neutral) {
  const cellWidth = Math.floor(image.width / columns)
  const topHeight = Math.round(image.height * split)
  const baseY = index < columns ? 0 : topHeight
  const cellHeight = index < columns ? topHeight : image.height - topHeight
  const canvas = document.createElement('canvas')
  canvas.width = cellWidth
  canvas.height = cellHeight
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(image, index % columns * cellWidth, baseY,
    cellWidth, cellHeight, 0, 0, cellWidth, cellHeight)
  const { data } = context.getImageData(0, 0, cellWidth, cellHeight)
  const bounds = [cellWidth, cellHeight, 0, 0]
  for (let y = 0; y < cellHeight; y++) for (let x = 0; x < cellWidth; x++) {
    const offset = (y * cellWidth + x) * 4
    if (data[offset + 3] < 48) continue
    bounds[0] = Math.min(x, bounds[0])
    bounds[1] = Math.min(y, bounds[1])
    bounds[2] = Math.max(x, bounds[2])
    bounds[3] = Math.max(y, bounds[3])
  }
  const [left, top, right, bottom] = bounds
  const crop = context.getImageData(left, top, right - left + 1, bottom - top + 1)
  if (coat.some(Boolean) || hair.some(Boolean)) {
    for (let i = 0; i < crop.data.length; i += 4) {
      if (!crop.data[i + 3]) continue
      const r = crop.data[i], g = crop.data[i + 1], b = crop.data[i + 2]
      const light = (r + g + b) / 3
      const warm = unit((r - b - 9) / 13)
      const dark = unit((145 - light) / 36)
      for (let channel = 0; channel < 3; channel++) {
        crop.data[i + channel] += dark * (warm * hair[channel] + (1 - warm) * coat[channel])
      }
    }
  }
  canvas.width = crop.width
  canvas.height = crop.height
  context.putImageData(crop, 0, 0)
  return canvas
}

function shade(image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = '#3527362b'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

function bend(from, knee, end, t) {
  const curve = (a, k, b) => a * (1 - t) ** 2 + (4 * k - a - b) * (1 - t) * t + b * t ** 2
  return { x: curve(from.x, knee.x, end.x), y: curve(from.y, knee.y, end.y) }
}

// Drawing a continuous textured leg along its knee and ankle keeps the cuff registered.
// The small overlap between samples hides strip boundaries as the knee flexes.
function drawLimb(context, art, root, joint, endPoint, w) {
  const count = 11
  let previous = root
  for (let i = 0; i < count; i++) {
    const end = bend(root, joint, endPoint, (i + 1) / count)
    const dx = end.x - previous.x, dy = end.y - previous.y
    const length = Math.hypot(dx, dy)
    context.save()
    context.translate(previous.x, previous.y)
    context.rotate(-Math.atan2(dx, dy))
    context.drawImage(art, 0, art.height * i / count, art.width, art.height / count,
      -w / 2, i === 0 ? 0 : -1.6, w, length + 1.6)
    context.restore()
    previous = end
  }
}

function drawLeg(context, rig, hip, foot, rear) {
  const trousers = rear && rig.side ? rig.farTrouser : rig.trouser
  const boot = rear && rig.side ? rig.farBoot : rig.boot
  const bootHeight = rig.side ? 65 : 64
  const bootWidth = rig.side ? Math.min(91, boot.width * bootHeight / boot.height) : 50
  const bendAmount = foot.lift * (rig.side ? .6 : .1)
  const ankle = { x: foot.x, y: foot.y - bootHeight * .61 }
  const knee = { x: (hip.x + ankle.x) / 2 + bendAmount, y: (hip.y + ankle.y) / 2 - foot.lift * .17 }
  context.save()
  context.translate(foot.x, foot.y)
  context.rotate(foot.pitch)
  context.drawImage(boot, -bootWidth * (rig.side ? .36 : .5), -bootHeight, bootWidth, bootHeight)
  context.restore()
  drawLimb(context, trousers, hip, knee, ankle, rig.side ? 65 : 57)
}

function drawArm(context, image, x, y, angle, mirror, scale = 1) {
  const armHeight = 178 * scale
  const armWidth = Math.min(68, image.width * 178 / image.height)
  context.save()
  context.translate(x, y)
  if (mirror) context.scale(-1, 1)
  const upper = armHeight * .5
  const lowerAngle = angle - Math.max(0, Math.abs(angle) - .06) * .7
  const shoulder = { x: 0, y: -12 }
  const elbow = { x: Math.sin(angle) * upper, y: Math.cos(angle) * upper - 12 }
  const hand = { x: elbow.x + Math.sin(lowerAngle) * upper, y: elbow.y + Math.cos(lowerAngle) * upper }
  drawLimb(context, image, shoulder, elbow, hand, armWidth)
  context.restore()
}

function drawCore(context, rig, x, rise, lag, outfit) {
  const coreHeight = 322
  const coreWidth = rig.core.width * coreHeight / rig.core.height
  const top = 49 - rise
  context.save()
  context.translate(x, 0)
  context.transform(1, 0, lag, 1, -155 * lag, 0)
  context.drawImage(rig.core, centered(coreWidth), top, coreWidth, coreHeight)
  if (outfit.glasses && !rig.rear) {
    if (rig.side) context.drawImage(rig.wardrobe, 963, 590, 123, 120, 257, top + 58, 27, 25)
    else context.drawImage(rig.wardrobe, 906, 590, 384, 120, 197, top + 56, 86, 27)
  }
  if (outfit.hat) context.drawImage(rig.wardrobe, 923, 180, 358, 212,
    rig.side ? 183 : 173, top - 37, rig.side ? 114 : 130, 74)
  context.restore()
}

function drawRig(context, rig, frame, outfit, weight, idleFrame) {
  const gait = academyGait(frame, weight)
  const horizontal = rig.side ? 1 : 0
  const depth = rig.side ? 0 : rig.rear ? -ACADEMY_DEPTH_STRIDE : ACADEMY_DEPTH_STRIDE
  const feet = gait.feet.map((foot, index) => ({
    ...foot,
    x: 240 + (index ? 1 : -1) * (rig.side ? 9 : 40) + horizontal * foot.along,
    y: (rig.side ? floor : floor - 8) + depth * foot.along - foot.lift * (rig.side ? 1 : .78),
    pitch: rig.side ? foot.pitch : 0,
  }))
  const hipX = 240 + gait.sway
  const hipY = 315 - gait.rise
  const hip = (index) => ({ x: hipX + (index ? 1 : -1) * (rig.side ? 7 : 38), y: hipY })
  const breath = (1 - weight) * 2 * Math.sin(idleFrame * Math.PI / (STORY_FRAMES / 2))
  context.save()
  if (rig.mirror) {
    context.translate(width, 0)
    context.scale(-1, 1)
  }
  if (rig.side) {
    drawLeg(context, rig, hip(0), feet[0], true)
    drawArm(context, rig.farArm, hipX + 18, 180 - gait.rise - breath, -gait.swing, false)
    drawLeg(context, rig, hip(1), feet[1], false)
    drawCore(context, rig, gait.sway, gait.rise + breath, gait.lag, outfit)
    drawArm(context, rig.arm, hipX + 5, 178 - gait.rise - breath, gait.swing, false)
  } else {
    const far = feet[0].y < feet[1].y ? 0 : 1
    drawLeg(context, rig, hip(far), feet[far], true)
    drawLeg(context, rig, hip(1 - far), feet[1 - far], false)
    drawArm(context, rig.arm, hipX - 67, 190 - gait.rise - breath,
      gait.swing * .38 - .13, false, 1 + gait.swing * .22)
    drawArm(context, rig.arm, hipX + 67, 190 - gait.rise - breath,
      gait.swing * .38 - .13, true, 1 - gait.swing * .22)
    drawCore(context, rig, gait.sway, gait.rise + breath, gait.lag, outfit)
  }
  context.restore()
}

function loadRig(direction, outfit) {
  const side = direction === 'left' || direction === 'right'
  const rear = direction === 'up'
  const key = [side ? 'side' : direction, outfit.coat, outfit.hair].join(':')
  if (!rigs.has(key)) {
    const promise = Promise.all([loadArt(side ? sideUrl : verticalUrl), loadArt(wardrobeUrl)]).then(([atlas, wardrobe]) => {
      const coat = COAT_COLORS[outfit.coat].delta
      const hair = HAIR_COLORS[outfit.hair].delta
      const columns = side ? 2 : 3
      const pick = (index, outer = neutral, head = neutral) => piece(atlas, index, columns, side ? .56 : .55, outer, head)
      const core = pick(rear ? 1 : 0, coat, hair)
      const arm = pick(side ? 1 : 2, coat)
      const trouser = pick(side ? 2 : 3)
      const boot = pick(side ? 3 : rear ? 5 : 4)
      return { core, arm, trouser, boot, wardrobe, side, rear,
        farArm: shade(arm), farTrouser: shade(trouser), farBoot: shade(boot) }
    })
    promise.catch(() => rigs.delete(key))
    if (rigs.size >= 9) rigs.delete(rigs.keys().next().value)
    rigs.set(key, promise)
  }
  return rigs.get(key)
}

const sheets = new Map()
export function academyMapSheet(clip, outfit) {
  const key = [clip, outfit.hat, outfit.glasses, outfit.coat, outfit.hair].join(':')
  const existing = sheets.get(key)
  if (existing && (!existing.retryAt || existing.retryAt > Date.now())) return existing
  const [motion, direction] = clip.split('-')
  const sheet = { ready: false, width, height }
  sheet.loaded = loadRig(direction, outfit).then((parts) => {
    const rig = { ...parts, mirror: direction === 'left' }
    sheet.paint = (context, frame, options) => {
      drawRig(context, rig, frame, outfit, options?.weight ?? (motion === 'walk' ? 1 : 0), options?.idleFrame ?? frame)
    }
    sheet.ready = true
  })
  sheet.loaded.catch(() => {
    sheet.retryAt = Date.now() + 1500
  })
  if (sheets.size >= 24) sheets.delete(sheets.keys().next().value)
  sheets.set(key, sheet)
  return sheet
}
