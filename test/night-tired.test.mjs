// 静默时段不再整段哑着：夜里说她自己的那点事（半夜醒、做梦），
// 疲劳时段只说困，手上还有活就说"撑一下"。
// 这两条都是"换一套话"，不是"多推几路"——所以节流写死在判定里，别的地方不用管。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-night-'))
const {
  nightWindow, nightKeyOf, rollNightAt, shouldSpeakAtNight, pickNightThought,
  tiredIndexAt, tiredVerdict, pickTiredThought, readState, writeState,
} = await import('../lib/proactive.js')
const push = await import('../lib/push.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const at = (h, m = 0, day = 8) => new Date(2026, 11, day, h, m, 0, 0)
const HOUR = 3600000
const MIN = 60000

test('一夜从入睡那天算起：凌晨那半段不算新的一夜', () => {
  const evening = nightWindow(at(23, 0), '21:30', '09:30')
  const dawn = nightWindow(at(3, 0, 9), '21:30', '09:30')
  assert.equal(evening.key, '2026-12-08')
  assert.equal(dawn.key, '2026-12-08', '凌晨三点还是同一夜')
  assert.equal(evening.startMs, dawn.startMs)
  assert.equal(evening.endMs - evening.startMs, 12 * HOUR, '21:30 到次日 09:30 是 12 小时')
  // 不跨午夜的那种（凌晨 1 点到 6 点）也要认
  assert.equal(nightKeyOf(at(2, 0, 9), '01:00', '06:00'), '2026-12-09')
})

test('刚躺下不吵、快起床不吵、一夜最多两次', () => {
  const win = nightWindow(at(23, 0), '21:30', '09:30')
  const base = { nightKey: win.key, nightCount: 0, nightAt: '', nightNextAt: '' }
  const early = shouldSpeakAtNight(base, win.startMs + 20 * MIN, win)
  assert.equal(early.go, false)
  assert.match(early.why, /还没睡着/u)

  const beforeWake = shouldSpeakAtNight(base, win.endMs - 20 * MIN, win)
  assert.equal(beforeWake.go, false)
  assert.match(beforeWake.why, /快起床/u)

  const twice = shouldSpeakAtNight({ ...base, nightCount: 2 }, win.startMs + 4 * HOUR, win)
  assert.equal(twice.go, false)
  assert.match(twice.why, /已经醒过 2 次/u)

  // 两次之间要隔开
  const justNow = shouldSpeakAtNight({
    ...base, nightCount: 1, nightAt: '2026-12-08T23:40:00',
  }, at(9, 0, 9).getTime(), win)
  assert.equal(justNow.go, false, '刚醒过那句还没过多久，不能又来一句')
})

test('夜里那套有自己的池子，白天的念头一条都不进来', () => {
  for (const line of push.NIGHT_THOUGHTS) {
    assert.match(line, /^（.*）$/u, `夜里那句要写成括号独白：${line}`)
  }
  // 白天池子里那些"醒着在屋里"的现场（窗台、锅、书架）不该出现在夜里
  const leak = push.NIGHT_THOUGHTS.filter((line) => /窗台|锅还炖着|书架|笔快没水/u.test(line))
  assert.deepEqual(leak, [])
  // 钟点一律不写：作息是可改的，写死三点就会露馅
  const clocky = push.NIGHT_THOUGHTS.filter((line) => /\d\s*点|凌晨|半夜两点/u.test(line))
  assert.deepEqual(clocky, [])
  assert.equal(pickNightThought([], 0), push.NIGHT_THOUGHTS[0], '池子空着就回内置，不能没话说')
})

test('疲劳时段：段内只说困，一段一天只开口一次', () => {
  const tired = push.normalizeTired({ ranges: ['14:00-15:30'] })
  const state = { tiredKey: '', tiredIndex: 0 }
  assert.equal(tiredIndexAt(tired.ranges, at(13, 30)), -1)
  assert.equal(tiredVerdict(tired, state, at(13, 30)).go, false)

  const first = tiredVerdict(tired, state, at(14, 20))
  assert.equal(first.go, true)
  assert.equal(first.key, '2026-12-08#0')

  const again = tiredVerdict(tired, { tiredKey: first.key }, at(15, 0))
  assert.equal(again.go, false, '同一段里说第二遍就成了复读')
  assert.equal(tiredVerdict(tired, { tiredKey: first.key }, at(14, 20, 9)).go, true, '换一天再说')
})

test('疲劳时段：手上还有活就换成"撑一下"那套', () => {
  const tired = push.normalizeTired({
    ranges: ['14:00-15:30'],
    rest: ['（困A）'],
    working: ['（撑A）'],
  })
  assert.equal(pickTiredThought(tired, false, 0), '（困A）')
  assert.equal(pickTiredThought(tired, true, 0), '（撑A）')
  // 两套都被清空时回内置，不能递一句空话
  assert.ok(pickTiredThought({ rest: [], working: [] }, false, 0).length > 0)
  assert.ok(pickTiredThought({ rest: [], working: [] }, true, 0).length > 0)
})

test('时间段清空就是关掉这一路；写坏的时间段不猜', () => {
  assert.deepEqual(push.normalizeTired({ ranges: [] }).ranges, [])
  assert.deepEqual(push.normalizeTired({ ranges: ['乱写'] }).ranges, [])
  assert.deepEqual(push.normalizeTired(null).ranges, ['14:00-15:30'], '没配过才用默认那段')
  const off = push.normalizeTired({ ranges: [] })
  assert.equal(tiredVerdict(off, {}, at(14, 20)).go, false)
})

test('配置读写：夜里那套存得下，面板老版本保存也不会把它冲掉', () => {
  const conf = {}
  push.writePushConfig(conf, { thoughts: ['白天一句'], nightThoughts: ['（半夜醒）'], tired: { ranges: ['02:00-03:00'], rest: ['（困）'], working: ['（撑）'] } })
  const saved = JSON.parse(readFileSync(join(H, 'chenchen.push.json'), 'utf8'))
  assert.deepEqual(saved.nightThoughts, ['（半夜醒）'])
  assert.deepEqual(saved.tired.ranges, ['02:00-03:00'])

  // 面板这一版还不发 nightThoughts / tired：保存时得原样留着。
  push.writePushConfig(conf, { thoughts: ['白天换个说法'] })
  const again = push.readPushConfig(conf)
  assert.deepEqual(again.nightThoughts, ['（半夜醒）'])
  assert.deepEqual(again.tired.ranges, ['02:00-03:00'])
  assert.deepEqual(again.thoughts, ['白天换个说法'])
})

test('夜里和疲劳的次数可从面板改，填 0 就关掉', () => {
  const win = nightWindow(at(23, 0), '21:30', '09:30')
  const mid = win.startMs + 5 * HOUR
  const base = { nightKey: win.key, nightCount: 2, nightAt: '', nightNextAt: '' }
  assert.equal(shouldSpeakAtNight(base, mid, win, 3).go, true, '额度调到 3 次，第三次能醒')
  assert.equal(shouldSpeakAtNight(base, mid, win, 2).go, false, '还是 2 次就满了')
  assert.equal(shouldSpeakAtNight(base, mid, win, 0).go, false, '0 = 夜里不醒')

  const tiredRanges = { ranges: ['14:00-15:00'], rest: [], working: [] }
  const st = { tiredKey: '2026-12-08#0', tiredCount: 1 }
  assert.equal(tiredVerdict(tiredRanges, st, at(14, 20, 8), 2).go, true)
  assert.equal(tiredVerdict(tiredRanges, st, at(14, 20, 8), 1).go, false)
  assert.equal(tiredVerdict(tiredRanges, st, at(14, 20, 8), 0).go, false, '0 = 关掉疲劳时段')
  // 老状态没有 tiredCount，仍按「一段一次」算
  assert.equal(tiredVerdict(tiredRanges, { tiredKey: '2026-12-08#0' }, at(14, 20, 8), 1).go, false)
})

test('状态里那几个夜晚/疲劳字段读得回来', () => {
  const st = {
    lastAt: '', talkedAt: '', nextDueAt: '', todayKey: '2026-12-08', todayCount: 0, thoughtIndex: 0,
    nightKey: '2026-12-08', nightCount: 1, nightAt: '2026-12-08T23:50:00', nightNextAt: '', nightIndex: 3,
    tiredKey: '2026-12-08#0', tiredCount: 2, tiredIndex: 2,
  }
  writeState(st, H)
  const back = readState(H)
  assert.equal(back.nightKey, '2026-12-08')
  assert.equal(back.nightCount, 1)
  assert.equal(back.nightIndex, 3)
  assert.equal(back.tiredKey, '2026-12-08#0')
  assert.equal(back.tiredCount, 2)
  assert.equal(back.tiredIndex, 2)
  // 约的醒点落在窗口里，不会约到刚躺下或快起床
  const win = nightWindow(at(23, 0), '21:30', '09:30')
  for (const r of [0, 0.5, 1]) {
    const t = Date.parse(rollNightAt(win, r))
    assert.ok(t >= win.startMs + 45 * MIN && t <= win.endMs - 40 * MIN)
  }
})
