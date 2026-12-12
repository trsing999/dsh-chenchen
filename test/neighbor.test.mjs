// 会自己动的街坊：让世界里有别人在过日子。
// 锁四件事：由头必须真落盘（抽不到就不写）、信不冒充哥哥/她自己、
// 静默和冷却拦得住、投递成功才记账。称呼与人物不写死私人名字。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-neighbor-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const N = await import('../lib/neighbor.js')
const A = await import('../lib/association.js')
const M = await import('../lib/multiverse.js')
const { readFileSync: rf } = await import('node:fs')

const conf = { world: 'default' }
const fixed = new Date('2026-12-09T14:00:00')

function reset() {
  for (const f of ['chenchen.neighbor.json', 'chenchen.persona.json']) {
    try { rmSync(join(HOME, f), { force: true }) } catch { /* ignore */ }
  }
  try { rmSync(join(HOME, 'dorm', 'letters'), { recursive: true, force: true }) } catch { /* ignore */ }
  // 2026-12-09 起默认关（先不做这条方向）。这些测试验的是「打开后机制还在」，
  // 所以在隔离环境里显式开；默认关另有一条测试锁住。
  N.saveNeighborConfig({ enabled: true }, HOME)
}

test('默认关着：没人研究这条方向时不往信箱投任何东西', () => {
  for (const f of ['chenchen.neighbor.json']) {
    try { rmSync(join(HOME, f), { force: true }) } catch { /* ignore */ }
  }
  const state = N.readNeighborState(HOME)
  assert.equal(state.config.enabled, false, '默认必须是关')
  assert.equal(N.neighborVerdict(state, fixed, HOME).go, false)
  assert.match(N.neighborVerdict(state, fixed, HOME).why, /关着/u)
})

/** 造一篇她真写下的日记，给街坊当由头。 */
function seedDiary(text = '我把窗帘拉开，看见山成了剪纸，太阳压在山尖上。') {
  const room = join(HOME, 'worlds', 'default', 'room')
  mkdirSync(join(room, '日记'), { recursive: true })
  writeFileSync(join(room, '日记', '2026-12-08.md'), `# 2026-12-08\n\n${text}\n`)
}

test('没有真落盘的东西就不写，绝不凭空编一句', () => {
  reset()
  const state = N.readNeighborState(HOME)
  const v = N.neighborVerdict(state, fixed, HOME)
  assert.equal(v.go, true, '此刻判定可写')
  assert.equal(N.composeLetter(conf, fixed, state), null, '没素材就不写')
})

test('由头取自她的日记原话；信里不冒充哥哥、不写私人名字', () => {
  reset()
  seedDiary()
  const state = N.readNeighborState(HOME)
  const letter = N.composeLetter(conf, fixed, state)
  assert.ok(letter && letter.ok, '有素材就写得出来')
  assert.ok(letter.text.includes('山成了剪纸'), '借了她真写的那句当由头')
  assert.doesNotMatch(letter.text, /\{\{partner\}\}/u, '称呼占位符在出口前不该漏出来')
  assert.doesNotMatch(letter.text, /哥哥|主人/u, '信里不写死私人称呼')
  assert.ok(M.PRESETS.some((p) => p.id === letter.preset), '街坊来自预设，不是临时编的人')
})

test('街坊来信进联想素材：neighbor 源、专属句式，不套 echo', () => {
  reset()
  seedDiary()
  const conf2 = { world: 'default', association: { enabled: true, sources: ['neighbor'], shapes: ['touch'] } }
  // 先把信真的送进信箱
  const got = N.deliverLetter(conf2, fixed, false, HOME)
  assert.equal(got.ok, true, `投递成功：${got.why}`)
  const raw = A.collectRaw(conf2, fixed)
  assert.ok(raw.some((m) => m.kind === 'neighbor'), '信箱里的来信进了素材池')
  // 专属句式：说「信里」，不说 {{partner}} 说过
  const line = A.shapeOf({ kind: 'neighbor', text: '门口又听见你那边有动静' }, 'touch', 0, conf2)
  assert.match(line, /信|拆开/u)
  assert.doesNotMatch(line, /说过/u)
  // 面板存配置时 neighbor/intent 不被悄悄丢掉（旧 bug）
  const norm = A.normalizeAssociation({ sources: ['intent', 'neighbor'] })
  assert.ok(norm.sources.includes('intent') && norm.sources.includes('neighbor'))
})

test('投递成功才记账：今天封数 +1、冷却生效', () => {
  reset()
  seedDiary()
  const got = N.deliverLetter(conf, fixed, false, HOME)
  assert.equal(got.ok, true)
  const after = N.readNeighborState(HOME)
  assert.equal(after.sentToday, 1)
  assert.equal(after.dayKey, '2026-12-09')
  assert.ok(after.lastAt, '记了上次时间')
  const v = N.neighborVerdict(after, fixed, HOME)
  assert.equal(v.go, false, '刚写完，间隔没到')
  assert.match(v.why, /小时/u)
})

test('静默时段和忙碌都不投', () => {
  reset()
  seedDiary()
  // 23:10-08:00 是默认静默；凌晨三点必在静默里
  const night = new Date('2026-12-09T03:00:00')
  const state = N.readNeighborState(HOME)
  const quiet = N.neighborVerdict(state, night, HOME, false)
  assert.equal(quiet.go, false)
  assert.match(quiet.why, /静默/u)
  const busy = N.neighborVerdict(state, fixed, HOME, true)
  assert.equal(busy.go, false)
  assert.match(busy.why, /忙/u)
})

test('今天满了就不写；面板配置只收认识的键', () => {
  reset()
  seedDiary()
  const full = N.readNeighborState(HOME)
  full.dayKey = '2026-12-09'
  full.sentToday = full.config.maxPerDay
  assert.equal(N.neighborVerdict(full, fixed, HOME).go, false)
  const saved = N.saveNeighborConfig({ enabled: false, maxPerDay: 1, gapHours: 70, bogus: 'x' }, HOME)
  assert.equal(saved.config.enabled, false)
  assert.equal(saved.config.maxPerDay, 1)
  assert.equal(saved.config.gapHours, 70)
  assert.equal('bogus' in saved.config, false)
})

test('注册表里没别人时用预设笔友，人物名单不写死私人名字', () => {
  reset()
  seedDiary()
  const all = JSON.stringify(N.LETTER_SHAPES) + JSON.stringify(M.PRESETS)
  assert.doesNotMatch(all, /哥哥|主人|阿简/u)
  assert.ok(M.PRESETS.length >= 6, '有够用的街坊预设')
})
