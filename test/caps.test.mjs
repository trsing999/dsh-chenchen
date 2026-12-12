// 四路推送的「一天最多几句/次」额度：面板各改各的，代码里不再写死。
// 真相源统一放 chenchen.push.json 的 caps；主动念头那路另走 persona（见 roomview 的写入）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-caps-'))
const H = process.env.DSH_HOME
const PUSH = join(H, 'chenchen.push.json')
const { DEFAULT_CAPS, normalizeCaps, readPushConfig, writePushConfig } = await import('../lib/push.js')

test('缺省值跟原来写死在代码里的数一致', () => {
  assert.deepEqual(DEFAULT_CAPS, { night: 2, tired: 1, recap: 2, memory: 1 })
  assert.deepEqual(normalizeCaps(null), DEFAULT_CAPS)
})

test('写坏的值回退默认，0 保留（关掉这一路），上限 24', () => {
  const c = normalizeCaps({ night: -1, tired: 'x', recap: 0, memory: 99 })
  assert.equal(c.night, 2)
  assert.equal(c.tired, 1)
  assert.equal(c.recap, 0)
  assert.equal(c.memory, 24)
})

test('老配置没有 caps 也能读；写盘后读得回来', () => {
  writeFileSync(PUSH, JSON.stringify({ thoughts: [] }))
  assert.deepEqual(readPushConfig({}).caps, DEFAULT_CAPS)
  const next = { ...readPushConfig({}), caps: { night: 3, tired: 2, recap: 1, memory: 4 } }
  assert.equal(writePushConfig({}, next), true)
  assert.deepEqual(readPushConfig({}).caps, { night: 3, tired: 2, recap: 1, memory: 4 })
})

test('老前端不带 caps 保存时，别把已改好的额度冲掉', () => {
  const cur = readPushConfig({})
  const oldFrontend = {
    reviewTime: cur.reviewTime, items: cur.items, thoughts: cur.thoughts,
    nightThoughts: cur.nightThoughts, tired: cur.tired, memory: cur.memory,
  }
  assert.equal(writePushConfig({}, oldFrontend), true)
  assert.equal(readPushConfig({}).caps.night, 3)
  assert.equal(readPushConfig({}).caps.memory, 4)
})

test.after(() => {
  try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ }
})
