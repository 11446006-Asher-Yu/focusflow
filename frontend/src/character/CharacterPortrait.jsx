import { useEffect, useState } from 'react'
import { avatarTravelPerSecond, FACING_VECTOR, walkingPose, walkingStyle } from './avatarGait.js'
import { appearanceColors, normalizeAppearance } from './appearance.js'
import './character.css'
import './avatar-layers.css'
import './avatar-motion.css'

function AvatarHead({ item }) {
  const eyewear = item.facewear === 'none' && item.accessory === 'glasses' ? 'square' : item.facewear

  return (
    <span
      className="avatar-head"
      data-hair={item.hair}
      data-face={item.face}
      data-eyes={item.eyes}
      data-brows={item.brows}
      data-mouth={item.mouth}
      data-makeup={item.makeup}
      data-headwear={item.headwear}
      data-facewear={eyewear}
      data-accessory={item.accessory}
    >
      <span className="avatar-hair-back"><span className="avatar-hair-art" /></span>
      <span className="avatar-face">
        <span className="avatar-skin-art" />
        <span className="avatar-ear avatar-ear-left" />
        <span className="avatar-ear avatar-ear-right" />
        {['left', 'right'].map((side) => (
          <span className={`avatar-eye avatar-eye-${side}`} key={side}>
            <span className="avatar-eye-open"><span className="avatar-iris" /></span>
            <span className="avatar-eye-closed" />
          </span>
        ))}
        <span className="avatar-brow avatar-brow-left" />
        <span className="avatar-brow avatar-brow-right" />
        <span className="avatar-makeup" />
        <span className="avatar-nose" />
        <span className="avatar-mouth" />
        <span className="avatar-facewear" />
      </span>
      <span className="avatar-hair-front" />
      {item.hair === 'waves' && <span className="avatar-hair-tips" />}
      <span className="avatar-hat" />
    </span>
  )
}

export default function CharacterPortrait({ appearance, preview = false }) {
  const item = normalizeAppearance(appearance)
  return (
    <span
      className={preview ? 'character-portrait character-portrait-preview' : 'character-portrait'}
      style={appearanceColors(item)}
      aria-hidden="true"
    >
      <span className="avatar-shoulders" />
      <AvatarHead item={item} />
    </span>
  )
}

function usePreviewDistance(active) {
  const [distance, setDistance] = useState(0)
  useEffect(() => {
    if (!active || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let frame
    const start = performance.now()
    function advance(now) {
      setDistance((now - start) / 1000 * avatarTravelPerSecond('slow'))
      frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [active])
  return distance
}

export function CharacterFigure({
  appearance, facing = 'down', walking = false, animated = false, blinkPhase = 0, gait = null, speaking = false,
}) {
  const item = normalizeAppearance(appearance)
  const previewDistance = usePreviewDistance(walking && animated && !gait)
  const pose = walking && animated && walkingPose(
    gait?.distance ?? previewDistance, gait?.direction ?? FACING_VECTOR[facing], gait?.stepLength,
  )
  return (
    <span
      className="character-figure"
      data-facing={facing}
      data-walking={walking}
      data-animated={animated}
      data-speaking={speaking}
      data-top={item.top}
      data-bottom={item.bottom}
      data-shoes={item.shoes}
      data-accessory={item.accessory}
      style={{ ...appearanceColors(item), ...pose && walkingStyle(pose), '--blink-phase': `${-blinkPhase}s` }}
      aria-hidden="true"
    >
      {['left', 'right'].map((side) => (
        <span className={`avatar-step avatar-step-${side}`} key={side}>
          <span className="avatar-pant-leg" />
          <span className="avatar-foot" />
        </span>
      ))}
      <span className="avatar-legs" />
      <span className="avatar-torso">
        <span className="avatar-backpack" />
        {item.hair === 'waves' && <span className="avatar-hair-far" />}
        <span className="avatar-neck" />
        <span className="avatar-arm avatar-arm-left" />
        <span className="avatar-arm avatar-arm-right" />
        <span className="avatar-chest">
          <span className="avatar-top"><span className="avatar-top-detail" /></span>
          <span className="avatar-chest-accessory" />
        </span>
        <AvatarHead item={item} />
      </span>
    </span>
  )
}
