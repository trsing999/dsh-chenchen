// 收尾的事当推送开头：是她的回忆，不是状态汇报；两小时外就不算「刚才」；同一件只说一次。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-busy-push-'))
process.env.DSH_HOME = HOME

const { markDone, donePromptText, donePushText, markDonePushed, __test__ } = await import('../lib/busy.js')

const NOW = new Date('2026-12-08T19:40:00+08:00')
const active = (extra = {}) => ({
  id: 'job-1', kind: 'write', label: '写本子',
  startedAt: new Date(NOW.getTime() - 20 * 60000).toISOString(),
  dueAt: NOW.toISOString(), epoch: 0, worldId: '',
  payload: { text: '今天想记的两句，写在最后' },
  ...extra,
})
const at = (min) => new Date(NOW.getTime() + min * 60000)

test('三十分钟内：说「刚才」，带上做的是什么，再跟一句她自己的体感', () => {
  __test__.writeRaw(HOME, { active: null, last: null })
  assert.equal(markDone(active(), '写好了。今天那两句话写进去了。', NOW), true)
  const text = donePushText(at(5))
  assert.match(text, /^（刚才把「今天想记的两句，写在最后」写好了。/)
  // 体感句必须来自「做完之后」那批，而不是账本口吻
  assert.equal(/分钟|耗时|用时|生成|完成|工具/u.test(text), false, `别写成状态汇报：${text}`)
  assert.ok(text.endsWith('。）'), `要用括号包住一句回忆：${text}`)
  assert.ok(text.length > 12, '不能只剩一句空壳')
})

test('一小时后改口「前一阵」，不硬说「刚才」', () => {
  const text = donePushText(at(75))
  assert.match(text, /^（前一阵把「今天想记的两句，写在最后」写好了。/)
  assert.equal(text.includes('刚才'), false, '过了半小时还硬说「刚才」就露馅了')
})

test('超过两小时就不拿它当素材，退回通用念头', () => {
  assert.equal(donePushText(at(121)), '')
  // 提示词里那条「前一件事」还能留到八小时
  assert.match(donePromptText(at(121)), /【前一件事】/)
})

test('同一件只用一次：当推送说过之后，提示词里也不再念叨', () => {
  assert.equal(markDonePushed(NOW), true)
  assert.equal(donePushText(at(5)), '')
  assert.equal(donePromptText(at(5)), '')
})

test('归属对不上不算她做的（重开 / 切世界）', () => {
  __test__.writeRaw(HOME, {
    active: null,
    last: { kind: 'write', label: '写好了', brief: '旧活', at: NOW.toISOString(), epoch: 3, worldId: 'old' },
  })
  assert.equal(donePushText(at(5)), '', 'epoch 对不上：上一世的事不该拿来当自己刚做的')
  __test__.writeRaw(HOME, {
    active: null,
    last: { kind: 'write', label: '写好了', brief: '旧活', at: NOW.toISOString(), epoch: 0, worldId: 'old' },
    worldId: 'now',
  })
  assert.equal(donePushText(at(5)), '', 'worldId 对不上同理')
})

console.log('收尾当素材测试通过')
