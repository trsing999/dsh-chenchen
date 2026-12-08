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

const { rememberedText, scoreOf, installMemorySection, saidLine, toThirdPerson } = await import('../lib/memorysection.js')
const NOW = Date.parse('2026-12-07T22:00:00+08:00')
const fact = (id, content, ageDays, extra = {}) => ({
  id, topic: '偏好', content, text: content, importance: 3, salience: 0.58, confidence: 0.8,
  t: new Date(NOW - ageDays * 86400000).toISOString(),
  provenance: { source: 'chat', sessionId: 'home-1' }, ...extra,
})
function seed(list) {
  writeFileSync(join(FACTS, 'facts.jsonl'), list.map((f) => JSON.stringify(f)).join('\n') + '\n')
}

test('记忆是她能说出口的话，不是资料卡：不带「标签：」，且人说对了', () => {
  seed([
    fact('p', '我最喜欢你安静地待着', 200),
    fact('c', '我们说好以后别在群里叫我全名', 400, { topic: '约定', importance: 5, salience: 0.9 }),
    fact('b', '别未经我同意翻我的抽屉', 500, { topic: '边界', importance: 5, salience: 0.9 }),
    fact('n', '叫我小满', 300, { topic: '称呼' }),
  ])
  const text = rememberedText({}, NOW)
  const lines = text.split('\n')
  // 先放约定/边界/称呼，偏好排在尾巴上（HEAD_CAP 的次序就是这样）
  assert.match(lines[1], /^- 我们说好以后别在群里叫他全名。/)
  // 认不出的形状不硬掰：原话照引。
  assert.match(lines[2], /^- 哥哥说过「别未经我同意翻我的抽屉」/)
  assert.match(lines[3], /^- 哥哥让我叫他小满/)
  // facts 全是从他的话里抠的，所以「我」必须换掉——不然她读到的是自己的偏好。
  assert.match(lines[4], /^- 哥哥说过他最喜欢我安静地待着。/)
  // 不许再出现「喜欢：」这种资料卡的写法。
  assert.equal(/^- (?:约定|喜欢|在意的事|称呼|近况|记得)：/mu.test(text), false)
  for (const word of ['记忆库', '系统', '注入', 'facts.jsonl', 'soulmate']) {
    assert.equal(text.includes(word), false, `不该出现 ${word}`)
  }
})

test('第三人称换算：我→他、你→我，「我们」不动', () => {
  assert.equal(toThirdPerson('我喜欢有窗的屋子'), '他喜欢有窗的屋子')
  assert.equal(toThirdPerson('我最喜欢你安静地待着'), '他最喜欢我安静地待着')
  assert.equal(toThirdPerson('我最喜欢你等我说完'), '他最喜欢我等他说完')
  assert.equal(toThirdPerson('我们说好十点睡'), '我们说好十点睡')
  assert.equal(toThirdPerson('我的杯子别动'), '他的杯子别动')
})

test('他交代的事换成人话，句句都有主语，不会叠出「他让我我」', () => {
  const cases = [
    ['你别老熬夜了', '{{partner}}让我别老熬夜了'],
    ['你要早点睡', '{{partner}}让我早点睡'],
    ['你记得吃饭', '{{partner}}让我记得吃饭'],
    ['记得给我带伞', '{{partner}}让我记得给他带伞'],
    ['你答应我早点回', '我答应他早点回'],
    ['说好了十点睡', '{{partner}}说好了十点睡'],
    ['以后别在群里叫我全名', '{{partner}}让我以后别在群里叫他全名'],
  ]
  for (const [input, want] of cases) {
    assert.equal(saidLine({ topic: '约定', content: input }), want, input)
  }
  // 任何一条都不许出现两个人称叠在一起
  for (const [input] of cases) {
    assert.equal(/我我|他他|让我他(?!答应)/u.test(saidLine({ topic: '约定', content: input })), false, input)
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
  assert.match(text, /他最喜欢我等他说完/)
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
  assert.match(tight, /每天都回来/)
  assert.equal(tight.includes('让我约定'), false, '标签得剥掉，别拼成「让我约定：」')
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
  assert.match(sections[0].text(), /他最喜欢我安静地待着/)
  seed([fact('c', '我们说好了每天说晚安', 0, { topic: '约定', importance: 5, salience: 0.95 })])
  assert.match(sections[0].text(), /每天说晚安/)
})

test('记忆库为空时没有段落内容', () => {
  unlinkSync(join(FACTS, 'facts.jsonl'))
  assert.equal(rememberedText({}, NOW), '')
})
