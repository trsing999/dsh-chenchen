import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-bubble-test-'))

const { bubbleText, stripStageDirections } = await import('../lib/petbubble.js')

test('旁白才删，她真说的话要留下', () => {
  // 动作：短、没有主语 → 当旁白
  assert.equal(stripStageDirections('（笑）'), '')
  assert.equal(stripStageDirections('（低头）'), '')
  assert.equal(stripStageDirections('(smiles)'), '')
  // 台词：带主语 / 像回话 → 保留
  assert.equal(stripStageDirections('（其实我也有点怕）'), '（其实我也有点怕）')
  assert.equal(stripStageDirections('（别走）'), '（别走）')
  assert.equal(stripStageDirections('（手好凉）'), '（手好凉）')
})

test('一句里混着动作和台词，只留台词', () => {
  assert.equal(stripStageDirections('（笑）你来啦'), '你来啦')
  assert.equal(stripStageDirections('你先坐（低头），我去倒水'), '你先坐，我去倒水')
})

test('整句都是旁白就不挂气泡', () => {
  assert.equal(bubbleText('（笑）'), '')
  assert.equal(bubbleText('  （低头）  '), '')
})

test('拿不准的括号宁可在气泡里留着，也不当旁白抹掉', () => {
  // 长度判断已经去掉：「（手好凉）」「（尾巴敲了两下）」都可能真是她的话
  assert.equal(bubbleText('（尾巴敲了两下）'), '（尾巴敲了两下）')
})

test('台词照常压平空白、掐到上限', () => {
  assert.equal(bubbleText('  （笑）  你来啦 '), '你来啦')
  assert.equal(bubbleText('（其实我也有点怕）'), '（其实我也有点怕）')
  const long = bubbleText('我'.repeat(200))
  assert.equal(long.length, 121)
  assert.equal(long.endsWith('…'), true)
})
