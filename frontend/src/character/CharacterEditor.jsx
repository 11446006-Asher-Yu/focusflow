import { useState } from 'react'
import { api, errorMessage } from '../api.js'
import { useAuth } from '../auth.jsx'
import CharacterPortrait from './CharacterPortrait.jsx'
import { APPEARANCE_FIELDS, DEFAULT_APPEARANCE } from './appearance.js'

export function CharacterEditor() {
  const { user, updateUser } = useAuth()
  const [appearance, setAppearance] = useState(user.character ?? DEFAULT_APPEARANCE)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const isSaved = APPEARANCE_FIELDS.every(({ name }) => appearance[name] === user.character?.[name])

  async function save(event) {
    event.preventDefault()
    if (busy || isSaved) return
    setBusy(true)
    setMessage(null)
    const response = await api('/api/auth/me/character', { method: 'PUT', body: appearance })
    setBusy(false)
    if (!response.ok) {
      setMessage({ error: true, text: errorMessage(response) })
      return
    }
    const { character } = response.data.user
    updateUser((current) => ({ ...current, character }))
    setAppearance(character)
    setMessage({ error: false, text: '人物已儲存' })
  }

  function choose(name, value) {
    setAppearance((current) => ({ ...current, [name]: value }))
    setMessage(null)
  }

  return (
    <section className="panel" id="character" aria-labelledby="character-heading">
      <h3 id="character-heading">我的人物</h3>
      <form className="form" onSubmit={save}>
        <div className="character-editor">
          <figure className="character-preview">
            <CharacterPortrait appearance={appearance} preview />
            <figcaption>人物預覽</figcaption>
          </figure>
          <div className="character-fields">
            {APPEARANCE_FIELDS.map(({ name, label, options }) => (
              <label key={name}>
                {label}
                <select value={appearance[name]} disabled={busy} onChange={(event) => choose(name, event.target.value)}>
                  {Object.entries(options).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
        <div className="character-actions">
          <button type="submit" disabled={busy || isSaved}>{busy ? '儲存中…' : '儲存人物'}</button>
          <button type="button" className="ghost" disabled={busy} onClick={() => {
            setAppearance(DEFAULT_APPEARANCE)
            setMessage(null)
          }}>套用預設外觀</button>
        </div>
        {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'ok'}>{message.text}</p>}
      </form>
    </section>
  )
}
