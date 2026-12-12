import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_LANDING, useAuth } from '../auth.jsx'
import { Layout } from '../pages/Dashboard.jsx'
import { AnimationOptions, AnimationStage } from './AnimationFitting.jsx'
import { CLASSIC_ANIMATION, animationAppearance } from '../world/animationAppearance.js'
import { normalizeAppearance } from './appearance.js'

const EMPTY_LOOKS = [null, null, null]

// 我的人物：只調整校園地圖上走動的人物。頭像（肖像）與衣櫥的編輯已移除，
// 儲存時原樣帶回已存的肖像與衣櫥，不會被清掉。
export default function CharacterPage() {
  const { user, updateUser } = useAuth()
  const [animation, setAnimation] = useState(() => animationAppearance(user.character?.animation))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const saved = Boolean(user.character)
    && JSON.stringify(animation) === JSON.stringify(animationAppearance(user.character.animation))

  if (!['teacher', 'student'].includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />

  function changeAnimation(next) {
    setAnimation(next)
    setMessage(null)
  }

  async function save(event) {
    event.preventDefault()
    if (busy || saved) return
    setBusy(true)
    setMessage(null)
    const response = await api('/api/auth/me/character', {
      method: 'PUT',
      body: {
        ...normalizeAppearance(user.character),
        animation,
        looks: user.character?.looks ?? EMPTY_LOOKS,
      },
    })
    setBusy(false)
    if (!response.ok) {
      setMessage({ error: true, text: errorMessage(response) })
      return
    }
    const { character } = response.data.user
    updateUser((current) => ({ ...current, character }))
    setAnimation(animationAppearance(character.animation))
    setMessage({ error: false, text: '人物已儲存' })
  }

  return (
    <Layout>
      <div className="atelier">
        <Link className="atelier-back" to={ROLE_LANDING[user.role]}>← 回校園地圖</Link>
        <h1>我的人物</h1>
        <p className="atelier-lead">選一個造型，儲存後校園地圖上的你就會換上。</p>
        <form className="atelier-grid" onSubmit={save}>
          <AnimationStage outfit={animation} />
          <section className="atelier-controls" aria-label="換裝選項">
            <AnimationOptions outfit={animation} onChange={changeAnimation} busy={busy} />
            <div className="atelier-save">
              <button type="submit" disabled={busy || saved}>{busy ? '儲存中…' : '儲存人物'}</button>
              <button className="linkish" type="button" disabled={busy} onClick={() => changeAnimation(CLASSIC_ANIMATION)}>重設外觀</button>
              {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'ok'}>{message.text}</p>}
            </div>
          </section>
        </form>
      </div>
    </Layout>
  )
}
