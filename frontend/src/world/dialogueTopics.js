// 校園地圖對話（v0.22）：依學生目前的學習狀態（GET /api/courses/:id/world/dialogue），
// 決定走近老師、阿棠、小傅時誰先開口、說什麼。沒有合適的話題就回傳 null，沿用 story.js 的固定劇情。
//
// 分工：老師＝出題與驗收；阿棠＝找資料、釐清問題、看完檢查、邀請回答交流信箱；小傅＝被教的人，會主動追問。
// 每個話題都保留原本的選項，學生可以不照角色的引導，自己選要做什麼。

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

// 小傅（成果展廣場）：轉述老師的題目 → 追問剛看的影片 → 記得上次還沒聽懂的地方
function junior(state, base) {
  const a = state.assignment
  if (a) {
    return {
      speaker: 'junior', topic: 'assignment',
      text: `老師出了「${a.topic}」這題${due(a.due_at)}，我看了半天還是不懂……你可以教我嗎？`,
      actions: [{ kind: 'assignment', label: a.active_session_id ? '繼續教小傅這題' : '教小傅這題', assignment: a }],
      choices: base.choices,
    }
  }
  const v = state.recent_video
  if (v) {
    return {
      speaker: 'junior', topic: 'video',
      text: `你最近看了「${v.title}」吧？我看不太懂，可以用你自己的話教我重點嗎？`,
      activities: ['teach'], choices: base.choices,
    }
  }
  const gap = state.junior_gap
  if (gap) {
    return {
      speaker: 'junior', topic: 'gap',
      text: `上次你教我「${gap.topic}」，我還是不太懂「${gap.point}」這部分。可以再教我一次嗎？`,
      activities: ['teach'], choices: base.choices,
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
      speaker: 'librarian', topic: 'video-check',
      text: `你看了「${v.title}」。我出一題考考你，看看有沒有抓到重點：`,
      quiz: {
        question: q, remember: { checkedVideo: v.video_id },
        right: '答對了！把這個重點記下來，回廣場講給小傅聽吧。',
        wrong: '沒關係，回去看那段影片，留意老師先描述了什麼問題、再怎麼解決。',
        wrongActivity: 'video',
      },
      choices: base.choices,
    }
  }
  const p = state.open_peer
  if (p) {
    const more = p.open_count > 1 ? `（還有 ${p.open_count - 1} 題也還沒解決）` : ''
    return {
      speaker: 'librarian', topic: 'peer',
      text: `交流信箱裡有同學問「${p.title}」${more}。這題你會嗎？幫忙回答，自己也會更熟。`,
      actions: [{ kind: 'mailbox', label: '去交流信箱回答', questionId: p.peer_question_id }],
      choices: base.choices,
    }
  }
  return null
}

// 老師（教學館）：驗收剛教完小傅的主題 → 說明自己出的題目 → 隨堂抽考
function teacher(state, base, memory) {
  const t = state.recent_teach
  if (t && state.teach_check && memory.checkedTeach !== t.session_id) {
    return {
      speaker: 'teacher', topic: 'teach-check',
      text: `小傅說你剛教了他「${t.topic}」，拿到 ${t.score_total ?? '—'} 分。我來驗收一下，看你是不是真的懂了：`,
      quiz: {
        question: state.teach_check, remember: { checkedTeach: t.session_id },
        teachCheck: t.session_id,          // 第一次作答就答對，可以領老師驗收的學分幣
        right: '很好，看來你真的懂了。',
        wrong: '這裡還不熟。去圖書館找阿棠，把相關的影片再看一次。',
        wrongScene: 'library',
      },
      choices: base.choices,
    }
  }
  const a = state.assignment
  if (a) {
    return {
      speaker: 'teacher', topic: 'assignment',
      text: `這週我出了「${a.topic}」${due(a.due_at)}${sentence(a.instructions)}小傅正卡在這題，去廣場教他吧，教完再回來找我驗收。`,
      choices: [{ label: '去廣場找小傅', scene: 'plaza' }, ...base.choices],
    }
  }
  if (state.pop_quiz) {
    return {
      speaker: 'teacher', topic: 'pop-quiz',
      text: '來，隨堂問你一題：',
      quiz: {
        question: state.pop_quiz,
        right: '答對了！',
        wrong: '不太對。去圖書館找阿棠，把相關的影片再看一次。',
        wrongScene: 'library',
      },
      choices: base.choices,
    }
  }
  return null
}

const BY_HOST = { junior, librarian, teacher }

export function topicLine(scene, state, memory = {}) {
  if (!state) return null
  const pick = BY_HOST[scene.host]
  return pick ? pick(state, scene.steps.arrival, memory) : null
}
