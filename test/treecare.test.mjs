// 2026-12-08 主人要「浇水、修剪之类的互动按键，点了真的会变」。
//
// 钉住三件事：
//   1. 浇水每次都单独记一条；生长按「浇了几次」算，每 3 次出一片叶；
//   2. 修剪只剪枝、不动浇过的水，芽太小不让剪、一天一次；
//   3. 面板要读的状态跟账本一致（能不能浇 / 能不能剪 / 为什么不能）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-care-'))
const care = await import('../lib/treecare.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const room = join(H, 'worlds', 'default', 'room')
const treeDir = join(room, '窗台', '小树')
const stateFile = join(treeDir, '小树.json')
const toolsDir = join(H, 'tools')

// tools 目录空着：没有 tree_view.py，重画那步自己跳过——账本照样记账。
const conf = { world: 'default', toolsDir, python: 'definitely-not-python' }

function seed(state) {
  rmSync(join(H, 'worlds'), { recursive: true, force: true })
  mkdirSync(treeDir, { recursive: true })
  mkdirSync(toolsDir, { recursive: true })
  writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8')
}

const read = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const at = (iso) => new Date(iso + 'T12:00:00')

const YOUNG = { 种下: '2026-12-08', 浇水: [{ 日子: '2026-12-08', 话: '今天看见山成了剪纸' }] }
const GROWN = {
  种下: '2026-12-01',
  浇水: [
    { 日子: '2026-12-01', 话: '一' },
    { 日子: '2026-12-02', 话: '二' },
    { 日子: '2026-12-03', 话: '三' },
  ],
}

test('浇一次：账本多一勺水，那天说的话原样存着', () => {
  seed(GROWN)
  const out = care.waterTree(conf, '今天风大', at('2026-12-05'))
  assert.equal(out.ok, true)
  assert.equal(out.n, 4)
  assert.equal(out.days, 4, '浇了四次')
  assert.equal(out.leaves, 1, '三次浇水已经长出一片叶')
  assert.equal(out.grew, false, '第四次还没攒够下一片')
  const state = read()
  assert.equal(state.浇水.length, 4)
  assert.deepEqual(state.浇水[3], { 日子: '2026-12-05', 话: '今天风大' })
})

test('同一天再浇：每次都往前长，第 5 次不重复出叶', () => {
  seed(GROWN)
  const first = care.waterTree(conf, '第一句', at('2026-12-05'))
  assert.equal(first.days, 4)
  const second = care.waterTree(conf, '又说一句', at('2026-12-05'))
  assert.equal(second.ok, true)
  assert.equal(second.grew, false, '4→5 次没到下一片')
  assert.equal(second.n, 5, '每次都单独记一条')
  assert.equal(second.days, 5, '生长按 5 次算，不再按不同日子')
  const state = read()
  assert.equal(state.浇水.length, 5)
  assert.deepEqual(state.浇水[4], { 日子: '2026-12-05', 话: '又说一句' }, '两句话不合并')
})

test('每三次浇水长一片叶：第三次就真长', () => {
  seed({ 种下: '2026-12-01', 浇水: [
    { 日子: '2026-12-01', 话: '一' }, { 日子: '2026-12-02', 话: '二' },
  ] })
  const first = care.waterTree(conf, '三', at('2026-12-03'))
  assert.equal(first.days, 3)
  assert.equal(first.leaves, 1)
  assert.equal(first.grew, true, '攒够三次才长叶')
  assert.match(first.said, /新叶/u)
  const second = care.waterTree(conf, '四', at('2026-12-04'))
  assert.equal(second.grew, false, '第四次不重复长')
})

test('同一天浇三次：按次数算，第三次就长出一片叶', () => {
  seed({ 种下: '2026-12-01', 浇水: [{ 日子: '2026-12-01', 话: '一' }] })
  const a = care.waterTree(conf, '二', at('2026-12-01'))
  const b = care.waterTree(conf, '三', at('2026-12-01'))
  assert.equal(a.n, 2)
  assert.equal(b.n, 3, '账本三条')
  assert.equal(b.days, 3, '生长按 3 次算')
  assert.equal(b.leaves, 1, '第三次长出一片叶')
  assert.equal(b.grew, true)
})

test('修剪：芽太小不让剪', () => {
  seed(YOUNG)
  const out = care.pruneTree(conf, '', at('2026-12-08'))
  assert.equal(out.ok, false)
  assert.match(out.error, /芽/u)
  assert.equal(read().修剪, undefined, '没记一笔')
})

test('修剪：剪一次记一笔，浇过的水一个都不动；一天只剪一次', () => {
  seed(GROWN)
  const out = care.pruneTree(conf, '底下太挤了', at('2026-12-05'))
  assert.equal(out.ok, true)
  assert.equal(out.pruned, 1)
  const state = read()
  assert.equal(state.浇水.length, 3, '剪枝不该动浇水记录')
  assert.equal(state.修剪.length, 1)
  assert.deepEqual(state.修剪[0], { 日子: '2026-12-05', 话: '底下太挤了' })

  const again = care.pruneTree(conf, '', at('2026-12-05'))
  assert.equal(again.ok, false)
  assert.match(again.error, /今天/u)
  assert.equal(read().修剪.length, 1)
})

test('面板状态：说清楚能不能浇、能不能剪、为什么', () => {
  seed(GROWN)
  const fresh = care.treeCare(conf, at('2026-12-05'))
  assert.equal(fresh.canWater, true)
  assert.equal(fresh.canPrune, true)
  assert.equal(fresh.n, 3)
  assert.equal(fresh.days, 3, '浇了三次')
  assert.equal(fresh.leaves, 1)
  assert.equal(fresh.day, 5, '12-01 种下，12-05 是第 5 天')

  care.waterTree(conf, '', at('2026-12-05'))
  care.pruneTree(conf, '', at('2026-12-05'))
  const after = care.treeCare(conf, at('2026-12-05'))
  assert.equal(after.canWater, true, '今天浇过也还能再浇，账上每次都记')
  assert.equal(after.canPrune, false, '今天剪过了')
  assert.match(after.pruneWhy, /今天/u)
})

test('树不在（没有小树.json）：别假装浇成功', () => {
  seed(GROWN)
  rmSync(stateFile, { force: true })
  const out = care.waterTree(conf, '', at('2026-12-05'))
  assert.equal(out.ok, false)
  assert.match(out.error, /还没有这棵树/u)
})
