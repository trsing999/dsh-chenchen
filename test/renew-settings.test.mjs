// 重开清理：功能配置（推送/念头/闹钟/主动开口）一律保留，只把名字归零；
// 作息（几点睡、几点起）跟着这个人走，重开不动它——2026-12-08 之前会被擦成默认 23:10，
// 主人设的 22:10 每重开一次就丢一次。登录凭据/令牌/桌宠路径也不能误伤。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, statSync, utimesSync } from 'node:fs'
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
  writeFileSync(join(HOME, 'chenchen.persona.json'), JSON.stringify({
    body: '## 名字\n我还没有名字。\n- 作息：早上 9 点半左右起；22:10 以后不发消息（他先找除外）。',
    proactive: { enabled: true, quietHours: ['22:10-09:30'], maxGapHours: 2, maxPerDay: 4, manualGap: true },
  }, null, 2))
  writeFileSync(join(HOME, 'chenchen.json'), JSON.stringify({
    companionName: '顾汐回',
    wakeTime: '09:30',
    petBase: 'http://127.0.0.1:18930',
    petId: 'main',
    takeover: { prompt: true },
  }, null, 2))
  writeFileSync(join(HOME, 'chenchen.say.json'), JSON.stringify({ token: 'keep-token' }))
  writeFileSync(join(HOME, 'chenchen.voice.json'), JSON.stringify({ model: 'keep-voice' }))
}

test('SCOPES 含「名字」这一栏，清点看得见', () => {
  seed()
  assert.ok(SCOPES.some((s) => s.id === 'settings'))
  const row = surveyWorld(ROOM).find((s) => s.id === 'settings')
  assert.ok(row, '清点结果里有 settings')
  // 功能文件不再是清理项；settings 清点里只剩 chenchen.json（名字）这一项。
  assert.equal(row.count, 1, `只该算 chenchen.json 一项，数到 ${row.count}`)
})

test('挪进存档：功能文件全留住，只把名字归零，作息留着', () => {
  const out = resetWorld(ROOM, { scope: ['settings'], mode: 'archive', now: ARCHIVE_AT })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))
  assert.ok(existsSync(join(out.archive, 'manifest.json')))

  for (const name of SETTINGS_FILES) {
    assert.equal(existsSync(join(HOME, name)), true, `${name} 是功能配置，重开不能删`)
  }
  const conf = readJson(join(HOME, 'chenchen.json'))
  assert.equal(conf.companionName, '')
  assert.equal(conf.wakeTime, '09:30', '起床时间属于作息，重开不该擦')
  assert.equal(conf.petBase, 'http://127.0.0.1:18930', '桌宠地址该留住')
  assert.deepEqual(conf.takeover, { prompt: true }, 'takeover 开关该留住')
  const archived = readJson(join(out.archive, 'settings', 'chenchen.json'))
  assert.equal(archived.companionName, '顾汐回', '存档里是擦之前的原件')
  assert.equal(archived.wakeTime, '09:30')

  assert.ok(existsSync(join(HOME, 'chenchen.say.json')), '令牌不能清')
  assert.ok(existsSync(join(HOME, 'chenchen.voice.json')), '语音缓存不能清')
})

test('放回存档：名字作息原样还原', () => {
  const out = restoreArchive(ROOM, ARCHIVE_NAME)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))
  const conf = readJson(join(HOME, 'chenchen.json'))
  assert.equal(conf.companionName, '顾汐回')
  assert.equal(conf.wakeTime, '09:30')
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
  assert.equal(conf.wakeTime, '09:30', 'purge 也不擦作息')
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

test('连人设一起清时，作息跟着这个人走，不跟着这一世', () => {
  seed()
  const at = ARCHIVE_AT + 1800000
  const out = resetWorld(ROOM, { scope: ['settings', 'persona'], mode: 'archive', now: at })
  assert.equal(out.ok, true, JSON.stringify(out))
  const per = readJson(join(HOME, 'chenchen.persona.json'))
  assert.deepEqual(per.proactive.quietHours, ['22:10-09:30'], '重开后作息还是主人设的那个')
  assert.equal(readJson(join(HOME, 'chenchen.json')).wakeTime, '09:30')
  assert.match(String(per.body), /晚上 22:10 睡下/, '人设那行跟着改成新时间')
  assert.ok(existsSync(join(out.archive, 'persona', 'chenchen.persona.json')), '旧人设进存档')
  const man = readJson(join(out.archive, 'manifest.json'))
  assert.deepEqual(man.routine, { sleepAt: '22:10', wakeAt: '09:30' }, 'manifest 里记着恢复了哪两项')
})

