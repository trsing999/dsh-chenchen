// 长势的按住/真删：暂停清单、真删不进回收站、删文件时销掉背后的 busy 账。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-treecontrol-'))
const ROOM = join(HOME, 'worlds', 'default', 'room')
const savedHome = process.env.DSH_HOME
process.env.DSH_HOME = HOME
process.on('exit', () => {
  if (savedHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = savedHome
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})

mkdirSync(join(ROOM, '窗台', '小树'), { recursive: true })
mkdirSync(join(ROOM, '.trash'), { recursive: true })

const tc = await import('../lib/treecontrol.js')
const { scanRoom } = await import('../lib/roomtree.js')
const busy = await import('../lib/busy.js')
const { readPause, pausedKeys, keyOf, setFilePause, removeFile, removeThing, activeThing } = tc

function seedBusy(file) {
  writeFileSync(join(HOME, 'chenchen.busy.json'), JSON.stringify({
    active: {
      id: 'task-1', kind: 'write', label: '写本子',
      startedAt: new Date().toISOString(), dueAt: new Date(Date.now() + 20 * 60000).toISOString(),
      estimateMin: 20, mindFired: 0,
      payload: { tool: 'note', args: { file } },
      epoch: 0, worldId: 'default',
    },
    last: null, worldId: 'default', epoch: 0,
  }, null, 2), 'utf8')
}

test('暂停清单读写：按住一个文件，key 形状稳定、坏文件当空', () => {
  const key = keyOf('file', '窗台/小树.md')
  assert.equal(key, 'file:窗台/小树.md')
  const r = setFilePause('窗台/小树.md', true)
  assert.equal(r.ok, true)
  assert.equal(r.paused, true)
  assert.ok(pausedKeys().includes(key))
  assert.equal(readPause().items[key].rel, '窗台/小树.md')
  // 放开
  const off = setFilePause('窗台/小树.md', false)
  assert.equal(off.paused, false)
  assert.ok(!pausedKeys().includes(key))
  // 坏 json 不炸
  writeFileSync(join(HOME, 'chenchen.tree-pause.json'), '{坏', 'utf8')
  assert.deepEqual(readPause(), { version: 1, items: {} })
})

test('被按住的文件从「还在长」里摘出去', () => {
  const file = join(ROOM, '窗台', '小树.md')
  writeFileSync(file, '一棵籽', 'utf8')
  const before = scanRoom(ROOM)
  assert.ok(before.growing.some((g) => g.rel === '窗台/小树.md'), '刚写过，该在长')
  setFilePause('窗台/小树.md', true)
  const after = scanRoom(ROOM, { paused: new Set(pausedKeys()) })
  assert.ok(!after.growing.some((g) => g.rel === '窗台/小树.md'), '按住后不该在长')
  setFilePause('窗台/小树.md', false)
})

test('真删文件：不进回收站，且销掉指向它的 busy 账', () => {
  const rel = '窗台/小树/小树.json'
  const file = join(ROOM, rel)
  writeFileSync(file, '{"浇水":[]}', 'utf8')
  seedBusy(rel)
  assert.ok(busy.peekBusy(), '账本里该有进行中的事')

  const result = removeFile(file, rel)
  assert.equal(result.ok, true)
  assert.equal(result.removed, true)
  assert.equal(existsSync(file), false, '文件真删了')
  // 关键：回收站里没有它——和重开 purge 一样，真删
  const trashFiles = existsSync(join(ROOM, '.trash')) ? readdirSafe(join(ROOM, '.trash')) : []
  assert.ok(!trashFiles.some((f) => f.includes('小树.json')), '不该留进回收站')
  // 关键：busy 账也销了，到点不会 __commit 把它写回来
  assert.equal(busy.peekBusy(), null, '文件背后的账该一起销掉')
})

test('删掉一件进行中的事：账销掉，到点不再写回', () => {
  seedBusy('日记/今天.md')
  const a = activeThing()
  assert.ok(a && a.id === 'task-1')
  assert.equal(a.file, '日记/今天.md')
  const result = removeThing('task-1')
  assert.equal(result.ok, true)
  assert.equal(busy.peekBusy(), null)
  // 账没了，removeThing 再调一次该拒绝
  assert.equal(removeThing('task-1').ok, false)
})

test('崩坏数据不抛：空账本读不到进行中的事', () => {
  writeFileSync(join(HOME, 'chenchen.busy.json'), '{坏', 'utf8')
  assert.equal(activeThing(), null)
})

function readdirSafe(dir) {
  try {
    return readdirSync(dir, { recursive: true }).map(String)
  } catch {
    return []
  }
}
