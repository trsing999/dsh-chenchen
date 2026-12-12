// 主动开口间隔：上限内随机，不卡整点，绝不冷落超过上限。
// 用沙盘 HOME，隔断真实配置。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-proactive-'))
const { shouldSpeak, occupied, gapLimitOf, rollNextDue, readState, writeState } = await import('../lib/proactive.js')
const { readPersona, writePersona } = await import('../lib/persona.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const persona = (over = {}) => ({
  proactive: { enabled: true, maxGapHours: 2, quietHours: [], maxPerDay: 9, ...over },
  traits: { clinginess: 90 },
})
const state = (over = {}) => ({ lastAt: '', nextDueAt: '', todayKey: '', todayCount: 0, thoughtIndex: 0, ...over })
const ms = (s) => Date.parse(s)
const T0 = ms('2026-12-07T10:00:00Z')

test('上限取面板数字，manualGap 不再影响', () => {
  assert.equal(gapLimitOf(persona({ maxGapHours: 3, manualGap: false })), 3)
  assert.equal(gapLimitOf(persona({ maxGapHours: 3, manualGap: true })), 3)
  // 非法值回退到粘人档位
  assert.equal(gapLimitOf(persona({ maxGapHours: 0, manualGap: false })), 2)
})

test('手上有事时不推通用念头，事歇了照常推', () => {
  // busyHint 可注入：true=账本里有一件在进行中，false=空手。
  assert.equal(occupied(true), true)
  assert.equal(occupied(false), false)
  const go = shouldSpeak(persona(), state({ lastAt: '2026-12-07T07:00:00Z' }), T0, false)
  assert.equal(go.go, true, '空手时该到点就开口')
  const stopped = shouldSpeak(persona(), state({ lastAt: '2026-12-07T07:00:00Z' }), T0, true)
  assert.equal(stopped.go, false, '正忙着时不说想你的话')
  assert.match(stopped.why, /忙/)
})

test('随机间隔落在 [上限/10, 上限/2]，且同样本多次不同', () => {
  for (const limit of [1, 2, 3, 5, 8, 24]) {
    const gaps = [0, 0.25, 0.5, 0.75, 1].map((r) => (ms(rollNextDue(limit, T0, r)) - T0) / 3600000)
    const lo = limit / 10
    const hi = limit / 2
    for (const g of gaps) {
      assert.ok(g >= lo - 1e-6 && g <= hi + 1e-6, `${limit}h 档的 ${g.toFixed(2)}h 越界`)
    }
    // 随机端点确实拉开：上限的 1/10 到 1/2
    assert.ok(Math.abs(gaps[0] - lo) < 1e-6, '最小值应是上限的 1/10')
    assert.ok(Math.abs(gaps.at(-1) - hi) < 1e-6, '最大值应是上限的 1/2')
  }
})

test('每次递话现约一个不同时刻（换档不固定）', () => {
  // 模拟 rand 变化：两次约出来的间隔不同，且都在 [上限/10, 上限/2] 内
  const a = (ms(rollNextDue(3, T0, 0.1)) - T0) / 3600000
  const b = (ms(rollNextDue(3, T0, 0.8)) - T0) / 3600000
  assert.notEqual(a.toFixed(3), b.toFixed(3))
  assert.ok(a >= 0.3 && a <= 1.5 && b >= 0.3 && b <= 1.5)
})

test('自定义窗口比例生效，且老配置没有字段时回退默认 10%~50%', () => {
  const win = { minPct: 5, maxPct: 20 }
  const lo = (ms(rollNextDue(2, T0, 0, win)) - T0) / 3600000
  const hi = (ms(rollNextDue(2, T0, 1, win)) - T0) / 3600000
  assert.ok(Math.abs(lo - 0.1) < 1e-6, `5% 上限应是 0.1h，实际 ${lo}`)
  assert.ok(Math.abs(hi - 0.4) < 1e-6, `20% 上限应是 0.4h，实际 ${hi}`)
  // 没传 win：仍按 10%~50%
  assert.ok(Math.abs((ms(rollNextDue(2, T0, 0)) - T0) / 3600000 - 0.2) < 1e-6)
  // 比例写反也收敛：最晚不会早于最早
  const swap = (ms(rollNextDue(2, T0, 0, { minPct: 60, maxPct: 20 })) - T0) / 3600000
  assert.ok(swap >= 0.4 && swap <= 1.2)
})

