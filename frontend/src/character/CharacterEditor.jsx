import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_LANDING, useAuth } from '../auth.jsx'
import { Layout } from '../pages/Dashboard.jsx'
import CharacterPortrait, { CharacterFigure } from './CharacterPortrait.jsx'
import ActorLayerPreview from './ActorLayerPreview.jsx'
import { AnimationOptions, AnimationStage } from './AnimationFitting.jsx'
import { CLASSIC_ANIMATION, animationAppearance } from '../world/animationAppearance.js'
import {
  CHARACTER_FIELDS, CHARACTER_GROUPS, DEFAULT_APPEARANCE, LOOK_PRESETS, normalizeAppearance,
} from './appearance.js'

const EMPTY_LOOKS = [null, null, null]
const CLOTHING_FIELDS = new Set(['top', 'bottom', 'shoes', 'accessory'])

function OptionPicker({ field, appearance, busy, onChoose }) {
  const { label, options } = CHARACTER_FIELDS[field]
  const isColor = Boolean(options[0].color)
  return (
    <fieldset disabled={busy} className="atelier-options">
      <legend>{label}</legend>
      <div className={`atelier-option-grid${isColor ? ' is-colors' : ''}`}>
        {options.map(({ id, label: title, color }) => (
          <button
            key={id}
            type="button"
            aria-pressed={appearance[field] === id}
            className="atelier-option"
            onClick={() => onChoose(field, id)}
          >
            {color
              ? <span className="atelier-swatch" style={{ '--swatch': color }} />
              : CLOTHING_FIELDS.has(field)
                ? <CharacterFigure appearance={{ ...appearance, [field]: id }} />
                : <CharacterPortrait appearance={{ ...appearance, [field]: id }} />}
            <span>{title}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function Wardrobe({ looks, onChange, onApply, appearance, busy }) {
  return (
    <fieldset className="atelier-wardrobe" disabled={busy}>
      <legend>我的衣櫥</legend>
      {looks.map((look, index) => (
        <div className="atelier-look" key={index}>
          <CharacterPortrait appearance={look?.appearance} />
          <div className="atelier-look-info">
            {look
              ? <label>
                <span className="atelier-visually-hidden">造型 {index + 1} 名稱</span>
                <input
                  value={look.name}
                  maxLength={20}
                  onChange={(event) => onChange(index, { ...look, name: event.target.value })}
                />
              </label>
              : <p>造型 {index + 1} 尚未儲存</p>}
            <div className="atelier-look-actions">
              {look && <button className="ghost" type="button" onClick={() => onApply(look.appearance)}>試穿</button>}
              <button
                className="ghost"
                type="button"
                onClick={() => onChange(index, { name: look?.name.trim() || `造型 ${index + 1}`, appearance })}
              >
                {look ? '更新這套' : '收進衣櫥'}
              </button>
              {look && <button className="linkish" type="button" onClick={() => onChange(index, null)}>清除</button>}
            </div>
          </div>
        </div>
      ))}
    </fieldset>
  )
}

export default function CharacterPage() {
  const { user, updateUser } = useAuth()
  const [appearance, setAppearance] = useState(() => normalizeAppearance(user.character))
  const [looks, setLooks] = useState(user.character?.looks ?? EMPTY_LOOKS)
  const [group, setGroup] = useState(CHARACTER_GROUPS[0].id)
  const [field, setField] = useState(CHARACTER_GROUPS[0].fields[0])
  const [animation, setAnimation] = useState(() => animationAppearance(user.character?.animation))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const activeGroup = CHARACTER_GROUPS.find(({ id }) => id === group)
  const currentAppearance = normalizeAppearance(user.character)
  const saved = Boolean(user.character)
    && Object.keys(appearance).every((key) => currentAppearance[key] === appearance[key])
    && JSON.stringify(looks) === JSON.stringify(user.character.looks ?? EMPTY_LOOKS)
    && JSON.stringify(animation) === JSON.stringify(animationAppearance(user.character.animation))

  if (!['teacher', 'student'].includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />

  function apply(nextAppearance) {
    setAppearance(normalizeAppearance(nextAppearance))
    if (nextAppearance.animation) setAnimation(animationAppearance(nextAppearance.animation))
    setMessage(null)
  }

  function changeAnimation(next) {
    setAnimation(next)
    setMessage(null)
  }

  function changeLook(index, look) {
    setLooks((previous) => previous.map((item, idx) => idx === index ? look : item))
    setMessage(null)
  }

  async function save(event) {
    event.preventDefault()
    if (busy || saved) return
    setBusy(true)
    setMessage(null)
    const response = await api('/api/auth/me/character', {
      method: 'PUT',
      body: { ...appearance, animation, looks: looks.map((look, i) => look && { ...look, name: look.name.trim() || `造型 ${i + 1}` }) },
    })
    setBusy(false)
    if (!response.ok) {
      setMessage({ error: true, text: errorMessage(response) })
      return
    }
    const { character } = response.data.user
    updateUser((current) => ({ ...current, character }))
    setAppearance(normalizeAppearance(character))
    setAnimation(animationAppearance(character.animation))
    setLooks(character.looks ?? EMPTY_LOOKS)
    setMessage({ error: false, text: '人物與衣櫥已儲存' })
  }

  return (
    <Layout>
      <div className="atelier">
        <Link className="atelier-back" to={ROLE_LANDING[user.role]}>← 回校園地圖</Link>
        <h1>我的人物</h1>
        <form className="atelier-grid" onSubmit={save}>
          <AnimationStage outfit={animation} />
          <section className="atelier-controls" aria-label="換裝選項">
            <AnimationOptions outfit={animation} onChange={changeAnimation} busy={busy} />
            <details className="atelier-portrait-options">
              <summary>個人肖像與衣櫥</summary>
              <CharacterPortrait appearance={appearance} preview />
              <div className="atelier-categories" aria-label="換裝分類">
                {[...CHARACTER_GROUPS, { id: 'wardrobe', label: '衣櫥' }].map(({ id, label, fields }) => (
                  <button key={id} type="button" className="ghost" aria-pressed={group === id} disabled={busy} onClick={() => {
                    setGroup(id)
                    if (fields) setField(fields[0])
                  }}>{label}</button>
                ))}
              </div>
              {activeGroup ? (
                <>
                  <div className="atelier-subcategories" aria-label={activeGroup.label}>
                    {activeGroup.fields.map((name) => (
                      <button key={name} type="button" aria-pressed={name === field} disabled={busy} onClick={() => setField(name)}>
                        {CHARACTER_FIELDS[name].label}
                      </button>
                    ))}
                  </div>
                  <OptionPicker field={field} appearance={appearance} busy={busy}
                    onChoose={(name, value) => apply({ ...appearance, [name]: value })} />
                </>
              ) : <Wardrobe looks={looks} onChange={changeLook} onApply={apply} appearance={{ ...appearance, animation }} busy={busy} />}
              <div className="atelier-presets" aria-label="套用整套風格">
                {LOOK_PRESETS.map(({ label, appearance: preset }) => (
                  <button className="ghost" type="button" key={label} onClick={() => apply(preset)} disabled={busy}>{label}</button>
                ))}
              </div>
            </details>
            <div className="atelier-save">
              <button type="submit" disabled={busy || saved}>{busy ? '儲存中…' : '儲存人物'}</button>
              <button className="linkish" type="button" disabled={busy} onClick={() => apply({ ...DEFAULT_APPEARANCE, animation: CLASSIC_ANIMATION })}>重設外觀</button>
              {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'ok'}>{message.text}</p>}
            </div>
          </section>
        </form>
        <ActorLayerPreview />
      </div>
    </Layout>
  )
}
