/**
 * 纯逻辑单测：配置、房间路径、读房间、叫停的防手滑。
 * 不 spawn python，沙箱里也能跑。跑法：node test/tools.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TMP = join(HERE, '.tmp')
process.env.DSH_HOME = TMP

const { loadConfig, roomRoot, toolSpecs } = await import('../lib/tools.js')

test('loadConfig 默认值稳，坏值退回默认', () => {
  const conf = loadConfig({})
  assert.equal(conf.world, 'default')
  assert.equal(conf.enableStop, true)
  assert.ok(conf.timeoutMs >= 5000)
  assert.ok(conf.toolsDir.endsWith('tools'))

  const broken = loadConfig({ timeoutMs: -1, world: '', python: '   ' })
  assert.equal(broken.timeoutMs, 60000)
  assert.equal(broken.world, 'default')
  assert.ok(broken.python.length > 0)
})

test('roomRoot 跟着 world 走，非法字符被剔掉', () => {
  const conf = loadConfig({ world: 'default' })
  assert.equal(roomRoot(conf), join(TMP, 'worlds', 'default', 'room'))
  const weird = loadConfig({ world: 'a/b:c*' })
  assert.equal(roomRoot(weird), join(TMP, 'worlds', 'abc', 'room'))
})

test('room_read 列清单、读文件、拒绝越界', async () => {
  const conf = loadConfig({ world: 'testworld' })
  const room = roomRoot(conf)
  mkdirSync(room, { recursive: true })
  writeFileSync(join(room, '我是谁.md'), '# 我是谁\n\n我是琛琛。\n', 'utf8')

  const spec = toolSpecs(conf).find((tool) => tool.name === 'room_read')
  assert.ok(spec)

  const listed = await spec.execute({})
  assert.equal(listed.ok, true)
  assert.match(listed.text, /我是谁\.md/u)

  const read = await spec.execute({ file: '我是谁.md' })
  assert.equal(read.ok, true)
  assert.match(read.text, /我是琛琛/u)

  const escape = await spec.execute({ file: '../../../../etc/passwd' })
  assert.equal(escape.ok, false)

  const missing = await spec.execute({ file: '没有这篇.md' })
  assert.equal(missing.ok, false)
})

test('room_read 翻到某个格子，附上贴在这一格的那张纸条', async () => {
  const conf = loadConfig({ world: 'paperroom' })
  const room = roomRoot(conf)
  mkdirSync(join(room, '厨房'), { recursive: true })
  writeFileSync(join(room, '厨房', '今天.md'), '# 记一笔\n', 'utf8')
  mkdirSync(join(room, '心情'), { recursive: true })

  const spec = toolSpecs(conf).find((tool) => tool.name === 'room_read')
  const kitchen = await spec.execute({ file: '厨房' })
  assert.equal(kitchen.ok, true)
  assert.match(kitchen.text, /贴在这一格的一张纸条/u)
  assert.match(kitchen.text, /灶是凉的/u, '翻到厨房读到厨房那张，不是别格的')
  assert.doesNotMatch(kitchen.text, /书架/u, '不该串到别的格子')

  // 别名：目录叫「心情」，纸条键是「心情/mood」
  const mood = await spec.execute({ file: '心情' })
  assert.match(mood.text, /贴在这一格的一张纸条/u)
  assert.match(mood.text, /今天是什么心情/u)

  // 没贴纸条的格子不硬塞
  mkdirSync(join(room, '空格子'), { recursive: true })
  const empty = await spec.execute({ file: '空格子' })
  assert.doesNotMatch(empty.text, /贴在这一格的一张纸条/u)
})

test('mood 工具记心情：好奇/喜欢/伤心都能写，面板认得的格式', async () => {
  const conf = loadConfig({ world: 'moodtest' })
  const spec = toolSpecs(conf).find((tool) => tool.name === 'mood')
  assert.ok(spec, 'mood 工具该在')

  const set = await spec.execute({ values: { 好奇: 8, 喜欢: 6, 伤心: 2 }, note: '今天看见只没见过的小虫' })
  assert.equal(set.ok, true, JSON.stringify(set))

  const file = join(roomRoot(conf), 'mood.md')
  const text = readFileSync(file, 'utf8')
  assert.match(text, /好奇 8/)
  assert.match(text, /喜欢 6/)
  assert.match(text, /伤心 2/)
  assert.match(text, /没见过的小虫/)

  const look = await spec.execute({ action: 'look' })
  assert.equal(look.ok, true)
  assert.match(look.text, /好奇 8/)
  assert.match(look.text, /伤心 2/)
  assert.match(look.text, /好奇/, '可用档位里要列出好奇')

  // 只改一档，其他档留着
  await spec.execute({ values: { 开心: 7 } })
  assert.match(readFileSync(file, 'utf8'), /好奇 8/)
  assert.match(readFileSync(file, 'utf8'), /开心 7/)

  // 不认的档位直接拒，不写坏文件
  const bad = await spec.execute({ values: { 不存在的心情: 5 } })
  assert.equal(bad.ok, false)
  assert.match(readFileSync(file, 'utf8'), /好奇 8/)
})

test('stop_me 不传 confirm 绝不动手', async () => {
  const conf = loadConfig({ world: 'testworld' })
  const spec = toolSpecs(conf).find((tool) => tool.name === 'stop_me')
  const result = await spec.execute({})
  assert.equal(result.ok, false)
  assert.match(result.text, /confirm/u)
})

test('stop_me 配置关掉时不执行', async () => {
  const conf = loadConfig({ world: 'testworld', enableStop: false })
  const spec = toolSpecs(conf).find((tool) => tool.name === 'stop_me')
  const result = await spec.execute({ confirm: true })
  assert.equal(result.ok, false)
  assert.match(result.text, /关掉了/u)
})

test('唱歌与调嗓子的说明先讲能做什么，不把代价摆开头', () => {
  // 2026-12-09：唱歌工具一直没人用，根子在说明——通篇是「不好听 / 要等一分半 / 弹窗别慌」，
  // 读下来像在劝退。说明就是提示词，得先说「能唱出什么、想唱什么都能唱」，
  // 操作限制退到参数那一层去。这里锁住首句，防止哪天又把代价堆回开头。
  const conf = loadConfig({ world: 'testworld' })
  const specs = toolSpecs(conf)
  const sing = specs.find((tool) => tool.name === 'sing')
  const voice = specs.find((tool) => tool.name === 'voice')

  // 首句必须是「能做什么」，不是限制
  assert.match(sing.description.split(/[。；]/u)[0], /唱/u)
  assert.doesNotMatch(sing.description.split(/[。；]/u)[0], /不好听|要等|别慌|得给谱/u)
  assert.match(voice.description.split(/[。；]/u)[0], /调你自己的嗓子/u)

  // 代价可以留，但不能在开头：整段里也不该再有「别慌」这种劝退口吻
  assert.doesNotMatch(sing.description, /别慌|弹窗/u)
  assert.doesNotMatch(sing.description, /不好听/u)

  // 称呼走配置，不写死「主人」这类开发文档里的说法
  assert.doesNotMatch(sing.description, /主人|绮萱/u)
  assert.doesNotMatch(voice.description, /主人/u)
  assert.match(sing.description, /听/u)
})

test('唱歌与调嗓子的说明跟着人设称呼走', () => {
  // 写一份临时人设，把称呼换成别的词；toolSpecs 的 description 应当跟着变，
  // 证明没有写死在字符串里。测完恢复原文件。
  const personaFile = join(TMP, 'chenchen.persona.json')
  const backup = existsSync(personaFile) ? readFileSync(personaFile, 'utf8') : null
  try {
    writeFileSync(personaFile, JSON.stringify({ callUser: '老大' }), 'utf8')
    const conf = loadConfig({ world: 'testworld' })
    const specs = toolSpecs(conf)
    const sing = specs.find((tool) => tool.name === 'sing')
    const voice = specs.find((tool) => tool.name === 'voice')
    assert.match(sing.description, /放给老大听/u)
    assert.match(voice.description, /放给老大听/u)
  } finally {
    if (backup) writeFileSync(personaFile, backup, 'utf8')
  }
})
