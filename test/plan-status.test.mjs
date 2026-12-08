// 「规划并没有推送」那次的真相：配置里 text 是空的，planDue 第一条就 false，
// 日志里连 why 都没有。这里把「为什么不会推」钉成面板能说出口的几种状态。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-plan-state-'))
const plan = await import('../lib/plan.js')
const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const conf = { world: 'default', timeZone: 'Asia/Shanghai' }
const seed = (raw) => {
  mkdirSync(join(H, 'worlds', 'default'), { recursive: true })
  writeFileSync(join(H, 'chenchen.plan.json'), JSON.stringify(raw), 'utf8')
}
const at = (h, m = 0) => new Date(2026, 11, 8, h, m, 0, 0)

test('没写内容：说「还没内容」，不糊弄成排上了', () => {
  seed({ text: '', time: '09:30', enabled: true })
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'empty')
  assert.equal(s.hasText, false)
  assert.equal(s.nextAt, '')
  assert.match(s.note, /不会提醒/u)
})

test('有内容、还没到点：排上了，下次在今天的那个点', () => {
  seed({ text: '- 把书架理出来', time: '21:00', enabled: true })
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'waiting')
  assert.ok(s.nextAt, '要给下次时间')
  assert.equal(new Date(s.nextAt).getHours(), 21)
})

test('有内容、已过点还没推：到点了，等下一轮（不装没事）', () => {
  seed({ text: '- 把书架理出来', time: '09:30', enabled: true })
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'due')
  assert.equal(s.dueNow, true)
})

test('今天已经提过：说提过了，下次是明天', () => {
  seed({ text: '- 把书架理出来', time: '09:30', enabled: true, lastDay: '2026-12-08' })
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'fired')
  assert.equal(s.firedToday, true)
  assert.equal(new Date(s.nextAt).getDate(), 9, '下次该是明天')
})

test('开关关着：说关着，别让人以为在等', () => {
  seed({ text: '- 把书架理出来', time: '09:30', enabled: false })
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'off')
  assert.match(s.note, /开关/u)
})

test('时间落在静默里：说破「这条永远等不到」', () => {
  seed({ text: '- 把书架理出来', time: '23:30', enabled: true })
  writeFileSync(join(H, 'chenchen.persona.json'),
    JSON.stringify({ proactive: { quietHours: ['23:00-09:30'] } }), 'utf8')
  const s = plan.planStatus(conf, at(10))
  assert.equal(s.state, 'quiet')
  assert.match(s.note, /静默/u)
})
