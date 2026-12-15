import assert from 'node:assert/strict'
import test from 'node:test'
import { returnLine, topicLine } from './dialogueTopics.js'
import { fitLine, getScene, SCENES } from './story.js'

const quiz = { question_id: 7, qtype: 'choice', prompt: 'WHERE 的用途？', options: ['篩選', '排序'] }
const full = {
  assignment: { assignment_id: 1, topic: '第三正規化', due_at: null, instructions: '', active_session_id: null },
  recent_video: { video_id: 3, title: '第三講' },
  video_check: quiz,
  pop_quiz: quiz,
  open_peer: { peer_question_id: 9, title: 'LEFT JOIN 怎麼用', open_count: 2 },
  recent_teach: { session_id: 5, topic: 'WHERE', score_total: 80 },
  teach_check: quiz,
  junior_gap: { topic: 'WHERE', point: '執行順序' },
}
const empty = Object.fromEntries(Object.keys(full).map((key) => [key, null]))

test('librarian question starters apply to subjects beyond SQL', () => {
  const prompts = getScene('library').steps.question.askStarters
  assert(prompts.some((prompt) => prompt.label === '不知道實際怎麼做'))
  assert(prompts.every((prompt) => !/sql/i.test(prompt.label + prompt.text)))
})

test('each character opens with its highest-priority topic', () => {
  assert.equal(topicLine(getScene('plaza'), full).topic, 'assignment')
  assert.equal(topicLine(getScene('library'), full).topic, 'video-check')
  assert.equal(topicLine(getScene('studio'), full).topic, 'teach-check')
})

test('answered checks step aside for the next topic', () => {
  const memory = { checkedVideo: 3, checkedTeach: 5 }
  assert.equal(topicLine(getScene('library'), full, memory).topic, 'peer')
  assert.equal(topicLine(getScene('studio'), full, memory).topic, 'assignment')
  assert.equal(topicLine(getScene('studio'), { ...full, assignment: null }, memory).topic, 'pop-quiz')
  assert.equal(topicLine(getScene('plaza'), { ...full, assignment: null }).topic, 'video')
  assert.equal(topicLine(getScene('plaza'), { ...empty, junior_gap: full.junior_gap }).topic, 'gap')
})

test('no state or nothing to talk about keeps the scripted dialogue', () => {
  for (const id of ['plaza', 'library', 'studio']) {
    assert.equal(topicLine(getScene(id), null), null)
    assert.equal(topicLine(getScene(id), empty), null)
  }
})

const ALL = { video: true, ask: true, teach: true, quiz: true, practice: true }

test('topics bring their own choices and a way back to the usual opening', () => {
  const assignment = topicLine(getScene('plaza'), full)
  assert.ok(assignment.choices.some((choice) => choice.step === 'opening'))
  // 作業話題不能走進一般解說，免得以為做了作業卻沒交出去
  assert.ok(assignment.choices.every((choice) => choice.step !== 'rehearse'))
  const check = topicLine(getScene('studio'), full)
  assert.deepEqual(check.choices.map((choice) => choice.step), ['opening'])
  assert.match(topicLine(getScene('library'), { ...empty, open_peer: full.open_peer }).text, /還有 1 封也還沒人回/)
})

test('the teacher warm-up question comes at most once a day', () => {
  const memory = { checkedTeach: 5 }
  const first = topicLine(getScene('studio'), { ...full, assignment: null }, memory)
  assert.equal(first.topic, 'pop-quiz')
  assert.equal(topicLine(getScene('studio'), { ...full, assignment: null }, { ...memory, ...first.quiz.remember }), null)
})

test('lines and choices follow what the course actually has', () => {
  const library = getScene('library').steps.arrival
  assert.equal(fitLine(library, ALL).text, library.text)
  const noVideo = fitLine(library, { ...ALL, video: false })
  assert.doesNotMatch(noVideo.text, /影片/)
  assert.deepEqual(noVideo.choices.map((choice) => choice.step), ['question'])
  const bare = fitLine(library, {})
  assert.ok(bare.choices.length > 0)
  const studio = fitLine(getScene('studio').steps.arrival, { ...ALL, quiz: false, practice: false })
  assert.doesNotMatch(studio.text, /出一題/)
  assert.ok(studio.choices.every((choice) => choice.step !== 'practice'))
  for (const scene of SCENES) {
    for (const line of Object.values(scene.steps)) {
      for (const has of [ALL, {}]) assert.ok(fitLine(line, has).choices.length > 0, `${scene.id}.${line.step}`)
    }
  }
})

test('every story option reaches an authored scene and step', () => {
  for (const scene of SCENES) {
    const topics = [full, { ...empty, recent_video: full.recent_video }, { ...empty, junior_gap: full.junior_gap }]
      .map((state) => topicLine(scene, state)).filter(Boolean)
    for (const line of [...Object.values(scene.steps), ...topics]) {
      for (const choice of line.choices) {
        const destination = choice.scene ? SCENES.find((item) => item.id === choice.scene) : scene
        assert.ok(destination?.steps[choice.step ?? 'arrival'], choice.label)
      }
    }
  }
})

test('both of 小傅’s rehearsal branches lead to the learning activity with distinct lines', () => {
  const { steps } = getScene('plaza')
  const branches = steps.stuck.choices.map((choice) => steps[choice.step])
  assert.equal(new Set(branches.map((line) => line.text)).size, 2)
  assert.ok(branches.every((line) => line.activities.includes('teach')))
  assert.notEqual(returnLine({ id: 'teach', outcome: 'done' }), returnLine({ id: 'teach', outcome: null }))
})
