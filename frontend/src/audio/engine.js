// 音效與配樂引擎：全部用 Web Audio 即時合成（沒有外部音檔，沒有版權問題）。
// 瀏覽器要等使用者第一次點擊或按鍵才允許出聲，在那之前什麼都不播。
import { getSound, onSound } from './settings.js'
import { onCoins } from '../coins.js'

let ctx = null
let master = null
let sfxBus = null
let musicBus = null
let noiseBuffer = null
let unlocked = false

function audioClass() {
  return typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext || null
}

function ensure() {
  if (!unlocked) return null
  if (!ctx) {
    const AC = audioClass()
    if (!AC) return null
    ctx = new AC()
    master = ctx.createGain()
    sfxBus = ctx.createGain()
    musicBus = ctx.createGain()
    musicBus.gain.value = 0
    sfxBus.connect(master)
    musicBus.connect(master)
    master.connect(ctx.destination)
    applyVolume()
  }
  if (ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {})   // 背景分頁維持靜音
  return ctx
}

function applyVolume() {
  if (!master) return
  const { volume } = getSound()
  master.gain.setTargetAtTime(volume * volume, ctx.currentTime, 0.05)   // 平方讓滑桿聽起來比較線性
}

function noise() {
  if (noiseBuffer) return noiseBuffer
  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const data = noiseBuffer.getChannelData(0)
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1
  return noiseBuffer
}

const midi = (n) => 440 * 2 ** ((n - 69) / 12)

// 一個音：振盪器＋包絡（attack／decay），可滑音
function tone(bus, { freq, to = null, type = 'sine', at = 0, dur = 0.12, gain = 0.1, attack = 0.005, filter = null }) {
  const start = ctx.currentTime + at
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur)
  amp.gain.setValueAtTime(0.0001, start)
  amp.gain.exponentialRampToValueAtTime(gain, start + attack)
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  let node = osc
  if (filter) {
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = filter
    osc.connect(f)
    node = f
  }
  node.connect(amp).connect(bus)
  osc.start(start)
  osc.stop(start + dur + 0.05)
}

// 一段雜訊（腳步、翻頁、敲門）：濾波後的白噪音
function hiss(bus, { at = 0, dur = 0.08, gain = 0.1, type = 'bandpass', freq = 800, q = 1 }) {
  const start = ctx.currentTime + at
  const src = ctx.createBufferSource()
  src.buffer = noise()
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, start)
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.005)
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  src.connect(f).connect(amp).connect(bus)
  src.start(start, Math.random() * 0.5)
  src.stop(start + dur + 0.05)
}

// ---------- 音效 ----------
// 左右腳輪流，音高差一點點，聽起來不像機器
let foot = 0
const nextFoot = () => { foot = 1 - foot; return foot ? 1 : 0.9 }

