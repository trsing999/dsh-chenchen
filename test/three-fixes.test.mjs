// 2026-12-08 三修：重开真删对话 + IM 递话自愈 + 限速工具自我认知。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const HOME = mkdtempSync(join(tmpdir(), 'cc-three-fixes-'))
const saved = process.env.DSH_HOME
process.env.DSH_HOME = HOME
process.on('exit', () => {
  if (saved === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = saved
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})

const { resetWorld, sessionDirOfRoom } = await import('../lib/renew.js')
const { findHomeAgent, __test__: wakeTest } = await import('../lib/wake.js')
const { busyPromptText, beginBusy } = await import('../lib/busy.js')
const { toolSpecs, loadConfig, MOOD_NAMES, safeWindowTitle } = await import('../lib/tools.js')

const WORLD = join(HOME, 'worlds', 'test')
const ROOM = join(WORLD, 'room')
mkdirSync(ROOM, { recursive: true })
writeFileSync(join(WORLD, 'world.json'), '{"id":"test"}\n')
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

test('重开：对话记录勾没勾都真删，别的工作区不碰，旧家会话身份证作废', () => {
  const conv = join(WORLD, 'conversations')
  mkdirSync(conv, { recursive: true })
  writeFileSync(join(conv, '2026-12-08.jsonl'), '旧对话\n')
  writeFileSync(join(WORLD, 'archive.sqlite'), 'old-recall')
  const zstdDir = sessionDirOfRoom(ROOM)
  const zstdSession = join(zstdDir, 'session-old')
  mkdirSync(zstdSession, { recursive: true })
  writeFileSync(join(zstdSession, 'session.v4.jsonl.zstd'), '压缩旧对话')
  const other = join(HOME, 'sessions', '--other-workspace--', 'session-keep')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'session.v4.jsonl.zstd'), '别的工作区')
  const oldArch = join(WORLD, '_重开-20261201-000000', 'sessions', 'conversations')
  mkdirSync(oldArch, { recursive: true })
  writeFileSync(join(oldArch, '2026-12-01.jsonl'), '更早的对话')
  mkdirSync(join(WORLD, '_重开-20261201-000000', 'notes'), { recursive: true })
  writeFileSync(join(WORLD, '_重开-20261201-000000', 'notes', '日记.md'), '上一次的我\n')
  // 老版本把存档放在 soulmate/plugin-sessions 下，也要一起清。
  const sideArch = join(HOME, 'soulmate', 'plugin-sessions', '_旧数据-20261130')
  mkdirSync(sideArch, { recursive: true })
  writeFileSync(join(sideArch, '心情.md'), '上一次的心情\n')
  writeFileSync(join(WORLD, 'life.json'), JSON.stringify({
    version: 1, homeSessionId: 'session-home', spend: { yuan: 12 }, mood: '好奇',
  }))

  const out = resetWorld(ROOM, { scope: ['settings', 'life'], mode: 'archive' })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(existsSync(join(conv, '2026-12-08.jsonl')), false, '世界对话该删')
  assert.equal(existsSync(join(WORLD, 'archive.sqlite')), false, 'recall 档案该删')
  assert.equal(existsSync(zstdSession), false, '房间工作区的 zstd 会话该删')
  assert.equal(existsSync(join(oldArch, '2026-12-01.jsonl')), false, '旧存档里的对话也该删')
  assert.equal(existsSync(join(WORLD, '_重开-20261201-000000')), false, '整份旧存档目录都该清掉，不只对话')
  assert.equal(existsSync(sideArch), false, 'soulmate 下的旧存档也该清掉')
  assert.equal(existsSync(join(other, 'session.v4.jsonl.zstd')), true, '别的工作区不能动')
  const life = readJson(join(WORLD, 'life.json'))
  assert.equal(life.homeSessionId, undefined, '旧家会话的身份证要作废，重启才建新的')
  assert.equal(life.spend, undefined, '生活流水还是清掉了')
  assert.ok(out.purged.conversations >= 1 && out.purged.sessions >= 1, JSON.stringify(out.purged))
  // archives=0 是因为整份旧存档已在开头被 oldArchives 清掉，没有残留对话可再删。
  assert.equal(out.purged.archives, 0, JSON.stringify(out.purged))
  assert.equal(out.oldArchives.deleted.length, 2, '两处旧存档都清了')
})

test('IM 递话：homeSessionId 指空时，从还活着的会话里认出家', () => {
  const home = { id: 'home-1', session: { header: { cwd: ROOM, title: '家' } } }
  const stranger = { id: 'other-1', session: { header: { cwd: join(HOME, '别处', 'room') } } }
  const agents = new Map([['home-1', home], ['other-1', stranger]])
  const ctx = { get: (key) => (key === 'agents' ? agents : undefined) }
  assert.equal(findHomeAgent(ctx, { world: 'test' }, { homeSessionId: 'session-dead' }), home)
  assert.equal(findHomeAgent(ctx, { world: 'test' }, {}), home, '没有 id 时也能自愈')
  assert.equal(findHomeAgent(ctx, { world: '另一个世界' }, {}), undefined, '不能递到别的世界')
})

