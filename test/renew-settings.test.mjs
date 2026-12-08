// 重开清理：2026-12-08 起功能配置（推送/念头/闹钟/主动开口）一律保留，
// 只把名字/作息归零；登录凭据/令牌/桌宠路径也不能误伤。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-renew-settings-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const { SCOPES, surveyWorld, resetWorld, restoreArchive, deleteArchive, listArchives, stampOf } = await import('../lib/renew.js')
const WORLD = join(HOME, 'worlds', 'test')
const ROOM = join(WORLD, 'room')
mkdirSync(ROOM, { recursive: true })

const SETTINGS_FILES = [
  'chenchen.push.json', 'chenchen.mind.json', 'chenchen.plan.json', 'chenchen.bili.json',
  'chenchen.bili.share.json', 'chenchen.proactive.json', 'chenchen.proactive.log',
  'chenchen.window.json', 'chenchen.window.log', 'chenchen.touches.json',
  'chenchen.touched.txt', 'chenchen.autonomy.json', 'chenchen.body.json', 'body2d.pos.json',
]
const ARCHIVE_AT = Date.parse('2026-12-07T22:00:00Z')
const ARCHIVE_NAME = '_重开-' + stampOf(ARCHIVE_AT)

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

function seed() {
  for (const name of SETTINGS_FILES) writeFileSync(join(HOME, name), JSON.stringify({ v: name }))
  writeFileSync(join(HOME, 'chenchen.json'), JSON.stringify({
    companionName: '顾汐回',
    wakeTime: '23:00',
    petBase: 'http://127.0.0.1:18930',
    petId: 'main',
    takeover: { prompt: true },
  }, null, 2))
  writeFileSync(join(HOME, 'chenchen.say.json'), JSON.stringify({ token: 'keep-token' }))
  writeFileSync(join(HOME, 'chenchen.voice.json'), JSON.stringify({ model: 'keep-voice' }))
}

test('SCOPES 含「名字与作息」，清点看得见', () => {
  seed()
  assert.ok(SCOPES.some((s) => s.id === 'settings'))
  const row = surveyWorld(ROOM).find((s) => s.id === 'settings')
  assert.ok(row, '清点结果里有 settings')
  // 功能文件不再是清理项；settings 清点里只剩 chenchen.json（名字/作息）这一项。
  assert.equal(row.count, 1, `只该算 chenchen.json 一项，数到 ${row.count}`)
})

test('挪进存档：功能文件全留住，只把名字作息归零', () => {
  const out = resetWorld(ROOM, { scope: ['settings'], mode: 'archive', now: ARCHIVE_AT })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))
  assert.ok(existsSync(join(out.archive, 'manifest.json')))

  for (const name of SETTINGS_FILES) {
    assert.equal(existsSync(join(HOME, name)), true, `${name} 是功能配置，重开不能删`)
  }
  const conf = readJson(join(HOME, 'chenchen.json'))
  assert.equal(conf.companionName, '')
  assert.equal(conf.wakeTime, '08:00')
  assert.equal(conf.petBase, 'http://127.0.0.1:18930', '桌宠地址该留住')
  assert.deepEqual(conf.takeover, { prompt: true }, 'takeover 开关该留住')
  const archived = readJson(join(out.archive, 'settings', 'chenchen.json'))
  assert.equal(archived.companionName, '顾汐回', '存档里是擦之前的原件')
  assert.equal(archived.wakeTime, '23:00')

  assert.ok(existsSync(join(HOME, 'chenchen.say.json')), '令牌不能清')
  assert.ok(existsSync(join(HOME, 'chenchen.voice.json')), '语音缓存不能清')
})

test('放回存档：名字作息原样还原', () => {
  const out = restoreArchive(ROOM, ARCHIVE_NAME)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))
  const conf = readJson(join(HOME, 'chenchen.json'))
  assert.equal(conf.companionName, '顾汐回')
  assert.equal(conf.wakeTime, '23:00')
  assert.ok(existsSync(join(HOME, 'chenchen.push.json')), '推送配置该回来了')
})

