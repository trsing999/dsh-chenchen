import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-memory-test-'))
process.env.DSH_HOME = HOME

const {
  plainText, isNoise, extractFacts, writeMemory, installMemoryCapture, memoryRoot, memoryStatePath,
  isSelfThought,
} = await import('../lib/memory.js')

const ROOT = memoryRoot()
const STATE = memoryStatePath()
const NOW = Date.parse('2026-12-07T21:30:00+08:00')

function reset() {
  rmSync(ROOT, { recursive: true, force: true })
  rmSync(STATE, { force: true })
}

test('原话只取 text block，不碰工具回显', () => {
  assert.equal(plainText([{ type: 'text', text: '  我喜欢这个  ' }, { type: 'tool-call', name: 'x' }]), '我喜欢这个')
  assert.equal(plainText('  plain  '), 'plain')
  assert.equal(plainText(null), '')
})

test('后台机制和脚本名不会落进记忆', () => {
  assert.equal(isNoise('这个插件的 nextDueAt 定时器是 2.5 秒'), true)
  assert.equal(isNoise('dsh-chenchen 的后台脚本没在跑'), true)
  assert.equal(isNoise('我喜欢你陪我熬夜'), false)
})

test('只挑说出口的偏好/约定/称呼，不无中生有', () => {
  const facts = extractFacts([
    '我最喜欢你这么安静地待着',
    '我们说好以后不要在群里叫我全名',
    '叫我小满就好',
    '今天天气不错',
    '这个脚本叫 bili_scout.py',
  ], NOW)
  const topics = facts.map((f) => f.topic)
  assert.deepEqual(topics, ['偏好', '约定', '称呼'])
  assert.equal(facts[0].content.includes('最喜欢'), true)
  assert.equal(facts[1].kind, 'promise')
  assert.equal(facts[2].content.includes('小满'), true)
  assert.equal(facts.every((f) => f.provenance.source === 'chat'), true)
})

test('写一条经历 + 事实，原话可核对、重复不重写', () => {
  reset()
  const lines = ['我最喜欢你这么安静地待着', '叫我小满就好']
  const first = writeMemory({ sessionId: 'abc-123', lines, now: NOW })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.facts.length, 2)
  assert.equal(existsSync(join(ROOT, 'episodes', '2026-12-07-abc-123.md')), true)
  const ep = readFileSync(join(ROOT, 'episodes', '2026-12-07-abc-123.md'), 'utf8')
  assert.equal(ep.includes('我最喜欢你这么安静地待着'), true)
  assert.equal(ep.includes('sessionId: abc-123'), true)
  const jsonl = readFileSync(join(ROOT, 'facts', 'facts.jsonl'), 'utf8')
  assert.equal(jsonl.trim().split('\n').length, 2)
  const fact = JSON.parse(jsonl.split('\n')[0])
  assert.equal(fact.provenance.sessionId, 'abc-123')
  assert.equal(fact.t, new Date(NOW).toISOString())

  const again = writeMemory({ sessionId: 'abc-123', lines, now: NOW + 5000 })
  assert.equal(again.skipped, true)
  assert.equal(readFileSync(join(ROOT, 'facts', 'facts.jsonl'), 'utf8'), jsonl)
})

test('第二次会话追加新事实，不会覆盖上一次', () => {
  const second = writeMemory({ sessionId: 'def-456', lines: ['我们说好以后别翻我的抽屉'], now: NOW + 60000 })
  assert.equal(second.ok, true)
  const jsonl = readFileSync(join(ROOT, 'facts', 'facts.jsonl'), 'utf8')
  assert.equal(jsonl.trim().split('\n').length, 3)
  const state = JSON.parse(readFileSync(STATE, 'utf8'))
  assert.equal(state.writes, 2)
})

