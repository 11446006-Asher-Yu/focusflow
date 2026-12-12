import { appearanceColors, normalizeAppearance } from './appearance.js'
import './character.css'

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
      <span className="avatar-hair-back" />
      <span className="avatar-face">
        <span className="avatar-ear avatar-ear-left" />
        <span className="avatar-ear avatar-ear-right" />
        <span className="avatar-eye avatar-eye-left" />
        <span className="avatar-eye avatar-eye-right" />
        <span className="avatar-brow avatar-brow-left" />
        <span className="avatar-brow avatar-brow-right" />
        <span className="avatar-makeup" />
        <span className="avatar-nose" />
        <span className="avatar-mouth" />
        <span className="avatar-facewear" />
      </span>
      <span className="avatar-hair-front" />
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

export function CharacterFigure({ appearance, facing = 'down', walking = false }) {
  const item = normalizeAppearance(appearance)
  return (
    <span
      className="character-figure"
      data-facing={facing}
      data-walking={walking}
      data-top={item.top}
      data-bottom={item.bottom}
      data-shoes={item.shoes}
      data-accessory={item.accessory}
      style={appearanceColors(item)}
      aria-hidden="true"
    >
      <span className="avatar-backpack" />
      <span className="avatar-legs" />
      <span className="avatar-foot avatar-foot-left" />
      <span className="avatar-foot avatar-foot-right" />
      <span className="avatar-arm avatar-arm-left" />
      <span className="avatar-arm avatar-arm-right" />
      <span className="avatar-top"><span className="avatar-top-detail" /></span>
      <span className="avatar-chest-accessory" />
      <AvatarHead item={item} />
    </span>
  )
}