const SFX = {
  tick: (b) => tone(b, { freq: 1250, to: 900, type: 'triangle', dur: 0.05, gain: 0.06 }),
  open: (b) => tone(b, { freq: 420, to: 840, dur: 0.18, gain: 0.05, attack: 0.03 }),
  close: (b) => tone(b, { freq: 760, to: 380, dur: 0.16, gain: 0.04, attack: 0.02 }),
  // 校園石板路：清脆的「噠」（一般喇叭聽得到的中高頻）＋底下一點點悶響
  step: (b) => {
    const f = nextFoot()
    hiss(b, { dur: 0.035, gain: 0.11, type: 'bandpass', freq: (1500 + Math.random() * 300) * f, q: 1.6 })
    tone(b, { freq: 150 * f, to: 85, type: 'sine', dur: 0.06, gain: 0.07, attack: 0.002 })
  },
  // 工作室木地板：比較空心的「叩」
  stepWood: (b) => {
    const f = nextFoot()
    tone(b, { freq: 320 * f, to: 210 * f, type: 'triangle', dur: 0.07, gain: 0.08, attack: 0.002, filter: 1800 })
    hiss(b, { dur: 0.03, gain: 0.06, type: 'bandpass', freq: 900 * f, q: 3 })
  },
  paper: (b) => { hiss(b, { dur: 0.22, gain: 0.05, type: 'highpass', freq: 2200 }); hiss(b, { at: 0.1, dur: 0.15, gain: 0.04, type: 'highpass', freq: 3000 }) },
  reveal: (b) => [523, 659, 784, 1047].forEach((f, i) => tone(b, { freq: f, type: 'triangle', at: i * 0.06, dur: 0.22, gain: 0.04 })),
  // 劇情 CG 展開：低音鋪底＋緩緩上行的和弦＋高處的閃光
  cgReveal: (b) => {
    tone(b, { freq: midi(45), type: 'sine', dur: 2.6, gain: 0.06, attack: 0.4 })
    ;[57, 61, 64, 69, 73, 76].forEach((n, i) => tone(b, { freq: midi(n), type: 'sine', at: 0.15 + i * 0.13, dur: 2.2 - i * 0.15, gain: 0.035, attack: 0.08 }))
    ;[88, 93, 96].forEach((n, i) => tone(b, { freq: midi(n), type: 'sine', at: 0.9 + i * 0.09, dur: 0.9, gain: 0.012, attack: 0.01 }))
    hiss(b, { at: 0.1, dur: 1.2, gain: 0.02, type: 'highpass', freq: 5000 })
  },
  storyStart: (b) => [72, 76, 79].forEach((n, i) => tone(b, { freq: midi(n), type: 'sine', at: i * 0.12, dur: 0.9, gain: 0.03, attack: 0.02 })),
  mailbox: (b) => { tone(b, { freq: 320, type: 'square', dur: 0.03, gain: 0.03, filter: 1200 }); tone(b, { freq: 210, type: 'square', at: 0.05, dur: 0.05, gain: 0.03, filter: 900 }) },
  // 敲兩下門（清楚的木頭聲）→ 門把轉開、門輕輕推開
  door: (b) => {
    for (const at of [0, 0.17]) {
      tone(b, { at, freq: 260, to: 150, type: 'triangle', dur: 0.08, gain: 0.12, attack: 0.002, filter: 1600 })
      hiss(b, { at, dur: 0.035, gain: 0.08, type: 'bandpass', freq: 1100, q: 2 })
    }
    hiss(b, { at: 0.45, dur: 0.05, gain: 0.07, type: 'bandpass', freq: 2400, q: 4 })                     // 門把「喀」
    tone(b, { at: 0.5, freq: 230, to: 330, type: 'sawtooth', dur: 0.32, gain: 0.025, attack: 0.06, filter: 900 })   // 門軸輕輕「咿—」
    hiss(b, { at: 0.52, dur: 0.35, gain: 0.04, type: 'lowpass', freq: 500 })                            // 門推開的風聲
  },
  // 走進工作室：溫暖的風鈴歡迎聲
  welcome: (b) => {
    ;[84, 88, 91, 96, 91].forEach((n, i) => {
      tone(b, { at: i * 0.11, freq: midi(n), type: 'sine', dur: 1.1, gain: 0.05, attack: 0.004 })
      tone(b, { at: i * 0.11, freq: midi(n) * 2.01, type: 'sine', dur: 0.5, gain: 0.012, attack: 0.004 })
    })
  },
  bonk: (b) => tone(b, { freq: 170, to: 105, dur: 0.16, gain: 0.12 }),
  correct: (b) => { tone(b, { freq: 659, dur: 0.12, gain: 0.07 }); tone(b, { freq: 988, at: 0.1, dur: 0.24, gain: 0.07 }) },
  wrong: (b) => { tone(b, { freq: 440, type: 'triangle', dur: 0.14, gain: 0.06 }); tone(b, { freq: 330, type: 'triangle', at: 0.13, dur: 0.24, gain: 0.05 }) },
  done: (b) => tone(b, { freq: 880, type: 'triangle', dur: 0.08, gain: 0.05 }),
  found: (b) => [1568, 2093, 2637].forEach((f, i) => tone(b, { freq: f, at: i * 0.05, dur: 0.2, gain: 0.03 })),
  score: (b) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(b, { freq: f, type: 'triangle', at: i * 0.07, dur: 0.12, gain: 0.05 }))
    ;[523, 659, 784].forEach((f) => tone(b, { freq: f * 2, at: 0.3, dur: 0.5, gain: 0.03 }))
  },
  coin: (b) => { tone(b, { freq: 988, type: 'square', dur: 0.07, gain: 0.035, filter: 3500 }); tone(b, { freq: 1319, type: 'square', at: 0.07, dur: 0.3, gain: 0.035, filter: 3500 }) },
  buy: (b) => { SFX.coin(b); [1568, 2093, 2637, 3136].forEach((f, i) => tone(b, { freq: f, at: 0.2 + i * 0.04, dur: 0.18, gain: 0.025 })) },
  notify: (b) => { tone(b, { freq: 1320, dur: 0.6, gain: 0.04 }); tone(b, { freq: 2640, dur: 0.35, gain: 0.015 }) },
  place: (b) => { tone(b, { freq: 190, to: 95, dur: 0.11, gain: 0.1 }); hiss(b, { dur: 0.05, gain: 0.05, type: 'lowpass', freq: 600 }) },
  slide: (b) => hiss(b, { dur: 0.13, gain: 0.04, type: 'bandpass', freq: 650, q: 0.8 }),
  pop: (b) => tone(b, { freq: 600, to: 1200, dur: 0.07, gain: 0.05 }),
  save: (b) => [784, 988, 1175].forEach((f, i) => tone(b, { freq: f, at: i * 0.03, dur: 0.35, gain: 0.035 })),
  warm: (b) => { tone(b, { freq: 1047, dur: 0.22, gain: 0.03 }); tone(b, { freq: 1568, at: 0.05, dur: 0.25, gain: 0.025 }) },
  think: (b) => tone(b, { freq: 220, to: 196, type: 'triangle', dur: 0.26, gain: 0.04, attack: 0.04 }),
  gesture: (b) => tone(b, { freq: 700, to: 1000, dur: 0.06, gain: 0.035 }),
}

