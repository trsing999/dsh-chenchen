import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-wake-busy-'))
process.env.DSH_HOME = HOME
mkdirSync(join(HOME, 'worlds', 'default'), { recursive: true })

const { checkDue } = await import('../lib/wake.js')
const { writePersona } = await import('../lib/persona.js')

// 现在这一刻落在安静时段里；旧代码 checkDue 第一行就 return，到点的活儿永远销不了账。
const NOW = new Date('2026-12-08T02:30:00+08:00') // 凌晨 2:30
const conf = { world: 'default', timeZone: 'Asia/Shanghai' }
writePersona({
  body: '',
  proactive: { quietHours: ['22:10-08:00'], enabled: true },
}, HOME)

// 一个到点的活儿（15:27 开的工，15:38 该做完，现在早过了）。
function seedBusy(due) {
  writeFileSync(join(HOME, 'chenchen.busy.json'), JSON.stringify({
    active: {
      id: 'stuck-1', kind: 'write', label: '写本子',
      startedAt: new Date(NOW.getTime() - 90 * 60000).toISOString(),
      dueAt: due, estimateMin: 11, mindFired: 0,
      payload: { tool: 'note', args: { file: '日记/测试.md', text: '测试内容' } },
    },
  }, null, 2) + '\n')
}

test('安静时段里到点的活儿不再被挡——先走销账，不是先 return', async () => {
  seedBusy(new Date(NOW.getTime() - 50 * 60000).toISOString())
  // 没有在线 agent：正确分支应停在"她的会话没在线，手上那件先留着"，
  // 而不是"安静时段"。如果看到后者，说明 busy 又被安静时段挡在前面了。
  const got = await checkDue(null, conf, NOW)
  assert.notEqual(got.why, '安静时段', '到点的活儿不该被安静时段拦在外面')
  assert.equal(got.why, '她的会话没在线，手上那件先留着')
})

test('没到点的活儿在安静时段照旧不走（避免夜里推送）', async () => {
  seedBusy(new Date(NOW.getTime() + 30 * 60000).toISOString())
  const got = await checkDue(null, conf, NOW)
  assert.equal(got.why, '安静时段')
})
