/**
 * 窗台那棵树由插件自己养：起、停、别起第二份。
 * 这里只测「不装 python / 没脚本」这条安全路径和路径算法；真起进程留给集成验证。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('没装脚本就老实回「没画起来」，不抛、不卡', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'cc-tree-empty-'))
  const { startTreeLoop, treeLoopState, stopTreeLoop } = await import('../lib/treeloop.js')
  const r = startTreeLoop({ world: 'default', toolsDir: empty, python: 'python' })
  assert.equal(r.ok, false)
  assert.match(r.why, /tree_view\.py/u)
  assert.equal(treeLoopState().running, false)
  stopTreeLoop()
})

test('画落在房间窗台上，不落在 report 里', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cc-tree-home-'))
  mkdirSync(join(home, 'worlds', 'default', 'room', '窗台'), { recursive: true })
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const { treePageOf } = await import('../lib/treeloop.js')
    const page = treePageOf({ world: 'default' })
    assert.equal(page, join(home, 'worlds', 'default', 'room', '窗台', '小树.html'))
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})
