import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-busy-done-'))
process.env.DSH_HOME = HOME

const { markDone, donePromptText, clearBusy, __test__ } = await import('../lib/busy.js')

const NOW = new Date('2026-12-08T19:40:00+08:00')
const active = (extra = {}) => ({
  id: 'job-1', kind: 'write', label: '写本子',
  startedAt: new Date(NOW.getTime() - 20 * 60000).toISOString(),
  dueAt: NOW.toISOString(), epoch: 0, worldId: '',
  payload: { text: '今天想记的两句，写在最后' },
  ...extra,
})

test('做完记一行，下一轮提示词里有「前一件事」', () => {
  __test__.writeRaw(HOME, { active: null, last: null })
  assert.equal(markDone(active(), '写好了。今天那两句话写进去了。', NOW), true)
  const text = donePromptText(new Date(NOW.getTime() + 5 * 60000))
  assert.match(text, /【前一件事】/)
  assert.match(text, /刚刚把「今天想记的两句，写在最后」写好了/)
  assert.match(text, /想接着往下做就接着做/)
  // 不许露出机制词
  for (const word of ['账本', '后台', '定时', '推送', 'busy', 'json']) {
    assert.equal(text.includes(word), false, `不该出现 ${word}`)
  }
})

test('隔得久了就说钟点，不说「刚刚」', () => {
  markDone(active(), '写好了', NOW)
  const later = donePromptText(new Date(NOW.getTime() + 2 * 3600_000))
  assert.equal(later.includes('刚刚'), false)
  assert.match(later, /前后把「/)
})

test('过了八小时就翻篇，不再翻旧账', () => {
  markDone(active(), '写好了', NOW)
  assert.equal(donePromptText(new Date(NOW.getTime() + 9 * 3600_000)), '')
})

test('清进行中不会把收尾那行冲掉', () => {
  __test__.writeRaw(HOME, { active: null, last: null })
  markDone(active(), '写好了', NOW)
  clearBusy()
  assert.ok(donePromptText(new Date(NOW.getTime() + 60000)))
})

test('没有细节时用「手上一件事」的说法，不硬编她做了什么', () => {
  markDone(active({ kind: 'stroll', payload: {} }), '回来了', NOW)
  const text = donePromptText(new Date(NOW.getTime() + 60000))
  assert.match(text, /我刚刚手上一件事回来了/)
})

test('重开后 epoch 一变，上一个人留下的收尾不算她的', () => {
  markDone(active({ epoch: 3 }), '写好了', NOW)
  // 账本顶层 epoch 现在是 4：这行属于上一世，不能再当「我刚才做的」
  const file = join(HOME, 'chenchen.busy.json')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...raw, epoch: 4 }))
  assert.equal(donePromptText(new Date(NOW.getTime() + 60000)), '')
})

test('没做过事就没有这一段', () => {
  mkdirSync(HOME, { recursive: true })
  writeFileSync(join(HOME, 'chenchen.busy.json'), JSON.stringify({ active: null, epoch: 0 }))
  assert.equal(donePromptText(NOW), '')
})
