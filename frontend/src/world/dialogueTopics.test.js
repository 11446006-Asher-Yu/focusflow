import assert from 'node:assert/strict'
import test from 'node:test'
import { returnLine, topicLine } from './dialogueTopics.js'
import { getScene, SCENES } from './story.js'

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

test('topics keep the original choices so students can still pick freely', () => {
  const plaza = getScene('plaza')
  const line = topicLine(plaza, full)
  for (const choice of plaza.steps.arrival.choices) assert.ok(line.choices.includes(choice))
  assert.match(topicLine(getScene('library'), { ...empty, open_peer: full.open_peer }).text, /還有 1 題/)
})

test('every story option reaches an authored scene and step', () => {
  for (const scene of SCENES) {
    for (const line of Object.values(scene.steps)) {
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