// 角色「說話聲」：像復古 RPG 一樣，每打出一個字就嗶一聲，每位角色音色不同（全部即時合成的原創聲音）。
// 為了不冰冷：用三角波／正弦波為主、疊一點高八度的泛音，柔和起音、低通濾掉刺耳的高頻，
// 每一聲尾巴音高微微往下掉，聽起來比較像人說話的抑揚。
//   小傅：偏高、短促，音高會小幅跳動 → 活潑
//   阿棠：中音、圓潤稍長、音高穩定 → 溫和
//   老師：低沉、厚實、音高穩定 → 穩重
//   你（主角）：中音、泛音在五度（不是八度），像木琴一樣柔和溫暖，尾音下滑多一點 → 好認、不搶戲
const BLIP = {
  player: { freq: 360, type: 'sine', dur: 0.06, gain: 0.085, filter: 1700, jitter: 0.05, overtone: 0.55, ratio: 1.5, drop: 0.9 },
  junior: { freq: 600, type: 'triangle', dur: 0.05, gain: 0.075, filter: 2600, jitter: 0.1, overtone: 0.35 },
  librarian: { freq: 440, type: 'sine', dur: 0.065, gain: 0.09, filter: 2000, jitter: 0.03, overtone: 0.45 },
  teacher: { freq: 240, type: 'triangle', dur: 0.06, gain: 0.085, filter: 1300, jitter: 0.02, overtone: 0.5 },
}
const DEFAULT_BLIP = { freq: 400, type: 'triangle', dur: 0.055, gain: 0.075, filter: 1800, jitter: 0.04, overtone: 0.4 }

