import { DEFAULT_APPEARANCE } from './appearance.js'
import './character.css'

const SKIN_COLORS = { light: '#f5cfb0', warm: '#dfad86', tan: '#ad6e4f', deep: '#78452f' }
const OUTFIT_COLORS = { clay: '#aa513c', pine: '#386e5c', indigo: '#445c92', plum: '#874976' }

export default function CharacterPortrait({ appearance = DEFAULT_APPEARANCE, preview = false }) {
  const { hair, skin, outfit, accessory } = appearance
  return (
    <span
      className={preview ? 'character-portrait character-portrait-preview' : 'character-portrait'}
      data-hair={hair}
      data-accessory={accessory}
      style={{ '--skin': SKIN_COLORS[skin], '--outfit': OUTFIT_COLORS[outfit] }}
      aria-hidden="true"
    >
      <span className="character-hair-back" />
      <span className="character-shirt" />
      <span className="character-neck" />
      <span className="character-face">
        <span className="character-eyes" />
        <span className="character-mouth" />
      </span>
      <span className="character-hair" />
      <span className="character-accessory" />
    </span>
  )
}
