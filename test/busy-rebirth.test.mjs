// 重开后旧任务不落盘：体感句指向"我"、世代归属核对、重开清账本。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-busy-rebirth-'))
const savedHome = process.env.DSH_HOME
process.env.DSH_HOME = HOME
process.on('exit', () => {
  if (savedHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = savedHome
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})

const busy = await import('../lib/busy.js')
const { MIND, AFTER, beginBusy, takeDue, advanceEpoch, clearBusy, peekBusy } = busy
const iso = (ms) => new Date(ms).toISOString()
const busyFile = join(HOME, 'chenchen.busy.json')
const read = () => JSON.parse(readFileSync(busyFile, 'utf8'))

function reset() {
  writeFileSync(busyFile, JSON.stringify({ active: null, worldId: '', epoch: 0 }), 'utf8')
}

test('所有做事体感与做完期望都点明是「我」，指向清楚', () => {
  for (const kind of Object.keys(MIND)) {
    for (const s of MIND[kind]) assert.match(s, /我/, `${kind} 体感: ${s}`)
    for (const s of AFTER[kind]) assert.match(s, /我/, `${kind} 期望: ${s}`)
  }
})

test('登记时打上当前世代与世界，取件时一致才放行', () => {
  reset()
  writeFileSync(busyFile, JSON.stringify({ active: null, worldId: 'default', epoch: 3 }), 'utf8')
  const now = new Date()
  const r = beginBusy('write', { tool: 'note', args: {}, chars: 10 }, now)
  assert.equal(r.ok, true)
  assert.equal(r.active.epoch, 3)
  assert.equal(r.active.worldId, 'default')
  const due = new Date(now.getTime() + 20 * 60000)
  const got = takeDue(peekBusy(due), due)
  assert.ok(got, '同世代同世界应放行')
  assert.equal(got.epoch, 3)
})

test('重开换了 epoch：旧任务到点也不落盘，账本被清', () => {
  reset()
  const now = new Date()
  const r = beginBusy('write', { tool: 'note', args: { file: '日记/旧世界.md' }, chars: 10 }, now)
  assert.equal(r.ok, true)
  const old = r.active
  // 重开：epoch +1，active 清空
  const nextEpoch = advanceEpoch(HOME)
  assert.equal(nextEpoch, 1)
  assert.equal(read().active, null)
  // 模拟旧账本没被清掉、active 还在的极端情况：手动塞回去，但 epoch 已是新的
  writeFileSync(busyFile, JSON.stringify({ active: { ...old, dueAt: iso(now.getTime() - 1000) }, worldId: '', epoch: nextEpoch }), 'utf8')
  const due = new Date(now.getTime() + 60 * 1000)
  const got = takeDue(peekBusy(due), due)
  assert.equal(got, null, '旧世代的任务必须被丢弃')
  assert.equal(read().active, null, '丢弃时把账本也清掉')
})

test('世界变了：旧任务到点也不落盘', () => {
  reset()
  writeFileSync(busyFile, JSON.stringify({ active: null, worldId: 'world-a', epoch: 0 }), 'utf8')
  const now = new Date()
  const r = beginBusy('cook', { tool: 'cook', args: {} }, now)
  assert.equal(r.ok, true)
  const old = r.active
  // 切到 world-b：账本 worldId 改了，active 还是 world-a 的
  writeFileSync(busyFile, JSON.stringify({ active: { ...old, dueAt: iso(now.getTime() - 1000) }, worldId: 'world-b', epoch: 0 }), 'utf8')
  const due = new Date(now.getTime() + 60 * 1000)
  assert.equal(takeDue(peekBusy(due), due), null, '跨世界任务必须被丢弃')
  assert.equal(read().active, null)
})

test('clearBusy 不清世代，只清活儿', () => {
  reset()
  writeFileSync(busyFile, JSON.stringify({ active: null, worldId: 'default', epoch: 7 }), 'utf8')
  clearBusy()
  assert.equal(read().epoch, 7)
  assert.equal(read().worldId, 'default')
  assert.equal(read().active, null)
})

test('重开流程会停掉手上的活儿并换世代，旧账本留进存档', async () => {
  const { mkdirSync } = await import('node:fs')
  const { resetWorld } = await import('../lib/renew.js')
  const world = join(HOME, 'worlds', 'rebirth')
  const room = join(world, 'room')
  mkdirSync(room, { recursive: true })
  reset()
  writeFileSync(busyFile, JSON.stringify({ active: null, worldId: 'rebirth', epoch: 2 }), 'utf8')
  const now = new Date()
  const r = beginBusy('write', { tool: 'note', args: { file: '日记/旧.md' }, chars: 10 }, now)
  assert.equal(r.ok, true)
  assert.equal(read().active.kind, 'write')

  const out = resetWorld(room, { scope: ['persona'], mode: 'archive', now: Date.now() })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(read().active, null, '重开后手上的活儿必须停掉')
  assert.equal(read().epoch, 3, '世代加一')
  assert.ok(existsSync(join(out.archive, 'chenchen.busy.json')), '旧账本留进存档')
})
