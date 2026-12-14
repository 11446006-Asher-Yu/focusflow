export const SCENES = [
  {
    id: 'plaza', title: '成果展廣場', host: 'junior',
    marker: { x: 54, y: 77 }, npc: { x: 50, y: 79 }, spawn: { x: 48, y: 88 },
    steps: {
      arrival: {
        speaker: 'junior',
        text: '成果展的展桌準備好了，還缺一段讓訪客看得懂的解說。你想先了解展出的目標，還是先到圖書館找材料？',
        choices: [
          { label: '先去教學館找老師', scene: 'studio' },
          { label: '先去圖書館找線索', scene: 'library' },
          { label: '我想先試著解說', step: 'rehearse' },
        ],
      },
      rehearse: {
        speaker: 'player',
        text: '我想試著用自己的話說明一個觀念，再請小傅聽聽哪個地方需要補充。',
        activities: ['teach'],
        choices: [{ label: '先到圖書館找個例子', scene: 'library' }],
      },
    },
  },
  {
    id: 'studio', title: '教學館', host: 'teacher',
    marker: { x: 21, y: 36 }, npc: { x: 24, y: 41 }, spawn: { x: 22, y: 47 },
    steps: {
      arrival: {
        speaker: 'teacher',
        text: '想讓訪客看懂一個觀念，可以先想一個具體例子，再找一題驗證你的解釋。你想從哪一步開始？',
        choices: [
          { label: '請老師說明怎麼挑例子', step: 'example' },
          { label: '我想先做一題', step: 'practice' },
        ],
      },
      example: {
        speaker: 'teacher',
        text: '選一個觀眾容易想像的情境，說清楚原本遇到的問題，以及改變做法後的結果。課程影片是找範例的好起點。',
        choices: [
          { label: '到圖書館看教材', scene: 'library' },
          { label: '我想先做一題', step: 'practice' },
        ],
      },
      practice: {
        speaker: 'player',
        text: '我先做一題，看看自己能不能把這個觀念用在不同的情境，再回廣場整理解說。',
        activities: ['quiz', 'practice'],
        choices: [
          { label: '先到圖書館看教材', scene: 'library' },
          { label: '回成果展廣場', scene: 'plaza' },
        ],
      },
    },
  },
  {
    id: 'library', title: '圖書館', host: 'librarian',
    marker: { x: 81, y: 44 }, npc: { x: 77, y: 49 }, spawn: { x: 75, y: 55 },
    steps: {
      arrival: {
        speaker: 'librarian',
        text: '我是阿棠，負責整理展覽資料。我留了課程的影片線索，也可以先陪你把疑問整理清楚。',
        choices: [
          { label: '我想找一段影片', step: 'source' },
          { label: '我有一個問題', step: 'question' },
        ],
      },
      source: {
        speaker: 'librarian',
        text: '看片段時，留意老師先描述了什麼問題，再看他怎麼解決。這兩件事就可以當成你的解說開頭。',
        activities: ['video'],
        choices: [{ label: '回成果展廣場練習', scene: 'plaza' }],
      },
      // 阿棠先反問卡在哪一步，幫學生把問題問清楚（選了之後開啟 AI 提問並帶入問句開頭）
      question: {
        speaker: 'librarian',
        text: '先別急著問。你卡在哪一步？把問題說清楚，AI 才找得到對的影片片段。',
        askStarters: [
          { label: '名詞定義看不懂', text: '請用簡單的話說明「」是什麼？' },
          { label: '想看實際的例子', text: '可以舉一個「」的實際例子嗎？' },
          { label: '不知道 SQL 怎麼寫', text: '如果要查詢「」，SQL 應該怎麼寫？' },
          { label: '我自己問', text: '' },
        ],
        choices: [{ label: '回成果展廣場', scene: 'plaza' }],
      },
    },
  },
]

export function getScene(sceneId) {
  return SCENES.find(({ id }) => id === sceneId) ?? SCENES[0]
}

export function getStep(scene, stepId) {
  return Object.hasOwn(scene.steps, stepId) ? scene.steps[stepId] : scene.steps.arrival
}
