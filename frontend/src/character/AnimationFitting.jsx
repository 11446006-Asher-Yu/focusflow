import StoryActor from '../world/StoryActor.jsx'
import {
  ACADEMY_ANIMATION, CLASSIC_ANIMATION, COAT_COLORS, HAIR_COLORS,
} from '../world/animationAppearance.js'
import './character-page.css'

// 色票只用來標示選項，實際顏色以人物圖為準
const COAT_SWATCH = { indigo: '#3d4b7c', moss: '#5f7d4c', plum: '#7b4a6c' }
const HAIR_SWATCH = { auburn: '#8d4a2e', cocoa: '#5b3b2b' }

const STYLES = [
  { look: CLASSIC_ANIMATION, title: '原版短髮', note: '俐落短髮與工作背心' },
  { look: ACADEMY_ANIMATION, title: '學院長髮', note: '長髮、寬袖外套，可加帽子眼鏡' },
]

// 大預覽：校園地圖上實際的樣子（會自己眨眼、擺動）
export function AnimationStage({ outfit }) {
  return (
    <section className="me-preview" aria-label="人物預覽">
      <div className="me-stage">
        <StoryActor motion="player" outfit={outfit} />
      </div>
      <p className="me-preview-note">這是你在校園地圖上的樣子</p>
    </section>
  )
}

function Swatches({ label, options, swatch, value, onPick }) {
  return (
    <div className="me-field" role="radiogroup" aria-label={label}>
      <span className="me-field-label">{label}</span>
      <div className="me-swatches">
        {Object.entries(options).map(([key, { label: name }]) => (
          <button key={key} type="button" role="radio" aria-checked={value === key}
            className="me-swatch" onClick={() => onPick(key)}>
            <span style={{ background: swatch[key] }} aria-hidden="true" />{name}
          </button>
        ))}
      </div>
    </div>
  )
}

export function AnimationOptions({ outfit, onChange, busy }) {
  return (
    <fieldset className="me-options" disabled={busy}>
      <legend>造型</legend>
      <div className="me-styles" role="radiogroup" aria-label="造型">
        {STYLES.map(({ look, title, note }) => (
          <button key={look.style} type="button" role="radio" aria-checked={outfit.style === look.style}
            className="me-style" onClick={() => onChange(outfit.style === look.style ? outfit : look)}>
            <span className="me-style-figure"><StoryActor motion="player" outfit={look} previewFrame={0} /></span>
            <strong>{title}</strong>
            <small>{note}</small>
          </button>
        ))}
      </div>
      {outfit.style === 'academy' && (
        <div className="me-academy">
          <div className="me-field">
            <span className="me-field-label">配件</span>
            <div className="me-swatches">
              <button type="button" className="me-swatch" aria-pressed={outfit.hat}
                onClick={() => onChange({ ...outfit, hat: !outfit.hat })}>貝雷帽</button>
              <button type="button" className="me-swatch" aria-pressed={outfit.glasses}
                onClick={() => onChange({ ...outfit, glasses: !outfit.glasses })}>圓框眼鏡</button>
            </div>
          </div>
          <Swatches label="外套色" options={COAT_COLORS} swatch={COAT_SWATCH} value={outfit.coat}
            onPick={(coat) => onChange({ ...outfit, coat })} />
          <Swatches label="髮色" options={HAIR_COLORS} swatch={HAIR_SWATCH} value={outfit.hair}
            onPick={(hair) => onChange({ ...outfit, hair })} />
        </div>
      )}
    </fieldset>
  )
}
