// 2026-12-11：别的世界（妹妹）重开必须只清自己的东西。
// 江晚汐的全局配置（~/.dsh/chenchen.*.json、soulmate/、dorm/、*.state.json）是共享单例，
// 妹妹的重开绝不能碰——否则她一重开，姐姐的名字/人设/记忆/推送全没了。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-renew-local-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const { surveyWorld, resetWorld } = await import('../lib/renew.js')
const WORLD = join(HOME, 'worlds', 'meimei')
const ROOM = join(WORLD, 'room')
mkdirSync(ROOM, { recursive: true })

// 姐姐的全局文件：重开妹妹时一个都不能动。
const GLOBAL_FILES = {
  'chenchen.persona.json': { body: '姐姐的人设' },
  'chenchen.memory.json': { dedup: '姐姐的记忆指纹' },
  'chenchen.push.json': { maxPerDay: 10 },
  'chenchen.json': { companionName: '江晚汐', bodyFreeWorlds: ['meimei'] },
  'chenchen.busy.json': { active: { kind: 'write', note: '姐姐正在写' }, epoch: 7 },
  'money.state.json': { value: 99 },
}
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'))
function seed() {
  for (const [name, data] of Object.entries(GLOBAL_FILES)) writeFileSync(join(HOME, name), JSON.stringify(data))
  mkdirSync(join(HOME, 'soulmate', 'memory', 'facts'), { recursive: true })
  writeFileSync(join(HOME, 'soulmate', 'memory', 'facts', '姐姐.md'), '姐姐的记忆')
  mkdirSync(join(HOME, 'dorm'), { recursive: true })
  writeFileSync(join(HOME, 'dorm', '今天的背景音.md'), '姐姐听的歌')
  mkdirSync(join(HOME, 'soulmate', 'plugin-sessions', '_重开-旧的'), { recursive: true })
  writeFileSync(join(HOME, 'soulmate', 'plugin-sessions', '_重开-旧的', 'x.md'), '姐姐的旧存档')
  // 妹妹自己的世界文件
  writeFileSync(join(WORLD, 'life.json'), JSON.stringify({ version: 1, homeSessionId: 'mei-1' }))
  mkdirSync(join(ROOM, '抽屉'), { recursive: true })
  writeFileSync(join(ROOM, '抽屉', '妹妹的画.md'), '妹妹这一世画的')
}

test('localOnly 清点：只算妹妹世界里的，全局文件不入账', () => {
  seed()
  const rows = surveyWorld(ROOM, { localOnly: true })
  const byId = (id) => rows.find((r) => r.id === id)
  assert.ok(byId('notes').count > 0, '妹妹房间里的 md 该算进来')
  assert.equal(byId('memory').count, 0, 'soulmate 记忆是姐姐的，不该算')
  assert.equal(byId('logs').count, 0, '全局日志是姐姐的，不该算')
  assert.equal(byId('settings').count, 0, 'chenchen.json 是姐姐的，不该算')
  assert.equal(byId('persona').count, 0, 'chenchen.persona.json 是姐姐的；妹妹的 persona.md 本来就空')
  // 生活痕迹只算世界的 life.json（1 项），不算全局 *.state.json / LIFE_STATE_FILES
  assert.equal(byId('life').count, 1, `life 只该算 life.json，数到 ${byId('life').count}`)
})

test('localOnly 重开：妹妹的本子被清，姐姐的所有全局文件原样不动', () => {
  seed()
  const out = resetWorld(ROOM, {
    scope: ['notes', 'life', 'memory', 'logs', 'settings', 'persona'],
    mode: 'archive',
    localOnly: true,
    now: Date.parse('2026-12-11T15:00:00Z'),
  })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))

  // 妹妹自己的确实清了
  assert.equal(existsSync(join(ROOM, '抽屉', '妹妹的画.md')), false, '妹妹的 md 该进存档')
  assert.ok(existsSync(join(out.archive, 'notes')), '妹妹的东西该在她的存档里')

  // 姐姐的一个都没动
  for (const [name, data] of Object.entries(GLOBAL_FILES)) {
    assert.equal(existsSync(join(HOME, name)), true, `${name} 是姐姐的全局文件，不能删`)
    assert.deepEqual(readJson(join(HOME, name)), data, `${name} 内容不该被改`)
  }
  assert.equal(readFileSync(join(HOME, 'soulmate', 'memory', 'facts', '姐姐.md'), 'utf8'), '姐姐的记忆')
  assert.equal(readFileSync(join(HOME, 'dorm', '今天的背景音.md'), 'utf8'), '姐姐听的歌')
  assert.equal(existsSync(join(HOME, 'soulmate', 'plugin-sessions', '_重开-旧的', 'x.md')), true, '姐姐的旧存档不能被 purge')
})

test('普通重开（不传 localOnly）行为不变：全局文件照旧参与', () => {
  seed()
  const rows = surveyWorld(ROOM)
  assert.ok(rows.find((r) => r.id === 'memory').count > 0, '普通清点该看得到 soulmate 记忆')
  assert.ok(rows.find((r) => r.id === 'settings').count > 0, '普通清点该看得到 chenchen.json')
})
