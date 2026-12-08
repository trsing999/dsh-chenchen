import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-memsection-test-'))
process.env.DSH_HOME = HOME
const MEM = join(HOME, 'soulmate', 'memory')
const FACTS = join(MEM, 'facts')
mkdirSync(FACTS, { recursive: true })

const { rememberedText, scoreOf, installMemorySection } = await import('../lib/memorysection.js')
const NOW = Date.parse('2026-12-07T22:00:00+08:00')
const fact = (id, content, ageDays, extra = {}) => ({
  id, topic: '偏好', content, text: content, importance: 3, salience: 0.58, confidence: 0.8,
  t: new Date(NOW - ageDays * 86400000).toISOString(),
  provenance: { source: 'chat', sessionId: 'home-1' }, ...extra,
})
function seed(list) {
  writeFileSync(join(FACTS, 'facts.jsonl'), list.map((f) => JSON.stringify(f)).join('\n') + '\n')
}

test('约定/称呼/边界先放、不过期，措辞不带后台字样', () => {
  seed([
    fact('p', '我最喜欢你安静地待着', 200),
    fact('c', '我们说好以后别在群里叫我全名', 400, { topic: '约定', importance: 5, salience: 0.9 }),
    fact('n', '叫我小满', 300, { topic: '称呼' }),
    fact('b', '别未经我同意翻我的抽屉', 500, { topic: '边界', importance: 5, salience: 0.9 }),
  ])
  const text = rememberedText({}, NOW)
  const lines = text.split('\n')
  assert.match(lines[1], /约定：.*以后别在群里叫我全名/)
  assert.match(lines[2], /在意的事：别未经我同意翻我的抽屉/)
  assert.match(lines[3], /称呼：叫我小满/)
  assert.equal(text.includes('安静地待着'), true)
  for (const word of ['记忆库', '系统', '注入', 'facts.jsonl', 'soulmate']) {
    assert.equal(text.includes(word), false, `不该出现 ${word}`)
  }
})

test('分数按显著度、新鲜度、置信度变；不过期的类别不衰减', () => {
  const fresh = fact('a', '喜欢晴天', 0, { salience: 0.8 })
  const stale = fact('b', '喜欢阴天', 100, { salience: 0.8 })
  assert.ok(scoreOf(fresh, NOW) > scoreOf(stale, NOW))
  const foreverA = fact('c', '约定A', 0, { topic: '约定', salience: 0.8 })
  const foreverB = fact('d', '约定B', 900, { topic: '约定', salience: 0.8 })
  assert.equal(scoreOf(foreverA, NOW), scoreOf(foreverB, NOW))
})

test('低置信、冲突、非真人来源、过期太久都不带', () => {
  seed([
    fact('weak', '我大概喜欢这个', 1, { confidence: 0.4 }),
    fact('conflict', '喜欢这个但后来改口', 1, { conflictWith: 'x' }),
    fact('sys', '后台写进去的', 1, { provenance: { source: 'system' } }),
    fact('old', '很久以前喜欢过这个', 900),
    fact('ok', '我最喜欢你等我说完', 1),
  ])
  const text = rememberedText({}, NOW)
  assert.match(text, /Most|最喜欢你等我说完/)
  for (const word of ['大概喜欢', '改口', '后台写进去', '很久以前']) {
    assert.equal(text.includes(word), false, `${word} 不该带`)
  }
})

test('预算不够先裁尾巴，约定留着；同一天稳定、跨天轮换', () => {
  seed([
    fact('c', '约定：每天都回来', 1, { topic: '约定', importance: 5, salience: 0.95 }),
    ...Array.from({ length: 8 }, (_, i) => fact(`n${i}`, `偏好${i}，这是第一句很长的话，用来占满字符预算`, 1)),
  ])
  const tight = rememberedText({}, NOW, 120)
  assert.match(tight, /约定：每天都回来/)
  const tightLines = tight.split('\n').length
  const wide = rememberedText({}, NOW, 1200)
  assert.ok(wide.split('\n').length > tightLines, '预算放宽后应带进更多尾巴')
  assert.equal(rememberedText({}, NOW, 1200), wide)
  const tomorrow = rememberedText({}, NOW + 86400000, 1200)
  assert.notEqual(tomorrow, wide)
})

test('段落只挂到她的会话，且每次现读', () => {
  seed([fact('p', '我最喜欢你安静地待着', 1, { topic: '偏好' })])
  const sections = []
  const prompt = { section: (spec) => sections.push(spec), getSectionOrder: () => 10 }
  const offs = []
  const ctx = { on(_name, fn) { offs.push(fn); return () => {} }, effect() {} }
  installMemorySection(ctx, {}, (agent) => agent.her === true)
  const mine = { her: true, ctx: { systemPrompt: prompt } }
  const other = { her: false, ctx: { systemPrompt: prompt } }
  for (const fn of offs) fn({ agent: mine }, () => {})
  for (const fn of offs) fn({ agent: other }, () => {})
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'chenchen-remembered')
  assert.match(sections[0].text(), /我最喜欢你安静地待着/)
  seed([fact('c', '我们说好了每天说晚安', 0, { topic: '约定', importance: 5, salience: 0.95 })])
  assert.match(sections[0].text(), /每天说晚安/)
})

test('记忆库为空时没有段落内容', () => {
  unlinkSync(join(FACTS, 'facts.jsonl'))
  assert.equal(rememberedText({}, NOW), '')
})
