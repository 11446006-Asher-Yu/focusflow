import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Portrait, sceneBackground, TypedDialogue, useSpeakerHop } from './DialogueTheatre.jsx'
import { requestAmbience, requestMusic, sfx, setSound, useSound } from '../audio/index.js'
import { tokenStore } from '../api.js'
import { INDOOR_HOMES, STORY_HOME } from './storyMeta.js'
import './story-scene.css'

// 商店買的「角色劇情」在對話框裡播放：校園地圖跟角色對話時觸發，錢包看過後也能回顧。
// content：{ host, mood, lines: [{ speaker, text, cg? }] }
//   host：觸發的角色，也決定場景背景（小傅＝廣場、老師＝教學館、阿棠＝圖書館）
//   mood：night／sunset／rain／afternoon，決定背景色調與天氣特效、配樂、環境音
//   cg：讀到這句之前展開劇情 CG（商品有上傳圖片時）；CG 展開後背景換成 CG、配樂換成高潮版
//   reflection：結尾心得（選填），最後一句之後畫面慢慢變黑、逐行浮現主角的心聲，按繼續再從黑畫面淡回一般對話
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

const EPILOGUE = { fadeIn: 1600, firstLine: 1900, perLine: 1500 }   // 毫秒：變黑、第一行出現、之後每行間隔

// 劇情在 <dialog>（showModal，瀏覽器最上層）裡播放，畫在外面會被蓋住，所以黑畫面要掛進同一個 dialog
const layerOf = (el) => el?.closest('dialog[open]') ?? document.body

// 劇情關掉之後才淡出的黑幕：直接掛在 DOM 上，劇情元件卸載了也還在，所以看得到「從黑畫面回到對話」
function fadeFromBlack(layer) {
  const veil = document.createElement('div')
  veil.className = 'story-veil'
  veil.setAttribute('aria-hidden', 'true')
  layer.append(veil)
  // 淡出用 JS 動畫：黑幕被搬到別的地方時 CSS 動畫會卡在第一格，JS 動畫可以搬完再重新開始
  const duration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 300 : 1400
  let fade = null
  const play = () => {
    fade?.cancel()
    fade = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: 'ease-out', fill: 'forwards' })
    fade.finished.then(() => veil.remove(), () => {})
  }
  play()
  // 錢包回顧時 dialog 會跟著劇情一起關掉（React 稍後才卸載）：黑幕被帶走或藏起來，就改掛到 body 上重新淡出
  // （被卸載的 dialog 還帶著 open 屬性，所以要另外看 isConnected）
  if (layer !== document.body) {
    const rescue = window.setInterval(() => {
      if (!veil.isConnected || !veil.closest('dialog[open]')) { document.body.append(veil); play(); window.clearInterval(rescue) }
    }, 16)
    window.setTimeout(() => window.clearInterval(rescue), 400)
  }
  window.setTimeout(() => veil.remove(), 3000)          // 保險：無論如何都會清掉
}

// 結尾黑畫面：心得一行一行浮現；還沒出完時點一下全部顯示，出完再點就結束
function StoryEpilogue({ title, reflection, layer, onDone }) {
  const [ready, setReady] = useState(false)
  const box = useRef(null)
  useEffect(() => { box.current?.focus() }, [])
  // 最後一個浮現的元素（最後一行心得；沒有心得就是標題）動畫播完才出現「繼續」，跟畫面同步、不靠計時器
  const lastIndex = reflection.length - 1
  const shown = (e) => { if (e.target === e.currentTarget) setReady(true) }
  const advance = useCallback(() => { if (ready) onDone(); else setReady(true) }, [ready, onDone])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); advance() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [advance])
  return createPortal(
    <div ref={box} className="story-epilogue" data-ready={ready ? 'true' : undefined} role="dialog" aria-modal="true"
      aria-label={`${title}・結尾`} tabIndex={-1} onClick={advance}
      style={{ '--fade-in': `${EPILOGUE.fadeIn}ms` }}>
      <div className="story-epilogue-body">
        <p className="story-epilogue-title" style={{ animationDelay: `${EPILOGUE.fadeIn - 300}ms` }}
          onAnimationEnd={lastIndex < 0 ? shown : undefined}>✦ {title}</p>
        {reflection.map((text, i) => (
          <p key={i} className="story-epilogue-line" style={{ animationDelay: `${EPILOGUE.firstLine + i * EPILOGUE.perLine}ms` }}
            onAnimationEnd={i === lastIndex ? shown : undefined}>{text}</p>
        ))}
      </div>
      <button type="button" className="story-epilogue-next" onClick={(e) => { e.stopPropagation(); onDone() }}>繼續 ▸</button>
    </div>,
    layer,
  )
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
  const [ending, setEnding] = useState(false)
  const scene = useRef(null)
  const reflection = (Array.isArray(content.reflection) ? content.reflection : []).filter((t) => typeof t === 'string' && t.trim())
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
  // 雨天：CG 之前只有雨聲（室內是隔著窗的悶雨聲），不放配樂；CG 出現時配樂進來、雨聲慢慢收掉
  const indoor = INDOOR_HOMES.has(STORY_HOME[host])
  const rainy = mood === 'rain'
  const ambienceName = rainy && indoor ? 'rainIndoor' : mood
  const rainOver = rainy && cgShown
  const ambienceFade = useRef(0.4)
  // 在下面的 cleanup 之前更新：CG 出現時慢慢收（約 6 秒），離開劇情時照常快速收掉
  useLayoutEffect(() => { ambienceFade.current = rainOver ? 1.2 : 0.4 }, [rainOver])
  useEffect(() => {
    if (rainOver) return undefined
    const release = requestAmbience(ambienceName)
    return () => release(ambienceFade.current)
  }, [ambienceName, rainOver])
  // 結尾黑畫面換回平靜版配樂，讓高潮慢慢收掉
  // null＝這段時間不要任何配樂（地圖原本的配樂也先停）
  useEffect(() => requestMusic(rainy && !cgShown ? null : cgShown && !ending ? `${MUSIC[mood]}Cg` : MUSIC[mood]),
    [mood, rainy, cgShown, ending])
  useEffect(() => { if (cgShown) sfx('cgReveal') }, [cgShown])

  const finish = useCallback(() => {
    if (!finished.current) { finished.current = true; onFinished?.() }
    fadeFromBlack(layerOf(scene.current))
    onClose()
  }, [onClose, onFinished])
  const next = useCallback(() => {
    if (last) { setEnding(true); return }
    sfx('tick')
    setIndex((i) => Math.min(lines.length - 1, i + 1))
  }, [last, finish, lines.length])

  useEffect(() => {
    if (ending) return undefined          // 結尾黑畫面自己處理按鍵
    const onKey = (e) => {
      if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); next() }
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next, onClose, ending])

  return (
    <section ref={scene} className="novel-scene story-scene" aria-labelledby="story-scene-title" data-mood={mood}
      data-indoor={indoor ? 'true' : undefined} data-portrait-only={textHidden ? 'true' : undefined}>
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
      {ending && <StoryEpilogue title={item.title} reflection={reflection} layer={layerOf(scene.current)} onDone={finish} />}
    </section>
  )
}
