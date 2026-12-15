import test from 'node:test'
import assert from 'node:assert/strict'
import { stripCitations } from './labels.js'

test('解析拿掉 AI 的內部片段編號', () => {
  assert.equal(stripCitations('根據片段[9]，用畫畫來自我表達最先要做的是心態純粹。'), '用畫畫來自我表達最先要做的是心態純粹。')
  assert.equal(stripCitations('外鍵指向主鍵 [2, 3]。'), '外鍵指向主鍵。')
  assert.equal(stripCitations('依據片段［1、4］：先正規化。'), '先正規化。')
  assert.equal(stripCitations('第 3 正規化不含編號'), '第 3 正規化不含編號')
  assert.equal(stripCitations(null), '')
})