test('窗口比例随 persona 落盘并读回，非法值收敛到合法区间', () => {
  const p = writePersona({
    proactive: { rollMinPct: 15, rollMaxPct: 40, maxGapHours: 2, manualGap: true },
  }, H)
  assert.equal(p.proactive.rollMinPct, 15)
  assert.equal(p.proactive.rollMaxPct, 40)
  const back = readPersona(H).proactive
  assert.equal(back.rollMinPct, 15)
  assert.equal(back.rollMaxPct, 40)
  // 写反：收敛成 max = min + 1
  const fixed = writePersona({ proactive: { rollMinPct: 60, rollMaxPct: 20 } }, H)
  assert.ok(fixed.proactive.rollMaxPct > fixed.proactive.rollMinPct, '最晚必须晚于最早')
})

test('没到约好的点不说，到了才说', () => {
  const p = persona()
  const st = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: '2026-12-07T11:00:00Z' })
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T10:59:00Z')).go, false)
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T11:01:00Z')).go, true)
})

test('硬承诺：随机约再晚也不超过上次开口 + 上限', () => {
  const p = persona({ maxGapHours: 2 })
  // 约到 5 小时后，但上限只有 2 小时 → 12:00 就该说
  const st = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: '2026-12-07T15:00:00Z' })
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T11:59:00Z')).go, false)
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T12:01:00Z')).go, true)
})

test('面板把上限改小，旧的晚约时刻立刻被压回来', () => {
  const st = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: '2026-12-07T11:45:00Z' })
  const old = persona({ maxGapHours: 2 })  // 11:45 在 2h 上限内
  assert.equal(shouldSpeak(old, st, ms('2026-12-07T11:20:00Z')).go, false)
  const small = persona({ maxGapHours: 1 }) // 改成 1h → 11:00 就该说
  assert.equal(shouldSpeak(small, st, ms('2026-12-07T11:05:00Z')).go, true)
})

test('老状态没有 nextDueAt 时按上限兜底，不立刻炸出来', () => {
  const p = persona({ maxGapHours: 2 })
  const st = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: '' })
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T10:30:00Z')).go, false)
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T12:01:00Z')).go, true)
})

test('静默时段与每日上限仍然一票否决', () => {
  const quiet = persona({ quietHours: ['23:10-08:00'] })
  const st = state({ lastAt: '2026-12-07T09:00:00Z', nextDueAt: '2026-12-07T09:30:00Z' })
  // 不带 Z = 本地时区（本机 GMT+8），凌晨 1 点落在静默时段
  assert.equal(shouldSpeak(quiet, st, ms('2026-12-08T01:00:00')).go, false)
  const capped = persona({ maxPerDay: 2 })
  const st2 = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: '2026-12-07T10:30:00Z', todayKey: '2026-12-07', todayCount: 2 })
  assert.equal(shouldSpeak(capped, st2, ms('2026-12-07T11:00:00Z')).go, false)
})

test('「刚做完的那件」不算额度：今天说满了也照样回报，且不占念头数', () => {
  const capped = persona({ maxPerDay: 4 })
  // 今天 4 条念头已经说满
  const full = state({
    lastAt: '2026-12-07T10:00:00Z', nextDueAt: '2026-12-07T10:30:00Z',
    todayKey: '2026-12-07', todayCount: 4,
  })
  const at = ms('2026-12-07T11:00:00Z')
  // 普通念头被 4 条上限挡住
  assert.equal(shouldSpeak(capped, full, at, false, true, 'thought').go, false)
  // 刚做完的回报不受上限挡：material='done'
  assert.equal(shouldSpeak(capped, full, at, false, true, 'done').go, true)
})

test('nextDueAt 能落盘并读回（持久化）', () => {
  const st = state({ lastAt: '2026-12-07T10:00:00Z', nextDueAt: rollNextDue(2, T0, 0.4), thoughtIndex: 3 })
  assert.equal(writeState(st, H), true)
  const back = readState(H)
  assert.equal(back.nextDueAt, st.nextDueAt)
  assert.equal(back.thoughtIndex, 3)
})

console.log('proactive 间隔测试通过')