test('限速工具：说明和回执都讲清是「我慢慢做」，不是故障', () => {
  const conf = loadConfig({})
  const specs = new Map(toolSpecs(conf).map((t) => [t.name, t]))
  for (const name of ['cook', 'note', 'bili_browse', 'stroll', 'typewrite']) {
    const spec = specs.get(name)
    assert.ok(spec, `${name} 在工具柜里`)
    assert.match(spec.description, /我/, `${name} 说明要有第一人称`)
    // 不再用「不是卡住了」对着机制自证清白——正面讲清是真人速度就行
    assert.match(spec.description, /慢慢|一笔一笔|一会儿|过一会儿/, `${name} 说明要讲清是真人在慢慢做`)
  }
  writeFileSync(join(HOME, 'chenchen.busy.json'), JSON.stringify({ active: null, epoch: 0 }))
  const r = beginBusy('stroll', { tool: 'stroll', args: {} })
  assert.equal(r.ok, true)
  const prompt = busyPromptText(new Date(Date.now() + 1000))
  assert.match(prompt, /【此刻的我】/, '忙提示不能把她叫「她」')
  assert.doesNotMatch(prompt, /【此刻的她】/)
  assert.match(prompt, /哥哥这时候找我/, '指向哥哥，不用模糊的「你」')
})

test('她自己的念头带【我的时间】标记，哥哥的话不带', async () => {
  // ownThought=true：体感/念头类，要让她认出是自己的，不是哥哥在说话
  const ownAgent = { status: 'idle', steer(m) { this.got = m } }
  await wakeTest.deliverToAgent({ sessions: {} }, ownAgent, '（我眼睛有点干，揉了一下。）', true)
  assert.match(ownAgent.got.content[0].text, /^【我的时间】/, '体感念头要带标记，不然会被读成哥哥说的话')

  // ownThought=false：哥哥从 QQ/面板递的话，不能带上标记
  const hisAgent = { status: 'idle', steer(m) { this.got = m } }
  await wakeTest.deliverToAgent({ sessions: {} }, hisAgent, '你到家了吗', false)
  assert.doesNotMatch(hisAgent.got.content[0].text, /【我的时间】/, '哥哥的话不该带标记')

  // 已带标记的（闹钟/自定义推送）不能被重复加
  const alarmAgent = { status: 'idle', steer(m) { this.got = m } }
  await wakeTest.deliverToAgent({ sessions: {} }, alarmAgent, '【我的时间】该做晚饭了', true)
  assert.equal((alarmAgent.got.content[0].text.match(/【我的时间】/g) || []).length, 1, '标记不能重复')
})

test('前台窗口标题里的后台痕迹被挡掉，正常软件名照旧', () => {
  assert.equal(safeWindowTitle('electron | 琛琛 · 第二具（Coopanion rig）'), 'electron', '另一个实例名不能漏给她')
  assert.equal(safeWindowTitle('WorkBuddy | 任务'), '', '工作台痕迹挡掉')
  assert.equal(safeWindowTitle('chrome | bilibili 哔哩哔哩'), 'chrome | bilibili 哔哩哔哩', '正常软件照旧')
  assert.equal(safeWindowTitle('微信'), '微信', '正常软件照旧')
  assert.equal(safeWindowTitle(''), '', '空标题照旧')
})

test('bili_browse 承诺真去翻一趟，不是登记个忙碌就空等', () => {
  const conf = loadConfig({})
  const spec = toolSpecs(conf).find((t) => t.name === 'bili_browse')
  assert.ok(spec, 'bili_browse 在工具柜里')
  // 说明要讲清「真去翻、写进清单」，不再只说「窝那儿刷起来了」
  assert.match(spec.description, /真去翻|刷到.*写进|翻一趟/, '说明要承诺真抓取')
  assert.doesNotMatch(spec.description, /到点我会把刷到的几条/, '不再承诺空等到点再挑')
})

test('工具 schema 能挂上：mood / dress_up / toolbox 不再被宿主拒绝', () => {
  const specs = new Map(toolSpecs(loadConfig({})).map((t) => [t.name, t]))
  for (const name of ['mood', 'dress_up', 'toolbox']) {
    const p = specs.get(name).parameters
    assert.ok(p && typeof p === 'object', `${name} 要有参数表`)
    assert.equal(Object.hasOwn(p, 'type'), false, `${name} 的参数表不能整体写成 type:object`)
    assert.equal(Object.hasOwn(p, 'properties'), false, `${name} 不能用 properties 包一层`)
    for (const [key, schema] of Object.entries(p)) {
      if (schema && schema.type === 'object') {
        assert.equal(typeof schema.additionalProperties, 'boolean', `${name}.${key} 要显式写 additionalProperties`)
      }
    }
  }
})

test('两套心情工具白名单一致：好奇这类档位不会再被 set_mood 拒掉', async () => {
  // 两套工具都装在 ~/.dsh/profiles/desktop/node_modules 下，按当前 DSH_HOME 找过去。
  const worldMood = join(saved || '', 'profiles', 'desktop', 'node_modules', 'dsh-world', 'lib', 'mood.js')
  const realMood = join('C:/Users/YB198/.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-world', 'lib', 'mood.js')
  const target = existsSync(worldMood) ? worldMood : realMood
  const { MOODS, parseMood } = await import(pathToFileURL(target).href)
  assert.deepEqual([...MOODS], MOOD_NAMES, 'mood 与 set_mood 必须认同一份名单')
  const parsed = parseMood('兴奋 7\n好奇 8\n安心 4\n尾巴有点停不下来')
  assert.deepEqual(parsed.outside, [], '好奇应该被认成有效档位')
  assert.equal(parsed.values.get('好奇'), 8)
})