export function sfx(name) {
  if (!getSound().sfx || !SFX[name] || !ensure()) return
  SFX[name](sfxBus)
}

// pitch：語氣帶來的音高倍率（開心偏高、思考偏低、問句尾音上揚，見 world/speech.js）
export function blip(role, pitch = 1) {
  if (!getSound().sfx || !ensure()) return
  const voice = BLIP[role] ?? DEFAULT_BLIP
  const freq = voice.freq * pitch * (1 + (Math.random() * 2 - 1) * voice.jitter)
  const drop = voice.drop ?? 0.94, ratio = voice.ratio ?? 2
  tone(sfxBus, { freq, to: freq * drop, type: voice.type, dur: voice.dur, gain: voice.gain, attack: 0.004, filter: voice.filter })
  tone(sfxBus, { freq: freq * ratio, to: freq * ratio * drop, type: 'sine', dur: voice.dur * 0.8, gain: voice.gain * voice.overtone, attack: 0.004, filter: voice.filter })
}

// ---------- 配樂 ----------
// 每個場景一段可無限循環的和弦進行：琶音＋柔和的鋪底，低音量、沒有鼓和人聲
const THEMES = {
  campus: { bpm: 84, wave: 'triangle', arpGain: 0.03, padGain: 0.012,
    chords: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 64]],
    arp: [0, 2, 1, 3, 2, 1, null, 2] },
  plaza: { bpm: 100, wave: 'triangle', arpGain: 0.03, padGain: 0.01,
    chords: [[53, 57, 60, 65], [48, 52, 55, 60], [50, 53, 57, 62], [46, 50, 53, 58]],
    arp: [0, null, 2, 1, 3, null, 2, 1] },
  studio: { bpm: 70, wave: 'sine', arpGain: 0.03, padGain: 0.016,
    chords: [[50, 53, 57, 64], [46, 50, 53, 57], [43, 46, 50, 53], [45, 50, 52, 55]],
    arp: [0, null, null, 2, null, null, 1, null] },
  library: { bpm: 60, wave: 'sine', arpGain: 0.026, padGain: 0.016, pages: true,
    chords: [[57, 60, 64, 71], [53, 57, 60, 64], [48, 52, 55, 59], [52, 55, 59, 62]],
    arp: [null, null, 2, null, null, null, 3, null] },
  home: { bpm: 92, wave: 'sine', arpGain: 0.028, padGain: 0.008, octave: 12, bell: true,
    chords: [[55, 59, 62, 67], [52, 55, 59, 64], [48, 52, 55, 60], [50, 54, 57, 62]],
    arp: [0, 1, 2, 3, 2, 1, 0, null] },
  // 角色劇情（商店的獨家劇情）：依氛圍各一段，CG 展開時換成同一段的「高潮版」（storyXxxCg）
  storyNight: { bpm: 64, wave: 'sine', arpGain: 0.026, padGain: 0.014, octave: 12, bell: true,
    chords: [[56, 60, 63, 67], [53, 56, 60, 63], [49, 53, 56, 60], [51, 55, 58, 63]],
    arp: [0, null, 2, null, 1, null, 3, null] },
  storySunset: { bpm: 72, wave: 'triangle', arpGain: 0.026, padGain: 0.015,
    chords: [[52, 56, 59, 63], [49, 52, 56, 59], [45, 49, 52, 56], [47, 51, 54, 59]],
    arp: [0, null, 1, 2, null, 1, 3, null] },
  storyRain: { bpm: 58, wave: 'sine', arpGain: 0.024, padGain: 0.017, pages: true,
    chords: [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [52, 55, 59, 64]],
    arp: [null, 2, null, null, 3, null, 1, null] },
  storyAfternoon: { bpm: 84, wave: 'sine', arpGain: 0.027, padGain: 0.011, octave: 12, bell: true,
    chords: [[60, 64, 67, 72], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]],
    arp: [0, 2, 1, 3, null, 2, 1, null] },
}
// 高潮版：同一組和弦，琶音更密、鋪底更厚、加上鐘聲泛音
for (const name of ['storyNight', 'storySunset', 'storyRain', 'storyAfternoon']) {
  const base = THEMES[name]
  THEMES[`${name}Cg`] = { ...base, bpm: base.bpm + 4, bell: true, octave: 12, arpGain: base.arpGain * 1.25,
    padGain: base.padGain * 1.6, pages: false, arp: [0, 1, 2, 3, 2, 1, 3, 2] }
}

