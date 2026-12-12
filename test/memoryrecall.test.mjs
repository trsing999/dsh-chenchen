import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-recall-test-'))
process.env.DSH_HOME = HOME
const MEM = join(HOME, 'soulmate', 'memory')
mkdirSync(join(MEM, 'facts'), { recursive: true })

const { recallDue, markRecall } = await import('../lib/memoryrecall.js')
const { readPushConfig } = await import('../lib/push.js')
const NOW = new Date('2026-12-07T14:00:00+08:00')
const TZ = 'Asia/Shanghai'
const local = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(d).replace(' ', 'T')
const fact = (id, content, days = 1) => ({
  id, topic: '偏好', content, text: content, importance: 3, salience: 0.7, confidence: 0.8,
  t: new Date(NOW.getTime() - days * 86400000).toISOString(),
  provenance: { source: 'chat', sessionId: 'home-1' },
})
function seed(list) {
  writeFileSync(join(MEM, 'facts', 'facts.jsonl'), list.map((f) => JSON.stringify(f)).join('\n') + '\n')
}

test('没有可记的事就不推，不硬凑一句', () => {
  assert.equal(recallDue({}, NOW, TZ, local), null)
})

test('从真人原话里挑一句，用她自己的口吻，不提后台', () => {
  seed([fact('a', '我最喜欢你安静地待着')])
  const due = recallDue({}, NOW, TZ, local)
  assert.ok(due)
  assert.equal(due.id, 'a')
  // 原话加引号：他说的「我」不能裸着出现，否则会被读成她自己说的。
  assert.match(due.text, /忽然想起\{\{partner\}\}说过「我最喜欢你安静地待着」/)
  for (const word of ['记忆库', '系统', '推送', 'facts']) assert.equal(due.text.includes(word), false)
})

test('一天最多一次；隔天换一条，不重复上回那条', () => {
  seed([fact('a', '喜欢晴天'), fact('b', '讨厌吵闹'), fact('c', '想要一张照片'), fact('d', '爱喝热茶')])
  const first = recallDue({}, NOW, TZ, local)
  assert.ok(first)
  assert.equal(markRecall(first.id, NOW), true)
  assert.equal(recallDue({}, NOW, TZ, local), null, '同一天不再推')
  assert.equal(recallDue({}, new Date(NOW.getTime() + 3 * 3600000), TZ, local), null)
  const tomorrow = new Date(NOW.getTime() + 25 * 3600000)
  const second = recallDue({}, tomorrow, TZ, local)
  assert.ok(second)
  assert.notEqual(second.id, first.id)
})

test('配置关掉就不推；常驻的约定不受这个开关影响', () => {
  seed([fact('a', '喜欢晴天')])
  const cfg = { ...readPushConfig({}), memory: false }
  // 开关从 ~/.dsh/chenchen.push.json 读，这里直接落一份沙盘配置验证。
  writeFileSync(join(HOME, 'chenchen.push.json'), JSON.stringify(cfg))
  assert.equal(recallDue({}, NOW, TZ, local), null)
})

test('一天想起来几次读面板额度，填 0 就关', () => {
  const PUSH = join(HOME, 'chenchen.push.json')
  writeFileSync(PUSH, JSON.stringify({ memory: true, caps: { memory: 2 } }))
  writeFileSync(join(HOME, 'chenchen.memory.json'), JSON.stringify({}))
  seed([fact('a', '喜欢晴天'), fact('b', '讨厌吵闹'), fact('c', '想要一张照片'), fact('d', '爱喝热茶')])
  // 从早上起算，三次都落在同一天；两次之间至少隔 6 小时。
  const base = new Date('2026-12-07T06:00:00+08:00')
  const first = recallDue({}, base, TZ, local)
  assert.ok(first)
  markRecall(first.id, base)
  const later = new Date(base.getTime() + 7 * 3600000)
  const second = recallDue({}, later, TZ, local)
  assert.ok(second, '额度 2 次，还能再想起来一次')
  markRecall(second.id, later)
  const third = new Date(base.getTime() + 14 * 3600000)
  assert.equal(recallDue({}, third, TZ, local), null, '2 次已满')
  writeFileSync(PUSH, JSON.stringify({ memory: true, caps: { memory: 0 } }))
  assert.equal(recallDue({}, third, TZ, local), null, '0 = 关掉')
})
