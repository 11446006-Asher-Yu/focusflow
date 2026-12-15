// 校園地圖對話（v0.22）：依學生目前的學習狀態（GET /api/courses/:id/world/dialogue），
// 決定走近老師、阿棠、小傅時誰先開口、說什麼。沒有合適的話題就回傳 null，沿用 story.js 的固定劇情。
//
// 分工：老師＝出題與驗收；阿棠＝找資料、釐清問題、看完檢查、邀請回答交流信箱；小傅＝被教的人，會主動追問。
// 每個話題有自己的選項（和台詞對得上），另有「聊別的」回到原本的固定開場白，學生可以不照角色的引導。

function due(dueAt) {
  if (!dueAt) return ''
  const d = new Date(dueAt)
  return `（${d.getMonth() + 1}/${d.getDate()} 截止）`
}

// 老師的說明接在題目後面；沒有句尾標點就補上句號
function sentence(text) {
  const t = (text ?? '').trim()
  if (!t) return '。'
  return /[。！？.!?]$/.test(t) ? `：${t}` : `：${t}。`
}

const OTHER = { label: '聊別的', step: 'opening' }
const today = () => new Date().toLocaleDateString('sv')     // YYYY-MM-DD（本機日期）

// 小傅（成果展廣場）：轉述老師的題目 → 追問最近看的影片 → 記得上次還沒聽懂的地方
function junior(state) {
  const a = state.assignment
  if (a) {
    return {
      speaker: 'junior', topic: 'assignment',
      text: `學長姐，救我一下。老師那題「${a.topic}」${due(a.due_at)}，我看了三遍，筆還停在第一行。你會從哪裡講起？`,
      actions: [{ kind: 'assignment', label: a.active_session_id ? '繼續教小傅這題' : '教小傅這題', assignment: a }],
      choices: [
        { label: '先去教學館問老師這題', scene: 'studio' },
        { label: '先去圖書館找阿棠找例子', scene: 'library' },
        OTHER,
      ],
    }
  }
  const v = state.recent_video
  if (v) {
    return {
      speaker: 'junior', topic: 'video',
      text: `你最近看了「${v.title}」對吧？我看到一半就開始抄字，結果一闔上筆記，又說不出老師在講什麼。你能講一遍給我聽嗎？`,
      activities: ['teach'], choices: [{ label: '去圖書館找阿棠再看一次', scene: 'library', step: 'source', needs: ['video'] }, OTHER],
    }
  }
  const gap = state.junior_gap
  if (gap) {
    return {
      speaker: 'junior', topic: 'gap', expression: 'think',
      // 「沒講到的重點」是 AI 回饋原文，太長就不直接引用
      text: gap.point.length > 20
        ? `上次你講的「${gap.topic}」，我回去試著說了一遍。講到你上次提醒我的那個地方又打結了……這次可不可以在那裡慢一點？`
        : `上次你講的「${gap.topic}」，我回去試著說了一遍。講到「${gap.point}」又打結了……這次可不可以在那裡慢一點？`,
      activities: ['teach'], choices: [{ label: '去圖書館找阿棠再看一次', scene: 'library', step: 'source', needs: ['video'] }, OTHER],
    }
  }
  return null
}

// 阿棠（圖書館）：看完影片的檢查 → 邀請回答交流信箱裡沒人解決的問題
function librarian(state, base, memory) {
  const v = state.recent_video
  const q = state.video_check
  if (v && q && memory.checkedVideo !== v.video_id) {
    return {
      speaker: 'librarian', topic: 'video-check', expression: 'warm',
      text: `「${v.title}」那段我留了一張便條。來，看看你會怎麼答。`,
      quiz: {
        question: q, remember: { checkedVideo: v.video_id },
        right: '對，就是這裡。把它記在便條上吧。小傅問起來，你就有一句能開頭了。',
        wrong: '先別急著看答案。我們回去看看老師是在什麼情況下用這個做法，看到那裡再回來。',
        wrongActivity: 'video',
      },
      choices: base.choices,
    }
  }
  const p = state.open_peer
  if (p) {
    const more = p.open_count > 1 ? `（還有 ${p.open_count - 1} 封也還沒人回）` : ''
    return {
      speaker: 'librarian', topic: 'peer', expression: 'warm',
      text: `我剛整理信箱，看到一封「${p.title}」還沒人回${more}。你要不要看看？回一句你有把握的就好。`,
      actions: [{ kind: 'mailbox', label: '去交流信箱回答', questionId: p.peer_question_id }],
      choices: base.choices,
    }
  }
  return null
}