test('直接删模式：功能文件留住，名字作息原地归零且不留存档', () => {
  seed()
  const purgeAt = ARCHIVE_AT + 3600000
  const out = resetWorld(ROOM, { scope: ['settings'], mode: 'purge', now: purgeAt })
  assert.equal(out.ok, true, JSON.stringify(out))
  for (const name of SETTINGS_FILES) assert.equal(existsSync(join(HOME, name)), true, `${name} 是功能配置，purge 也该留住`)
  assert.equal(existsSync(join(WORLD, '_重开-' + stampOf(purgeAt))), false, 'purge 不该新建存档')
  const conf = readJson(join(HOME, 'chenchen.json'))
  assert.equal(conf.companionName, '')
  assert.equal(conf.wakeTime, '08:00')
  assert.equal(conf.petBase, 'http://127.0.0.1:18930')
})

test('没选设定栏时，一个配置都不动', () => {
  seed()
  const out = resetWorld(ROOM, { scope: ['logs'], mode: 'purge', now: ARCHIVE_AT })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(existsSync(join(HOME, 'chenchen.push.json')))
  assert.equal(readJson(join(HOME, 'chenchen.json')).companionName, '顾汐回')
})

test('记忆不归设定栏：只清设定时记忆和去重指纹都还在', () => {
  seed()
  const memDir = join(HOME, 'soulmate', 'memory')
  mkdirSync(memDir, { recursive: true })
  writeFileSync(join(memDir, 'facts.jsonl'), '{"text":"x"}\n')
  writeFileSync(join(HOME, 'chenchen.memory.json'), JSON.stringify({ seen: ['fp'] }))

  const out = resetWorld(ROOM, { scope: ['settings'], mode: 'purge', now: ARCHIVE_AT + 7200000 })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(existsSync(join(memDir, 'facts.jsonl')), '清设定不该动记忆')
  assert.ok(existsSync(join(HOME, 'chenchen.memory.json')), '清设定不该动去重指纹')
})

test('去重指纹归记忆引擎栏：清记忆时一起挪走', () => {
  seed()
  writeFileSync(join(HOME, 'chenchen.memory.json'), JSON.stringify({ seen: ['fp2'] }))
  const out = resetWorld(ROOM, { scope: ['memory'], mode: 'archive', now: ARCHIVE_AT + 10800000 })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(existsSync(join(HOME, 'chenchen.memory.json')), false, '去重指纹该被挪走')
  assert.ok(existsSync(join(out.archive, 'memory', 'chenchen.memory.json')), '指纹该在存档里')
  assert.ok(existsSync(join(HOME, 'chenchen.push.json')), '清记忆不该动推送配置')
})

test('往日存档能彻底删掉，且只删存档不碰世界', () => {
  seed()
  const out = resetWorld(ROOM, { scope: ['settings'], mode: 'archive', now: ARCHIVE_AT + 14400000 })
  assert.equal(out.ok, true)
  const name = '_重开-' + stampOf(ARCHIVE_AT + 14400000)
  assert.ok(listArchives(ROOM).some((a) => a.name === name), '存档先得在')

  const del = deleteArchive(ROOM, name)
  assert.equal(del.ok, true, JSON.stringify(del))
  assert.equal(existsSync(join(WORLD, name)), false, '存档目录该没了')
  assert.equal(listArchives(ROOM).some((a) => a.name === name), false)
  assert.ok(existsSync(ROOM), '世界目录不受影响')
  assert.ok(existsSync(join(HOME, 'chenchen.json')), '家里其他配置不受影响')
})

test('删存档拒绝越界名字', () => {
  for (const bad of ['../evil', 'chenchen.json', '_重开-../../evil', '_重开-x/y']) {
    const out = deleteArchive(ROOM, bad)
    assert.equal(out.ok, false, `${bad} 该被拒`)
  }
})

console.log('重开设定栏清理测试通过')
