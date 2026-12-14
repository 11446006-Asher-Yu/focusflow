export const SCENES = [
  {
    id: 'plaza', title: '成果展廣場', host: 'junior',
    marker: { x: 49, y: 69 }, npc: { x: 49, y: 70 }, spawn: { x: 49, y: 80 },
    steps: {
      arrival: {
        speaker: 'junior',
        text: '欸，你來得正好！我剛對著空椅子練展覽解說，講了兩句就卡住了。你要先聽我卡在哪，還是換你講一次給我聽？',
        choices: [
          { label: '你剛才卡在哪？', step: 'stuck' },
          { label: '先去教學館找老師', scene: 'studio' },
          { label: '先去圖書館找線索', scene: 'library' },
          { label: '換我講，你來挑哪裡聽不懂', step: 'rehearse' },
        ],
      },
      rehearse: {
        speaker: 'junior', expression: 'warm', playerExpression: 'warm',
        text: '換你講喔？好啊！我聽到哪裡跟丟就舉手。先挑一個你覺得我也聽得懂的例子吧。',
        activities: ['teach'],
        choices: [{ label: '先到圖書館找個例子', scene: 'library' }],
      },
      stuck: {
        speaker: 'junior', expression: 'think', playerExpression: 'think',
        text: '我把講義那句背起來了，可是一想像有個沒上過課的人站在我面前，我就不知道下一句要講什麼。你會先講個故事，還是直接拿東西示範？',
        choices: [
          { label: '先講生活裡遇到的事', step: 'storyFirst' },
          { label: '拿一樣東西來示範', step: 'demoFirst' },
        ],
      },
      storyFirst: {
        speaker: 'junior', expression: 'warm', playerExpression: 'warm',
        text: '這個我會！我先想一件自己真的遇過的事。你講一次給我聽，我想知道你會在哪裡提到課堂上的那個觀念。',
        activities: ['teach'],
        choices: [{ label: '換個方式想', step: 'stuck' }],
      },
      demoFirst: {
        speaker: 'junior', expression: 'gesture', playerExpression: 'warm',
        text: '那就把展桌當成你的工作檯吧！我站旁邊看。你先告訴我第一步，然後讓我猜下一步。',
        activities: ['teach'],
        choices: [{ label: '換個方式想', step: 'stuck' }],
      },
    },
  },
  {
    id: 'studio', title: '教學館', host: 'teacher',
    marker: { x: 27, y: 35 }, npc: { x: 27, y: 36 }, spawn: { x: 27, y: 42 },
    steps: {
      arrival: {
        speaker: 'teacher',
        text: '我剛看了小傅排的展桌。他挑了三份講義，卻留不出一個位置放例子。你會先拿掉哪一份？還是我先出一題，看看你手上的例子夠不夠用？',
        choices: [
          { label: '我想先挑一個訪客聽得懂的例子', step: 'example' },
          { label: '先出題吧，我想試試看', step: 'practice' },
        ],
      },
      example: {
        speaker: 'teacher', expression: 'gesture', playerExpression: 'think',
        text: '那就先把講義闔上。想一件你自己遇過的事，告訴我原本卡在哪裡，換了做法以後又怎麼樣。你如果得先解釋五個名詞，這個例子就得再挑。',
        choices: [
          { label: '到圖書館看教材', scene: 'library' },
          { label: '我想先做一題', step: 'practice' },
        ],
      },
      practice: {
        speaker: 'teacher', expression: 'think', playerExpression: 'think',
        text: '好，手上的筆留著。做完先想一件事：如果我把題目裡的人或東西換掉，你這個解法還能用嗎？',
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
    marker: { x: 82, y: 35 }, npc: { x: 82, y: 36 }, spawn: { x: 82, y: 42 },
    steps: {
      arrival: {
        speaker: 'librarian',
        text: '你也在找展覽要用的材料嗎？窗邊有位置，坐吧。我剛整理好影片。要是你已經有個想不通的地方，我們也可以從那裡找。',
        choices: [
          { label: '我想找一段影片', step: 'source' },
          { label: '我有一個問題', step: 'question' },
        ],
      },
      source: {
        speaker: 'librarian',
        expression: 'gesture', playerExpression: 'warm',
        text: '我會先看老師是在哪裡遇到麻煩的。看到「原來可以這樣做」的那一刻，記個時間。等你去找小傅，就從那裡講起。',
        activities: ['video'],
        choices: [{ label: '回成果展廣場練習', scene: 'plaza' }],
      },
      // 阿棠先反問卡在哪一步，幫學生把問題問清楚（選了之後開啟 AI 提問並帶入問句開頭）
      question: {
        speaker: 'librarian', expression: 'think', playerExpression: 'think',
        text: '你是看到某一句就跟丟了，還是懂了字面，輪到自己做就卡住？慢慢說，我們把問題縮到一件事。',
        askStarters: [
          { label: '名詞定義看不懂', text: '請用簡單的話說明「」是什麼？' },
          { label: '想看實際的例子', text: '可以舉一個「」的實際例子嗎？' },
          { label: '不知道實際怎麼做', text: '如果要「」，實際上應該怎麼做？' },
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
