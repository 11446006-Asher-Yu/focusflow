import { useCallback, useEffect, useRef, useState } from 'react'
import { Portrait, sceneBackground, TypedDialogue, useSpeakerHop } from './DialogueTheatre.jsx'
import { requestAmbience, requestMusic, sfx, setSound, useSound } from '../audio/index.js'
import { tokenStore } from '../api.js'
import { STORY_HOME } from './storyMeta.js'
import './story-scene.css'

// 商店買的「角色劇情」在對話框裡播放：校園地圖跟角色對話時觸發，錢包看過後也能回顧。
// content：{ host, mood, lines: [{ speaker, text, cg? }] }
//   host：觸發的角色，也決定場景背景（小傅＝廣場、老師＝教學館、阿棠＝圖書館）
//   mood：night／sunset／rain／afternoon，決定背景色調與天氣特效、配樂、環境音
//   cg：讀到這句之前展開劇情 CG（商品有上傳圖片時）；CG 展開後背景換成 CG、配樂換成高潮版
const MUSIC = { night: 'storyNight', sunset: 'storySunset', rain: 'storyRain', afternoon: 'storyAfternoon' }
const ACTOR = { 小傅: 'junior', 阿棠: 'librarian', 老師: 'teacher', 你: 'player' }
const NARRATOR = new Set(['旁白', '敘述'])

// 台詞的語氣決定表情與說話節奏：問句在想、驚嘆或道謝是開心、其他平常
function moodOf(text) {
  if (/[？?]$/.test(text)) return 'think'
  if (/[！!]|謝謝|太好|哇|好耶|哈/.test(text)) return 'warm'
  if (/你看|這是|拿好|開門/.test(text)) return 'gesture'
  return 'rest'
}

// CG 要登入才拿得到（<img src> 帶不了憑證）：抓成 blob 再顯示
function useCg(itemId, enabled) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    if (!enabled) return undefined
    let alive = true
    let made = null
    const token = tokenStore.get()
    fetch(`/api/shop/items/${itemId}/image`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (alive && b) { made = URL.createObjectURL(b); setUrl(made) } })
      .catch(() => {})
    return () => { alive = false; if (made) URL.revokeObjectURL(made) }
  }, [itemId, enabled])
  return url
}

export default function StoryScene({ item, playerName, onClose, onFinished }) {
  const content = item.content ?? {}
  const lines = content.lines ?? []
  const host = content.host in STORY_HOME ? content.host : 'junior'
  const mood = content.mood in MUSIC ? content.mood : 'afternoon'
  const cgAt = item.has_image ? Math.max(0, lines.findIndex((l) => l.cg)) : -1
  const [index, setIndex] = useState(0)
  const [textHidden, setTextHidden] = useState(false)
  const sound = useSound()
  const cg = useCg(item.item_id, cgAt >= 0)
  const finished = useRef(false)
  const line = lines[index] ?? { speaker: '旁白', text: '' }
  const cgShown = cgAt >= 0 && index >= cgAt
  const last = index >= lines.length - 1

  // 右邊的立繪：最近一位說話的非玩家角色（一開始是觸發的角色）
  let other = host
  for (let i = index; i >= 0; i -= 1) {
    const actor = ACTOR[lines[i]?.speaker]
    if (actor && actor !== 'player') { other = actor; break }
  }
  const actor = NARRATOR.has(line.speaker) ? null : ACTOR[line.speaker] ?? null
  const expression = moodOf(line.text)
  const shownName = line.speaker === '你' ? playerName : NARRATOR.has(line.speaker) ? '' : line.speaker
  const stage = useRef(null)
  useSpeakerHop(stage, actor, `${index}:${line.text}`, textHidden)

  useEffect(() => { sfx('storyStart') }, [])
  useEffect(() => requestAmbience(mood), [mood])
  useEffect(() => requestMusic(cgShown ? `${MUSIC[mood]}Cg` : MUSIC[mood]), [mood, cgShown])
  useEffect(() => { if (cgShown) sfx('cgReveal') }, [cgShown])

  const finish = useCallback(() => {
    if (!finished.current) { finished.current = true; onFinished?.() }
    onClose()
  }, [onClose, onFinished])
  const next = useCallback(() => {
    if (last) { finish(); return }
    sfx('tick')
    setIndex((i) => Math.min(lines.length - 1, i + 1))
  }, [last, finish, lines.length])

  useEffect(() => {
    const onKey = (e) => {
      if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); next() }
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next, onClose])

  return (
    <section className="novel-scene story-scene" aria-labelledby="story-scene-title" data-mood={mood}
      data-portrait-only={textHidden ? 'true' : undefined}>
      <div className="world-activity-header">
        <h2 id="story-scene-title" tabIndex={-1}>✦ {item.title}</h2>
        <div className="novel-controls">
          {!sound.music && <button type="button" className="ghost" onClick={() => setSound({ music: true })}>開啟配樂</button>}
          <button type="button" className="ghost" aria-controls="story-textbox" aria-expanded={!textHidden}
            onClick={() => setTextHidden((hidden) => !hidden)}>{textHidden ? '顯示對話' : cgShown ? '只看 CG' : '隱藏對話'}</button>
          {!textHidden && <button type="button" className="ghost" onClick={onClose}>離開劇情</button>}
        </div>
      </div>
      <div className="novel-textbox story-textbox" id="story-textbox" hidden={textHidden}
        onClick={(e) => { if (!(e.target instanceof Element && e.target.closest('button, a'))) next() }}>
        <div className="world-dialogue" data-narration={actor ? undefined : 'true'}>
          <TypedDialogue key={`${index}:${line.text}`} speaker={shownName} text={line.text}
            voice={actor} mood={expression} paused={textHidden} />
        </div>
        <div className="story-next">
          <span className="muted small">{index + 1} / {lines.length}</span>
          <button type="button" onClick={next}>{last ? '結束劇情' : '繼續 ▶'}</button>
        </div>
      </div>
      <div ref={stage} className="novel-art story-art" aria-hidden="true" onClick={textHidden ? () => setTextHidden(false) : undefined}>
        <img className="novel-background" src={sceneBackground(STORY_HOME[host])} alt="" />
        <div className="story-weather" />
        {!cgShown && <>
          <Portrait actor="player" expression={line.speaker === '你' ? expression : 'rest'} role="player" speaking={actor === 'player'} />
          <Portrait actor={other} expression={actor === other ? expression : 'rest'} role="host" speaking={actor === other} />
        </>}
        {cgShown && (
          <div className="story-cg-stage" data-ready={cg ? 'true' : undefined}>
            {cg && <img className="story-cg-fill" src={cg} alt="" />}
            {cg && <img className="story-cg-image" src={cg} alt={`${item.title} CG`} />}
          </div>
        )}
      </div>
    </section>
  )
}
