import test from 'node:test'
import assert from 'node:assert/strict'
import { speechPlan } from './speech.js'

const chars = (s) => Array.from(s)

test('語氣改變說話速度與音高：興奮最快最高、思考最慢最低', () => {
  const rest = speechPlan(chars('我們來看看'), 'rest')[0]
  const gesture = speechPlan(chars('我們來看看'), 'gesture')[0]
  const think = speechPlan(chars('我們來看看'), 'think')[0]
  assert.ok(gesture.delay < rest.delay && rest.delay < think.delay)
  assert.ok(gesture.pitch > rest.pitch && rest.pitch > think.pitch)
})

test('驚嘆句講得快一點、高一點；刪節號拖慢壓低', () => {
  const plain = speechPlan(chars('好喔。'), 'rest')[0]
  const excited = speechPlan(chars('好喔！'), 'rest')[0]
  const trailing = speechPlan(chars('好喔…'), 'rest')[0]
  assert.ok(excited.delay < plain.delay && excited.pitch > plain.pitch)
  assert.ok(trailing.delay > plain.delay && trailing.pitch < plain.pitch)
})

test('問句尾音上揚', () => {
  const plan = speechPlan(chars('你剛才卡在哪裡？'), 'rest')
  assert.ok(plan[6].pitch > plan[3].pitch)
  assert.ok(plan[3].pitch > plan[0].pitch || plan[3].pitch === plan[0].pitch)
})

test('標點不出聲，但會停頓；思考時停得更久', () => {
  const plan = speechPlan(chars('嗯，好。'), 'rest')
  assert.equal(plan[1].sound, false)
  assert.equal(plan[3].sound, false)
  assert.ok(plan[1].delay > plan[0].delay)
  assert.ok(speechPlan(chars('嗯，好。'), 'think')[1].delay > plan[1].delay)
  assert.equal(speechPlan(chars('「好」'), 'rest')[0].sound, false)
})