const stack = []
const playingMedia = new Set()
let wantedTheme = null
let playingTheme = null
let scheduler = null
let themeBus = null      // 目前這段配樂自己的音量；換曲時舊的那條自己淡出，不會和新曲疊在一起
let nextStep = 0
let step = 0
let mediaPlaying = 0

function musicLevel() {
  // 播放中的影片被直接拿掉時不會發 pause，這裡順便清掉
  for (const media of playingMedia) if (!media.isConnected || media.paused) playingMedia.delete(media)
  mediaPlaying = playingMedia.size
  return mediaPlaying > 0 ? 0 : 1
}

function setMusicGain(level, time = 0.4) {
  if (musicBus) musicBus.gain.setTargetAtTime(level, ctx.currentTime, time / 3)
}

function scheduleStep(theme, when, bus) {
  const chord = theme.chords[Math.floor(step / 8) % theme.chords.length]
  const eighth = 60 / theme.bpm / 2
  const index = theme.arp[step % 8]
  const at = when - ctx.currentTime
  if (step % 8 === 0) {
    // 鋪底：整小節的柔和和弦＋低音
    chord.slice(0, 3).forEach((n) => tone(bus, { freq: midi(n), type: 'sine', at, dur: eighth * 8.5, gain: theme.padGain, attack: eighth * 2, filter: 1400 }))
    tone(bus, { freq: midi(chord[0] - 12), type: 'sine', at, dur: eighth * 7, gain: theme.padGain * 1.6, attack: 0.05 })
    if (theme.pages && Math.floor(step / 8) % 6 === 5) hiss(bus, { at: at + eighth * 3, dur: 0.3, gain: 0.02, type: 'highpass', freq: 2500 })
  }
  if (index !== null && index !== undefined) {
    const n = chord[index] + (theme.octave ?? 0)
    tone(bus, { freq: midi(n), type: theme.wave, at, dur: theme.bell ? eighth * 3 : eighth * 1.6, gain: theme.arpGain, attack: 0.01, filter: theme.bell ? null : 2600 })
    if (theme.bell) tone(bus, { freq: midi(n) * 3, type: 'sine', at, dur: eighth, gain: theme.arpGain * 0.15 })
  }
  step += 1
  return eighth
}

function startMusic(name) {
  stopMusic()
  const theme = THEMES[name]
  if (!theme || !ensure()) return
  playingTheme = name
  step = 0
  nextStep = ctx.currentTime + 0.1
  const bus = ctx.createGain()
  bus.gain.setValueAtTime(0.0001, ctx.currentTime)
  bus.gain.setTargetAtTime(1, ctx.currentTime, 0.4)          // 新曲淡入
  bus.connect(musicBus)
  themeBus = bus
  setMusicGain(musicLevel(), 1.5)
  scheduler = window.setInterval(() => {
    while (nextStep < ctx.currentTime + 0.3) nextStep += scheduleStep(theme, nextStep, bus)
  }, 100)
}

