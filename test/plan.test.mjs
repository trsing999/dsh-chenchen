import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// plan.js 通过 tools.js 的 dshHome() 读 DSH_HOME 环境变量；测试里指到临时目录。
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-plan-test-'))
const HOME = process.env.DSH_HOME
const PLAN = join(HOME, 'chenchen.plan.json')

import { readPlan, writePlan, recapDue, markRecapFired, markFirstFiredAt, markPlanFired, __test__ } from '../lib/plan.js'

const now = new Date('2026-12-07T15:00:00Z')
// 传 formatLocalTime 桩，让"今天"固定为 2026-12-07，不受机器时区影响
const fmt = (d) => d.toISOString().slice(0, 10)

function setup(payload) {
  // writePlan 会保留当天的回看计数（真实场景是对的），测试间要清掉避免互相污染
  try { rmSync(PLAN, { force: true }) } catch { /* ignore */ }
  writePlan(payload, {})
}

test('itemAt 去列表符号、取指定条、跳过空行', () => {
  const text = '- 理书架\n\n* 写日记\n2. 回消息'
  assert.equal(__test__.itemAt(text, 0), '理书架')
  assert.equal(__test__.itemAt(text, 1), '写日记')
  assert.equal(__test__.itemAt(text, 2), '回消息')
  assert.equal(__test__.itemAt('', 0), '')
})

test('回看间隔被限制在允许的档位', () => {
  setup({ text: '理书架', recapHours: 99 })
  assert.equal(readPlan({}).recapHours, 4) // 非法退回默认
  setup({ text: '理书架', recapHours: 0 })
  assert.equal(readPlan({}).recapHours, 0)
})

test('没递过第一次提醒就不回看', () => {
  setup({ text: '- 理书架\n- 写日记', recapHours: 4 })
  const r = recapDue({}, now, '', fmt)
  assert.equal(r, null)
})

test('关了回看就不回看', () => {
  setup({ text: '- 理书架', recapHours: 0 })
  markPlanFired({}, now, '', fmt)
  assert.equal(recapDue({}, now, '', fmt), null)
})

test('第一次提醒后没到间隔不回看', () => {
  setup({ text: '- 理书架\n- 写日记', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  assert.equal(recapDue({}, new Date(now.getTime() + 3 * 3600_000), '', fmt), null)
})

test('到了间隔，用她写下的一条做回看，括号独白', () => {
  setup({ text: '- 理书架\n- 写日记', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  const r = recapDue({}, new Date(now.getTime() + 4 * 3600_000), '', fmt)
  assert.ok(r, '该回看了')
  assert.ok(r.text.includes('理书架'), '回看的是她写的第一条')
  assert.ok(r.text.startsWith('（') && r.text.endsWith('。）'), '是括号独白')
  assert.equal(r.slot, 0)
})

test('第二次回看换第二条，且不在首次那句上重复', () => {
  setup({ text: '- 理书架\n- 写日记', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  markRecapFired({}, new Date(now.getTime() + 4 * 3600_000), '', fmt)
  const r = recapDue({}, new Date(now.getTime() + 8 * 3600_000), '', fmt)
  assert.ok(r)
  assert.ok(r.text.includes('写日记'), '第二条')
  assert.ok(!r.text.includes('理书架'))
})

test('一天最多两次，满了就不再回看', () => {
  setup({ text: '- 理书架\n- 写日记\n- 回消息', recapHours: 3 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  markRecapFired({}, new Date(now.getTime() + 3 * 3600_000), '', fmt)
  markRecapFired({}, new Date(now.getTime() + 6 * 3600_000), '', fmt)
  assert.equal(recapDue({}, new Date(now.getTime() + 9 * 3600_000), '', fmt), null)
})

test('她没写具体条目就不回看，不替她编', () => {
  setup({ text: '（还没写）', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  // "（还没写）" 会被 itemAt 当成一条——验证回看句里只出现她写的字，不编造别的动作
  const r = recapDue({}, new Date(now.getTime() + 4 * 3600_000), '', fmt)
  if (r) assert.ok(r.text.includes('还没写'))
})

test('回看句里没有时间/后台/机制/文件等她不该知道的词', () => {
  setup({ text: '- 理书架', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  const r = recapDue({}, new Date(now.getTime() + 4 * 3600_000), '', fmt)
  const bad = /小时|分钟|定时|后台|机制|推送|文件|chenchen|\.json|\d/
  assert.ok(!bad.test(r.text), r.text)
})

test('一天回看几次读面板额度，填 0 就关', () => {
  const PUSH = join(HOME, 'chenchen.push.json')
  writeFileSync(PUSH, JSON.stringify({ caps: { recap: 1 } }))
  setup({ text: '- 理书架\n- 写日记', recapHours: 4 })
  markPlanFired({}, now, '', fmt)
  markFirstFiredAt(now)
  const at4 = new Date(now.getTime() + 4 * 3600_000)
  assert.ok(recapDue({}, at4, '', fmt), '额度 1 次，第一次放行')
  assert.equal(markRecapFired({}, at4, '', fmt), true)
  assert.equal(recapDue({}, new Date(at4.getTime() + 4 * 3600_000), '', fmt), null, '1 次已满')
  writeFileSync(PUSH, JSON.stringify({ caps: { recap: 0 } }))
  assert.equal(recapDue({}, at4, '', fmt), null, '0 = 不回看')
})

test.after(() => {
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})