test('生活痕迹栏擦掉上一世的心境账本：念头/沉默计时/摸头/收尾', () => {
  seed()
  // 上一世真实漏网的样子：她许过的事、他上次说话、联想冷却、摸头、刚收尾的活儿。
  writeFileSync(join(HOME, 'chenchen.intent.json'), JSON.stringify({ items: [{ text: '可以看看厨房.md，或者等一会儿', at: '2026-12-09T10:46:28.474Z' }] }))
  writeFileSync(join(HOME, 'chenchen.proactive.json'), JSON.stringify({ talkedAt: '2026-12-09T13:56:57', lastAt: '2026-12-09T18:07:16', todayCount: 4, nightCount: 2 }))
  writeFileSync(join(HOME, 'chenchen.association.json'), JSON.stringify({ dayKey: '2026-12-09', count: 2, used: { 'intent:x': '2026-12-09T10:07:16.393Z' } }))
  writeFileSync(join(HOME, 'chenchen.touches.json'), JSON.stringify({ count: 37, items: [{ ts: 1, kind: 'lift' }] }))
  writeFileSync(join(HOME, 'chenchen.busy.json'), JSON.stringify({ active: null, last: { kind: 'write', text: '写好了：日记' }, worldId: '', epoch: 27 }))
  const at = ARCHIVE_AT + 21600000
  const out = resetWorld(ROOM, { scope: ['life'], mode: 'archive', now: at })
  assert.equal(out.ok, true, JSON.stringify(out))

  // 原地留着空账本——各模块按"文件在、内容是初始状态"设计。
  assert.deepEqual(readJson(join(HOME, 'chenchen.intent.json')).items, [], '许过的事清空')
  const pro = readJson(join(HOME, 'chenchen.proactive.json'))
  assert.equal(pro.talkedAt, '', '上次跟他说话的时间清空，不再说"四个多钟头前"')
  assert.equal(pro.lastAt, '', '上次开口清空')
  assert.equal(pro.todayCount, 0)
  assert.deepEqual(readJson(join(HOME, 'chenchen.association.json')).used, {}, '联想冷却清空')
  assert.deepEqual(readJson(join(HOME, 'chenchen.touches.json')).items, [], '摸头记录清空')
  assert.equal(readJson(join(HOME, 'chenchen.busy.json')).last, null, '上一件收尾的事清空')

  // 原件进存档，放回能还原。
  for (const name of ['chenchen.intent.json', 'chenchen.proactive.json', 'chenchen.touches.json']) {
    assert.ok(existsSync(join(out.archive, 'life', 'state-json', name)), `${name} 该在存档里`)
  }
  // 功能配置不碰。
  assert.ok(existsSync(join(HOME, 'chenchen.push.json')), '推送配置照旧保留')
  assert.equal(readJson(join(HOME, 'chenchen.say.json')).token, 'keep-token', '令牌照旧保留')
})

test('愿望跟着生活痕迹一起清：上一世许的愿不再挂在面板上', () => {
  seed()
  const reqDir = join(WORLD, 'panel-requests')
  mkdirSync(reqDir, { recursive: true })
  const wish = {
    id: 'req-2026-12-09T12.44.16.550Z-Z-gm90lk', at: '2026-12-09T12:44:16.550Z',
    by: '她', target: 'wish', name: '', text: '想要一套化妆品', reason: '照了镜子想试试', status: '待审',
  }
  writeFileSync(join(reqDir, wish.id + '.json'), JSON.stringify(wish, null, 2))

  // 清点里看得见这一项。
  const row = surveyWorld(ROOM).find((s) => s.id === 'life')
  assert.ok(row && row.count >= 1, '生活痕迹清点包含愿望目录')

  const at = ARCHIVE_AT + 23100000
  const out = resetWorld(ROOM, { scope: ['life'], mode: 'archive', now: at })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(existsSync(join(reqDir, wish.id + '.json')), false, '重开后愿望不在了')
  assert.ok(existsSync(join(out.archive, 'life', 'panel-requests', wish.id + '.json')), '原件进存档')
  assert.ok(existsSync(reqDir), '留空壳，下一次还能许愿')

  // 放回能还原。
  const back = restoreArchive(ROOM, '_重开-' + stampOf(at))
  assert.equal(back.ok, true, JSON.stringify(back))
  assert.equal(readJson(join(reqDir, wish.id + '.json')).text, '想要一套化妆品', '放回后愿望原样回来')
})