function stopMusic() {
  if (scheduler) window.clearInterval(scheduler)
  scheduler = null
  playingTheme = null
  if (themeBus) {
    // 舊曲已排好的音符（鋪底和弦最長三秒多）只在自己的音量上淡出，半秒內就聽不到
    const bus = themeBus
    themeBus = null
    bus.gain.cancelScheduledValues(ctx.currentTime)
    bus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15)
    window.setTimeout(() => bus.disconnect(), 4500)
  }
}

function refreshMusic() {
  const want = getSound().music && unlocked && wantedTheme ? wantedTheme : null
  if (want === playingTheme) { if (want) setMusicGain(musicLevel()); return }
  if (want) startMusic(want)
  else stopMusic()
}

// 頁面告訴引擎現在該放哪一段（null＝暫時不放配樂）；回傳的函式在離開頁面時呼叫
export function requestMusic(name) {
  const token = { name }
  stack.push(token)
  wantedTheme = name
  refreshMusic()
  return () => {
    const i = stack.indexOf(token)
    if (i >= 0) stack.splice(i, 1)
    wantedTheme = stack.length ? stack[stack.length - 1].name : null
    refreshMusic()
  }
}


// ---------- 環境音（劇情場景）----------
// 跟著「音效」開關（不是配樂開關）；同一時間只放最上層要求的那一種
const AMBIENCE = {
  // 室內聽到的雨（圖書館、辦公室）：隔著窗戶，比較悶、比較遠，偶爾打在玻璃上
  rainIndoor: { loop: [{ type: 'bandpass', freq: 650, q: 0.5, gain: 0.04 }, { type: 'lowpass', freq: 230, q: 0.7, gain: 0.055 }],
    every: 0.16, tick: (b) => { if (Math.random() < 0.3) hiss(b, { dur: 0.04, gain: 0.006 + Math.random() * 0.008, type: 'bandpass', freq: 900 + Math.random() * 700, q: 2 }) } },
  // 雨：持續的帶通雜訊（雨幕）＋低沉的雨聲，再隨機落下幾滴
  rain: { loop: [{ type: 'bandpass', freq: 1300, q: 0.6, gain: 0.05 }, { type: 'lowpass', freq: 380, q: 0.7, gain: 0.05 }],
    every: 0.11, tick: (b) => { if (Math.random() < 0.5) hiss(b, { dur: 0.03, gain: 0.02 + Math.random() * 0.02, type: 'highpass', freq: 3500 + Math.random() * 2500 }) } },
  // 夜晚：遠處的蟲鳴（三聲一組）＋很輕的晚風
  night: { loop: [{ type: 'lowpass', freq: 420, q: 0.5, gain: 0.012 }],
    every: 0.9, tick: (b) => { if (Math.random() < 0.7) { const f = 4100 + Math.random() * 500; [0, 0.07, 0.14].forEach((at) => tone(b, { freq: f, type: 'sine', at, dur: 0.045, gain: 0.006, attack: 0.004 })) } } },
  // 黃昏辦公室：牆上時鐘的滴答＋偶爾的遠處鳥鳴
  sunset: { loop: [{ type: 'lowpass', freq: 300, q: 0.5, gain: 0.008 }],
    every: 1, tick: (b) => {
      tone(b, { freq: 2100, type: 'triangle', dur: 0.025, gain: 0.012, attack: 0.002, filter: 4000 })
      if (Math.random() < 0.08) [0, 0.18].forEach((at) => tone(b, { freq: 1900, to: 1500, type: 'sine', at, dur: 0.14, gain: 0.008 }))
    } },
  // 午後：鳥叫聲＋微風
  afternoon: { loop: [{ type: 'lowpass', freq: 650, q: 0.4, gain: 0.014 }],
    every: 0.7, tick: (b) => { if (Math.random() < 0.3) { const f = 2600 + Math.random() * 900; [0, 0.09, 0.2].slice(0, 2 + Math.floor(Math.random() * 2)).forEach((at) => tone(b, { freq: f, to: f * 1.25, type: 'sine', at, dur: 0.07, gain: 0.01, attack: 0.005 })) } } },
}
const ambienceStack = []
let ambience = null      // { name, nodes, timer, bus }

