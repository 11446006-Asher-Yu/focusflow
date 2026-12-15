// 角色「說話」的節奏：依表情（語氣）和句尾標點，決定每個字打出的速度與嗶聲音高。
//   warm（開心、溫和）：稍快、音高略高
//   gesture（興奮、比手畫腳）：最快、音高最高
//   think（思考、猶豫）：慢、音高偏低
//   rest（平常）：一般
// 句子以「！」結尾會講得快一點、高一點；「？」結尾最後幾個字音高往上揚；「…」「—」拖慢、壓低。

const MOOD = {
  rest: { delay: 50, pitch: 1, pause: 1 },
  warm: { delay: 46, pitch: 1.04, pause: 0.95 },
  gesture: { delay: 38, pitch: 1.1, pause: 0.8 },
  think: { delay: 66, pitch: 0.92, pause: 1.4 },
}

const COMMA = /[，、；：,;:]/u
const STOP = /[。！？!?]/u
const TRAIL = /[…—]/u
const SILENT = /[\s「」『』（）()"'“”‘’]/u

// 從第 i 個字往後找到這一句的結尾標點
function clauseEnd(characters, i) {
  for (let j = i; j < characters.length; j += 1) {
    if (STOP.test(characters[j]) || TRAIL.test(characters[j])) return { mark: characters[j], at: j }
  }
  return { mark: '', at: characters.length }
}

// 回傳每個字的 { delay（打出這個字之後等多久）, pitch（嗶聲音高倍率）, sound（要不要嗶） }
export function speechPlan(characters, mood = 'rest') {
  const m = MOOD[mood] ?? MOOD.rest
  return characters.map((character, i) => {
    const { mark, at } = clauseEnd(characters, i)
    let delay = m.delay
    let pitch = m.pitch
    if (mark === '！' || mark === '!') { delay *= 0.85; pitch *= 1.06 }
    if (TRAIL.test(mark)) { delay *= 1.35; pitch *= 0.95 }
    if ((mark === '？' || mark === '?') && at - i <= 4 && at > i) pitch *= 1 + (5 - (at - i)) * 0.035   // 問句尾音上揚
    if (COMMA.test(character)) delay = 165 * m.pause
    else if (STOP.test(character)) delay = 260 * m.pause
    else if (TRAIL.test(character)) delay = 320 * m.pause
    const sound = !(COMMA.test(character) || STOP.test(character) || TRAIL.test(character) || SILENT.test(character))
    return { delay: Math.round(delay), pitch: Number(pitch.toFixed(3)), sound }
  })
}
