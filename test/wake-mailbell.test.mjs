// wake 集成：来信门铃接进推送决策链——有信时递一句，递完记账不重复。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-wake-mail-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })
mkdirSync(join(HOME, 'worlds', 'meimei', 'room'), { recursive: true })
mkdirSync(join(HOME, 'worlds', 'default', 'room'), { recursive: true })
writeFileSync(join(HOME, 'chenchen.json'), JSON.stringify({
  companionName: '江晚汐',
  takeover: { wake: true },
}), 'utf8')
writeFileSync(join(HOME, 'worlds', 'registry.json'), JSON.stringify([
  { id: 'meimei', name: '妹妹', relation: '亲近', persona: '', figure: '', preset: 'senpai', active: true, createdAt: '' },
], null, 2), 'utf8')
// 安静时段避开：云指白天
const { writePersona } = await import('../lib/persona.js')
writePersona({ body: '', proactive: { quietHours: [], enabled: true } }, HOME)

const { sendLetter } = await import('../lib/multiverse.js')
const { checkDue } = await import('../lib/wake.js')
const { readAnnounced } = await import('../lib/mailbell.js')

const NOW = new Date('2026-12-11T14:00:00+08:00')
const conf = { world: 'meimei', timeZone: 'Asia/Shanghai', wakeTime: '09:30' }

// 假 agent：记下所有递来的话；homeSessionId 指到它
const steered = []
const agent = {
  status: 'running',
  session: { header: { title: '妹妹的家' } },
  steer(msg) { steered.push(msg.content[0].text) },
}
const ctx = {
  get(key) {
    if (key === 'agents') return { get: () => agent, values: () => [agent] }
    if (key === 'sessions') return { flush: async () => {} }
    return undefined
  },
  sessions: { flush: async () => {} },
}
writeFileSync(join(HOME, 'worlds', 'meimei', 'life.json'), JSON.stringify({ version: 1, homeSessionId: 'home-1' }), 'utf8')

test('白天有新信：wake 把来信作为一次推送递出去', async () => {
  sendLetter('default', 'meimei', '画了张新图给你看')
  const got = await checkDue(ctx, conf, NOW)
  assert.equal(got.delivered, true, JSON.stringify(got))
  assert.equal(got.what, '来信')
  assert.match(got.text, /1 封没拆的信/)
  assert.ok(steered.length >= 1, '话递到了 agent')
})

test('同一封不再重复递', async () => {
  steered.length = 0
  const got = await checkDue(ctx, conf, NOW)
  assert.equal(got.delivered, false, '没有新安排/新信，不再递')
  assert.equal(steered.length, 0)
  assert.ok(readAnnounced(conf).length >= 1, '已记账')
})

test('新信来了会再递一次', async () => {
  steered.length = 0
  sendLetter('default', 'meimei', '又一封')
  const got = await checkDue(ctx, conf, NOW)
  assert.equal(got.delivered, true, JSON.stringify(got))
  assert.equal(got.what, '来信')
})
