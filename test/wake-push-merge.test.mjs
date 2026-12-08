import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-push-merge-'))
process.env.DSH_HOME = HOME
mkdirSync(join(HOME, 'worlds', 'default', 'room'), { recursive: true })

const { checkDue } = await import('../lib/wake.js')
const { customDue, customLateMin, markCustomFired } = await import('../lib/push.js')

const conf = { world: 'default', timeZone: 'Asia/Shanghai' }
const fmt = (now) => new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ')

function seedPush(items) {
  writeFileSync(join(HOME, 'chenchen.push.json'), JSON.stringify({ items, thoughts: [] }, null, 2) + '\n')
  const life = { version: 1, homeSessionId: 'home-1' }
  writeFileSync(join(HOME, 'worlds', 'default', 'life.json'), JSON.stringify(life, null, 2) + '\n')
}

const sent = []
const agent = {
  session: { id: 'home-1', header: { cwd: join(HOME, 'worlds', 'default', 'room') } },
  status: 'idle',
  followup(m) { sent.push(m) },
  steer(m) { sent.push(m) },
}
const ctx = {
  get: (name) => (name === 'agents' ? { get: () => agent, values: () => [agent] } : undefined),
  sessions: { flush() {} },
}

test('同一跳里有两条到点，就并成一句递，而不是分两轮各说一遍', async () => {
  sent.length = 0
  seedPush([
    { id: 'p1', enabled: true, schedule: '09:00', message: '喝点水' },
    { id: 'p2', enabled: true, schedule: '10:00', message: '站起来走走' },
  ])
  // 现在 12:00：两条都过点了，但都还在 4 小时以内
  const now = new Date('2026-12-08T12:00:00+08:00')
  const got = await checkDue(ctx, conf, now)
  assert.equal(got.delivered, true, JSON.stringify(got))
  assert.equal(sent.length, 1, '应该只递一条')
  const body = sent[0].content[0].text
  assert.equal(body.includes('喝点水'), true)
  assert.equal(body.includes('站起来走走'), true)
  assert.equal(body.split('【我的时间】').length - 1, 1, '只该有一个标记，不是几段公告拼起来')
  const cfg = JSON.parse(readFileSync(join(HOME, 'chenchen.push.json'), 'utf8'))
  assert.equal(cfg.items.every((it) => it.lastDay === '2026-12-08'), true, '两条都要记账，否则下一跳又推一遍')
})

test('过点太久的不补，只记账', async () => {
  sent.length = 0
  seedPush([{ id: 'p3', enabled: true, schedule: '08:00', message: '早上的话' }])
  // 20:00 才开机：早上八点的话不该当成现在说的
  const now = new Date('2026-12-08T20:00:00+08:00')
  const got = await checkDue(ctx, conf, now)
  assert.notEqual(got.delivered, true)
  assert.equal(sent.length, 0)
  const cfg = JSON.parse(readFileSync(join(HOME, 'chenchen.push.json'), 'utf8'))
  assert.equal(cfg.items[0].lastDay, '2026-12-08', '错过也要销账，否则一直挂着')
})

test('customLateMin 只算已经过去的钟点', () => {
  const now = new Date('2026-12-08T12:00:00+08:00')
  assert.equal(customLateMin({ schedule: '09:00,11:30' }, now, 'Asia/Shanghai', fmt), 30)
  assert.equal(customLateMin({ schedule: '13:00' }, now, 'Asia/Shanghai', fmt), 0)
  assert.equal(customDue({ schedule: '13:00' }, now, 'Asia/Shanghai', fmt), false)
  assert.equal(customDue({ schedule: '09:00', lastDay: '2026-12-08' }, now, 'Asia/Shanghai', fmt), false)
})

test('markCustomFired 能一次记多条', () => {
  seedPush([
    { id: 'a', enabled: true, schedule: '09:00', message: 'A' },
    { id: 'b', enabled: true, schedule: '09:30', message: 'B' },
  ])
  const now = new Date('2026-12-08T12:00:00+08:00')
  assert.equal(markCustomFired(conf, ['a', 'b'], now, 'Asia/Shanghai', fmt), true)
  const cfg = JSON.parse(readFileSync(join(HOME, 'chenchen.push.json'), 'utf8'))
  assert.deepEqual(cfg.items.map((it) => it.lastDay), ['2026-12-08', '2026-12-08'])
})