test('只听她的世界的真人消息，助手会话与系统注入都不记', async () => {
  reset()
  let listener
  const offs = []
  const ctx = {
    on(name, fn) { if (name === 'session/event') listener = fn; return () => {} },
    effect(_fn, _label) {},
  }
  installMemoryCapture(ctx)
  assert.equal(typeof listener, 'function')

  const herRoom = join(HOME, 'worlds', 'default', 'room')
  mkdirSync(herRoom, { recursive: true })
  writeFileSync(join(HOME, 'worlds', 'default', 'world.json'), '{}')
  const herSession = { id: 'home-1', header: { cwd: herRoom } }
  const otherSession = { id: 'desk-2', header: { cwd: join(HOME, 'other') } }
  // 宿主的真实形状：正文在 data.content，来源在 data.source.kind
  const msg = (text, kind = 'user', ownThought = false) => ({
    type: 'user/message',
    data: { source: { kind, ...(ownThought ? { ownThought: true } : {}) }, content: [{ type: 'text', text }] },
  })
  const mood = msg('【我的心情值】开心 6 · 兴奋 7', 'dsh-world-mood')
  const timeCtx = msg('Time sampled while preparing turn 1', 'time-context')

  listener(otherSession, msg('我最喜欢别的世界'))
  listener(herSession, mood)
  listener(herSession, timeCtx)
  listener(herSession, msg('我最喜欢你等我说完'))
  // 她自己冒出来的念头：source 上有记号 / 正文带【我的时间】头——都不是谁在说话
  listener(herSession, msg('（我眼睛有点干，揉了一下。）', 'chenchen-wake', true))
  listener(herSession, msg('【我的时间】我正把这一页抄到本子上，手还没停呢。', 'chenchen-wake'))
  // 面板/QQ 转达的真话：同样走 chenchen-wake，但不带记号
  listener(herSession, msg('你今天早点睡', 'chenchen-wake'))
  await new Promise((resolve) => setTimeout(resolve, 2700))
  const files = readdirSync(join(ROOT, 'episodes')).filter((f) => f.includes('home-1'))
  assert.equal(files.length > 0, true)
  const ep = join(ROOT, 'episodes', files[0])
  const text = readFileSync(ep, 'utf8')
  assert.equal(text.includes('我最喜欢你等我说完'), true)
  // 面板/QQ 转达的那句算她听到的原话；她自己的念头、体感一概不算
  assert.equal(text.includes('你今天早点睡'), true)
  assert.equal(text.includes('我眼睛有点干'), false)
  assert.equal(text.includes('抄到本子上'), false)
  assert.equal(text.includes('别的世界'), false)
  assert.equal(text.includes('心情值'), false)
  assert.equal(text.includes('Time sampled'), false)
  for (const off of offs) off()
  reset()
})

test('同一天再来一批只往后补，不把上午的话冲掉', () => {
  reset()
  writeMemory({ sessionId: 'same-day', lines: ['早上说的：我喜欢有窗的屋子'], now: NOW })
  writeMemory({ sessionId: 'same-day', lines: ['晚上说的：我们说好十点睡'], now: NOW + 90 * 60 * 1000 })
  const ep = readFileSync(join(ROOT, 'episodes', '2026-12-07-same-day.md'), 'utf8')
  assert.equal(ep.includes('有窗的屋子'), true)
  assert.equal(ep.includes('十点睡'), true)
  // 每一批都带自己的时间标题，否则上午下午连成一片
  const stamps = ep.match(/^### \d{2}:\d{2}$/gmu) || []
  assert.equal(stamps.length, 2)
  // 头部 updatedAt 跟着最后一次写，不再停在这一天的第一句
  assert.equal(ep.includes(`updatedAt: ${new Date(NOW + 90 * 60 * 1000).toISOString()}`), true)
  reset()
})

test('同一分钟里连着写，不重复堆时间标题', () => {
  reset()
  writeMemory({ sessionId: 'minute', lines: ['第一句'], now: NOW })
  writeMemory({ sessionId: 'minute', lines: ['第二句'], now: NOW + 20_000 })
  const ep = readFileSync(join(ROOT, 'episodes', '2026-12-07-minute.md'), 'utf8')
  assert.equal((ep.match(/^### \d{2}:\d{2}$/gmu) || []).length, 1)
  assert.equal(ep.includes('第一句'), true)
  assert.equal(ep.includes('第二句'), true)
  reset()
})

test('认出她自己的念头：source 记号与【我的时间】头', () => {
  assert.equal(isSelfThought('【我的时间】我正把这一页抄到本子上'), true)
  assert.equal(isSelfThought('  【我的时间】\n手还没停呢'), true)
  assert.equal(isSelfThought('你今天早点睡'), false)
  assert.equal(isSelfThought(''), false)
})

test('他交代的事也记下来，纯状态和错例不记', () => {
  const one = (t) => extractFacts([t]).map((f) => f.text)
  assert.deepEqual(one('你别老熬夜了'), ['约定：你别老熬夜了'])
  assert.deepEqual(one('记得吃饭'), ['约定：记得吃饭'])
  assert.deepEqual(one('你要早点睡'), ['约定：你要早点睡'])
  assert.deepEqual(one('早点睡'), ['约定：早点睡'])
  // 下面这些要么不是交代，要么只有个祈使头说不清干吗
  for (const t of ['别人都这样', '你要求太高了', '你别', '记得', '今天累死我了', '我不太想聊这个']) {
    assert.deepEqual(one(t), [], `不该记：${t}`)
  }
})

test('一批超过八行不再被悄悄砍掉', () => {
  reset()
  const lines = Array.from({ length: 12 }, (_, i) => `第${i + 1}句：这句得留住`)
  const r = writeMemory({ sessionId: 'long-batch', lines, now: NOW })
  assert.equal(r.ok, true)
  const ep = readFileSync(join(ROOT, 'episodes', '2026-12-07-long-batch.md'), 'utf8')
  assert.equal(ep.includes('第12句'), true, '第 9 行往后被 slice 掉了')
  reset()
})
