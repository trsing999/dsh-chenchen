/**
 * 规划版面里「她自己定的安排」+ 称呼模糊化的针对性测试。
 *
 * 覆盖两件这次修的东西：
 *   1. panelAlarmView / panelSetAlarm 读写 life.json.alarm，set/clear 都走真相源；
 *   2. renderAddressee 把素材里的 {{partner}} 按 persona.callUser 渲染，
 *      默认素材不再写死「哥哥」。
 * 用沙盘 HOME，不碰真机配置。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-alarm-test-'))
process.env.DSH_HOME = HOME

const { panelAlarmView, panelSetAlarm, readLifeState, lifeSpecs } = await import('../lib/life.js')
const { renderAddressee } = await import('../lib/persona.js')
const { DEFAULT_THOUGHTS } = await import('../lib/push.js')

const now = new Date('2026-12-07T10:00:00+08:00')
const futureIso = '2026-12-07T12:00:00+08:00' // 本地 12:00，2 小时后，白天上限内

test('没定安排时视图是空的', () => {
  const v = panelAlarmView({}, now)
  assert.equal(v.ok, true)
  assert.equal(v.has, false)
  assert.equal(v.note, '')
})

test('set 一条安排后能从视图读回，写进的正是 life.json.alarm', () => {
  const v = panelSetAlarm({ action: 'set', note: '把书架理完', at: futureIso }, {}, now)
  assert.equal(v.ok, true)
  assert.equal(v.has, true)
  assert.equal(v.note, '把书架理完')
  assert.equal(v.source, 'plan')
  const state = readLifeState({})
  assert.equal(state.alarm.note, '把书架理完')
  assert.equal(state.alarm.source, 'plan')
  assert.ok(state.alarm.setAt, '要记 setAt，唤醒靠它识别安排被改过')
})

test('clear 回到兜底，不再有 plan 安排', () => {
  const v = panelSetAlarm({ action: 'clear' }, {}, now)
  assert.equal(v.ok, true)
  assert.equal(v.has, false)
  assert.equal(readLifeState({}).alarm.source, 'fallback')
})

test('set 校验：空 note / 过去时间都拒绝，且不破坏已有安排', () => {
  panelSetAlarm({ action: 'set', note: '先定一条', at: futureIso }, {}, now)
  const bad1 = panelSetAlarm({ action: 'set', note: '', at: futureIso }, {}, now)
  assert.equal(bad1.ok, false)
  const bad2 = panelSetAlarm({ action: 'set', note: '手滑', at: '2026-12-07T09:00:00+08:00' }, {}, now)
  assert.equal(bad2.ok, false)
  assert.equal(readLifeState({}).alarm.note, '先定一条', '拒绝时不能覆盖已有安排')
})

test('lifeSpecs 能正常生成三工具（homeTitle 遮蔽 bug 回归）', () => {
  const specs = lifeSpecs({})
  const names = specs.map((s) => s.name)
  assert.ok(names.includes('plan_next'))
  assert.ok(names.includes('check_alarm'))
  assert.ok(names.includes('cancel_alarm'))
  for (const s of specs) assert.ok(s.description && s.description.length > 10)
})

test('称呼渲染：占位符按 persona.callUser 替换', () => {
  // 沙盘里还没有 persona.json，默认「哥哥」
  assert.equal(renderAddressee('想起{{partner}}了'), '想起哥哥了')
  // 写一份 persona，改成别的称呼
  writeFileSync(join(HOME, 'chenchen.persona.json'), JSON.stringify({ callUser: '主人' }), 'utf8')
  assert.equal(renderAddressee('想起{{partner}}了'), '想起主人了')
  // conf 里显式传的优先
  assert.equal(renderAddressee('想起{{partner}}了', { callUser: '哥哥' }), '想起哥哥了')
  // 没有占位符的原样
  assert.equal(renderAddressee('（有点想他，说不出为什么。）'), '（有点想他，说不出为什么。）')
})

test('默认念头素材固定称呼：写死「哥哥」、不用占位符', () => {
  const joined = DEFAULT_THOUGHTS.join('\n')
  assert.ok(!joined.includes('{{partner}}'), '默认素材不该再留占位符')
  assert.ok(joined.includes('哥哥'), '默认素材应写死「哥哥」')
  assert.ok(!/(想|看|问|喊|告诉|打扰|惦记|黏着|蹭过去)[他]/.test(joined), '默认素材不该再把哥哥写成「他」')
  assert.ok(DEFAULT_THOUGHTS.length >= 30)
})

test.after(() => rmSync(HOME, { recursive: true, force: true }))
