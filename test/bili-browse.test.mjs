// B站改动（2026-12-09）：不再自动推，改由她自己去刷，刷完按面板间隔冷却。
// 这里锁两件容易回退的事：
//   1. proactive 里不再 import/调用那套自动分享（pickShare/markShared/digestFresh）；
//   2. 冷却逻辑按「多久刷一次」的分钟数算，没到点不硬拦（返回 minLeft 让调用方劝一句）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const B = await import('../lib/bililink.js')

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0)

/** 断言只看真代码，不扫注释——注释里写「已删掉 pickShare」不该算它还在。 */
const code = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//gu, '')   // 块注释
  .split(/\r?\n/u)
  .map((line) => line.replace(/\/\/.*$/u, '')) // 行注释
  .join('\n')

test('没刷过随时能去；刷过按面板分钟数冷却', () => {
  const never = B.browseVerdict({ lastBrowseAt: '', everyMin: 30 }, NOW)
  assert.equal(never.ok, true)
  assert.equal(never.minLeft, 0)

  const recent = B.browseVerdict({ lastBrowseAt: new Date(NOW - 10 * 60_000).toISOString(), everyMin: 30 }, NOW)
  assert.equal(recent.ok, false)
  assert.equal(recent.minLeft, 20, '还差 20 分钟')

  const old = B.browseVerdict({ lastBrowseAt: new Date(NOW - 40 * 60_000).toISOString(), everyMin: 30 }, NOW)
  assert.equal(old.ok, true)
  assert.equal(old.minLeft, 0)
})

test('间隔按分钟读，面板范围 5~720，异常值回默认 30', () => {
  assert.equal(B.browseVerdict({ lastBrowseAt: '', everyMin: 5 }, NOW).everyMin, 5)
  assert.equal(B.browseVerdict({ lastBrowseAt: '', everyMin: 9999 }, NOW).everyMin, 720)
  assert.equal(B.browseVerdict({ lastBrowseAt: '', everyMin: 1 }, NOW).everyMin, 5)
  assert.equal(B.browseVerdict({ lastBrowseAt: '', everyMin: 'abc' }, NOW).everyMin, 30)
})

test('主动开口那条路里不再有 B站自动分享', () => {
  const src = code('../lib/proactive.js')
  assert.doesNotMatch(src, /pickShare/u, '不能再从 B站笔记挑一句推出去')
  assert.doesNotMatch(src, /markShared/u)
  assert.doesNotMatch(src, /digestFresh/u)
  assert.doesNotMatch(src, /material\s*=\s*'bili'/u)
})

test('工具层：刷完才记时间，没到点只劝不硬拦', () => {
  const src = code('../lib/tools.js')
  const start = src.indexOf("name: 'bili_browse'")
  const end = src.indexOf("name: 'stroll'", start)
  assert.ok(start > 0 && end > start)
  const block = src.slice(start, end)
  assert.match(block, /browseVerdict/u, '刷之前查冷却')
  assert.match(block, /markBrowsed/u, '刷成功才记时间')
  assert.match(block, /minLeft/u, '没到点拿剩余分钟劝一句')
  assert.match(block, /ok:\s*false/u, '冷却中返回 false，不进 busy、不抓取')
})

test('面板不再有「B站自动分享」开关，通道总览标注为手动', () => {
  const client = code('../client.js')
  assert.doesNotMatch(client, /cc-ps-bili-share/u, '人设页那个勾选框已删')
  const push = code('../lib/push.js')
  assert.match(push, /B站（不自动推）/u)
})

test('老分享状态不再被读：状态已经并进 chenchen.bili.json', () => {
  const src = code('../lib/bililink.js')
  assert.doesNotMatch(src, /chenchen\.bili\.share\.json/u, '不再另存一份分享状态')
  assert.match(src, /biliConfig/u, '间隔读面板那份配置')
})