// fade：淡出的時間常數（秒）；約 5 倍時間後完全安靜
function stopAmbience(fade = 0.4) {
  if (!ambience) return
  const { nodes, timer, bus } = ambience
  window.clearInterval(timer)
  bus.gain.cancelScheduledValues(ctx.currentTime)
  bus.gain.setTargetAtTime(0.0001, ctx.currentTime, fade)
  window.setTimeout(() => { nodes.forEach((n) => { try { n.stop() } catch { /* 已停止 */ } }); bus.disconnect() }, fade * 5000 + 300)
  ambience = null
}

function refreshAmbience(fade) {
  const want = getSound().sfx && unlocked && ambienceStack.length ? ambienceStack[ambienceStack.length - 1].name : null
  if (want === (ambience?.name ?? null)) return
  stopAmbience(fade)
  const spec = AMBIENCE[want]
  if (!spec || !ensure()) return
  const bus = ctx.createGain()
  bus.gain.value = 0.0001
  bus.connect(sfxBus)
  bus.gain.setTargetAtTime(1, ctx.currentTime, 0.6)
  const nodes = spec.loop.map(({ type, freq, q, gain }) => {
    const src = ctx.createBufferSource()
    src.buffer = noise()
    src.loop = true
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const amp = ctx.createGain()
    amp.gain.value = gain
    src.connect(f).connect(amp).connect(bus)
    src.start(ctx.currentTime, Math.random())
    return src
  })
  const timer = window.setInterval(() => spec.tick(bus), spec.every * 1000)
  ambience = { name: want, nodes, timer, bus }
}

// 劇情場景要求環境音（rain／rainIndoor／night／sunset／afternoon）；回傳的函式在離開時呼叫，
// 可以傳淡出時間常數（秒），例如 CG 出現時讓雨聲慢慢收掉
export function requestAmbience(name) {
  const token = { name }
  ambienceStack.push(token)
  refreshAmbience()
  return (fade) => {
    const i = ambienceStack.indexOf(token)
    if (i >= 0) ambienceStack.splice(i, 1)
    refreshAmbience(fade)
  }
}

// ---------- 啟動 ----------
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (unlocked) return
    unlocked = true
    if (getSound().sfx || getSound().music) ensure()
    refreshMusic()
    refreshAmbience()
  }
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })

  // 分頁切到背景就整個靜音（開好幾個分頁時不會好幾段配樂一起放），切回來再繼續
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) ctx.suspend().catch(() => {})
    else if (unlocked) ctx.resume().catch(() => {})
  })

  onSound(() => {
    if (ctx) applyVolume()
    refreshMusic()
    refreshAmbience()
  })

  // 課程影片、片段播放時配樂暫停，播完再回來
  const update = () => {
    mediaPlaying = playingMedia.size
    if (playingTheme) setMusicGain(musicLevel(), 0.3)
  }
  document.addEventListener('play', (e) => { if (e.target instanceof HTMLMediaElement) { playingMedia.add(e.target); update() } }, true)
  for (const type of ['pause', 'ended', 'emptied']) {
    document.addEventListener(type, (e) => { if (playingMedia.delete(e.target)) update() }, true)
  }

  // 拿到學分幣時叮一聲
  onCoins((reward) => { if (reward?.amount > 0) sfx('coin') })
}

// 開發時用來檢查引擎狀態（正式版不會有）
if (typeof window !== 'undefined' && import.meta.env?.DEV) {
  window.__ffAudio = () => ({ unlocked, context: ctx?.state ?? null, theme: playingTheme, wanted: wantedTheme,
    musicGain: musicBus ? Number(musicBus.gain.value.toFixed(3)) : null, mediaPlaying, ambience: ambience?.name ?? null })
}