test('purge 模式：愿望真删不存档', () => {
  seed()
  const reqDir = join(WORLD, 'panel-requests')
  mkdirSync(reqDir, { recursive: true })
  writeFileSync(join(reqDir, 'req-x.json'), JSON.stringify({ id: 'req-x', status: '待审' }))
  const out = resetWorld(ROOM, { scope: ['life'], mode: 'purge', now: ARCHIVE_AT + 24300000 })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(existsSync(join(reqDir, 'req-x.json')), false)
  assert.equal(out.archive, '', 'purge 不留存档')
})

test('只清本子时不动心境账本：重开没选生活痕迹就不擦', () => {
  seed()
  writeFileSync(join(HOME, 'chenchen.intent.json'), JSON.stringify({ items: [{ text: '留着', at: '2026-12-09T10:46:28.474Z' }] }))
  const out = resetWorld(ROOM, { scope: ['notes'], mode: 'purge', now: ARCHIVE_AT + 25200000 })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(readJson(join(HOME, 'chenchen.intent.json')).items.length, 1, '没勾生活痕迹就不动念头')
})

test('重开把空目录壳的旧时间刷成今天，不再让她误读成「之前写过日记」', () => {
  seed()
  const OLD = Date.parse('2026-12-03T05:44:00Z')
  // 模拟上一世留下的空壳：文件全没了，目录的 mtime 还停在 12-03。
  for (const dir of ['日记', '书架', '我是谁.history', 'venv', '课', '衣柜']) {
    const p = join(ROOM, dir)
    mkdirSync(p, { recursive: true })
    utimesSync(p, new Date(OLD), new Date(OLD))
  }
  // 下划线开头的壳（存档/内部目录）不该被刷——它有自己的时间语义。
  const keepOld = join(ROOM, '_另一个壳')
  mkdirSync(keepOld, { recursive: true })
  utimesSync(keepOld, new Date(OLD), new Date(OLD))

  const at = ARCHIVE_AT + 28800000
  const out = resetWorld(ROOM, { scope: ['notes'], mode: 'archive', now: at })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.freshenedDirs >= 6, `该刷到一批目录，实际 ${out.freshenedDirs}`)

  for (const dir of ['日记', '书架', '我是谁.history', '课', '衣柜', 'venv']) {
    const got = statSync(join(ROOM, dir)).mtimeMs
    assert.ok(Math.abs(got - at) < 2000, `${dir} 的 mtime 该变成重开当下：${got} vs ${at}`)
  }
  assert.equal(statSync(keepOld).mtimeMs, OLD, '下划线开头的壳时间如实留着，不伪造')
})

test('重开清掉耳朵听来的内容：宿舍公共区的背景音本子跟着本子一起走', () => {
  seed()
  const dorm = join(HOME, 'dorm')
  mkdirSync(dorm, { recursive: true })
  const ambient = join(dorm, '今天的背景音.md')
  writeFileSync(ambient, '# 今天的背景音\n\n（上一世听来的声音）\n', 'utf8')

  const out = resetWorld(ROOM, { scope: ['notes'], mode: 'archive', now: ARCHIVE_AT + 28800000 })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(existsSync(ambient), false, '上一世听到的背景音不该留在这一世')
  const archives = listArchives(ROOM)
  assert.ok(archives.length, '该留下一份存档')
  const manifest = readJson(join(WORLD, archives[0].name || archives[0], 'manifest.json'))
  const moved = (manifest.items || []).find((i) => i.rel && String(i.rel).includes('今天的背景音.md'))
  assert.ok(moved, '原件该进存档，不是直接丢掉')
})

console.log('重开设定栏清理测试通过')