// 老師（教學館）：驗收剛教完小傅的主題 → 說明自己出的題目 → 暖身題（一天最多主動出一次）
function teacher(state, base, memory) {
  const t = state.recent_teach
  if (t && state.teach_check && memory.checkedTeach !== t.session_id) {
    return {
      speaker: 'teacher', topic: 'teach-check',
      text: `小傅來跟我說，你教了他「${t.topic}」。我看過回饋了。來，把筆記闔上，這題用你剛才的想法答。`,
      quiz: {
        question: state.teach_check, remember: { checkedTeach: t.session_id },
        teachCheck: t.session_id,          // 第一次作答就答對，可以領老師驗收的學分幣
        right: '對。改個問法你還是抓得到重點。下次跟小傅講的時候，把這一步也加進去。',
        wrong: '先停在這一步。去問阿棠哪段有示範，看完回想你原本是在哪裡做了不同的判斷。',
        wrongScene: 'library',
      },
      choices: [{ label: '先不答，聊別的', step: 'opening' }],
    }
  }
  const a = state.assignment
  if (a) {
    return {
      speaker: 'teacher', topic: 'assignment', expression: 'gesture',
      text: `我出的那題「${a.topic}」${due(a.due_at)}，題紙我放在這裡${sentence(a.instructions)}小傅還在廣場想第一步。你先講給他聽，回來我再換個問法考你。`,
      choices: [
        { label: '去廣場找小傅', scene: 'plaza' },
        { label: '先去圖書館找阿棠找例子', scene: 'library' },
        OTHER,
      ],
    }
  }
  if (state.pop_quiz && memory.popQuizDay !== today()) {
    return {
      speaker: 'teacher', topic: 'pop-quiz', expression: 'think',
      text: '來得正好，先做一題暖身。你先在心裡想好為什麼，再選答案。',
      quiz: {
        question: state.pop_quiz, remember: { popQuizDay: today() },
        right: '對！記住你是靠哪個條件判斷的。等一下小傅問起來，你就從那裡講給他聽。',
        wrong: '這個選項容易選錯。找阿棠看一下原來的例子，想想它跟題目差在哪裡。',
        wrongScene: 'library',
      },
      choices: [{ label: '先不答，聊別的', step: 'opening' }],
    }
  }
  return null
}

const RETURNS = {
  video: ['先把剛才看到的地方留著。下次回來，從那裡接著看。', '看完啦？挑一句你最有印象的記著，等小傅問起來，你就從那句開始講。'],
  ask: ['問題先留在紙上也行。想好你卡在哪一句，我們再接著查。', '有線索了。回去對照你原本卡住的那一步，看看哪個地方接上了。'],
  teach: ['先休息一下，我還記得剛才講到哪。你等等再來，我從那裡問。', '喔——我知道要怎麼開頭了！我先照自己的話講一遍，講不下去的地方等一下再問你。'],
  quiz: ['題目先擱著，等你回來再想理由。', '答完了。想想剛才哪一個條件幫你做了判斷。', '先回到你開始猶豫的那一步，看看題目給了什麼線索。'],
  practice: ['先把做法留著。回來的時候，從你最有把握的一步開始。', '跑出結果了。換一組資料試試看，看看你的做法還站不站得住。', '先挑一筆資料手算，看看預期結果跟實際差在第幾步。'],
}

export function returnLine({ id, outcome }) {
  return RETURNS[id]?.[outcome === 'wrong' ? 2 : outcome ? 1 : 0]
}

const BY_HOST = { junior, librarian, teacher }

export function topicLine(scene, state, memory = {}) {
  if (!state) return null
  const pick = BY_HOST[scene.host]
  return pick ? pick(state, scene.steps.arrival, memory) : null
}
