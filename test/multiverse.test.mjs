import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-multiverse-test-'))
process.env.DSH_HOME = HOME
writeFileSync(join(HOME, 'chenchen.json'), JSON.stringify({ world: 'default', petId: 'main' }))
writeFileSync(join(HOME, 'chenchen.body.json'), JSON.stringify({ variant: 'svg', figure: 'whale', skin: 'deepseek-maid', picks: { scheme: 'deepseek', outfit: 'maid' } }))

const m = await import('../lib/multiverse.js')
const conf = { world: 'default' }
const read = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }

test('六套预设关系形象都在，没有复活阿简', () => {
  assert.equal(m.PRESETS.length, 6)
  assert.deepEqual(m.PRESETS.map((p) => p.id), ['penpal', 'neighbor', 'senpai', 'rival', 'mirror', 'stranger'])
  for (const p of m.PRESETS) {
    assert.ok(p.name && p.figure && p.relation && p.persona && p.opening)
  }
  const all = JSON.stringify(m.PRESETS) + JSON.stringify(m.multiverseView(conf))
  assert.equal(all.includes('阿简'), false)
})

test('加一个人：名单、房间、人设、身体、开场信都齐', () => {
  const got = m.createWorld({ name: '隔壁的她', preset: 'neighbor' })
  assert.equal(got.ok, true)
  assert.equal(got.id, '隔壁的她'.length ? got.id : 'x')
  assert.ok(got.id)
  const root = join(HOME, 'worlds', got.id)
  for (const dir of ['room/日记', 'room/抽屉', 'room/朋友', 'diary', 'life', 'state']) {
    assert.equal(existsSync(join(root, dir)), true, dir)
  }
  assert.equal(existsSync(join(root, 'persona.md')), true)
  assert.equal(read(join(root, 'world.json')).multiverse.preset, 'neighbor')
  assert.equal(read(join(root, 'body.json')).figure, 'laboon')
  const list = m.loadRegistry(conf)
  assert.equal(list.length, 2)
  assert.equal(list[1].name, '隔壁的她')
  const view = m.multiverseView(conf)
  assert.equal(view.worlds.find((x) => x.id === 'default').unread, 1)
  assert.equal(view.letters.inbox.length, 1)
  assert.match(view.letters.inbox[0].text, /听见你那边有动静/)
})

test('写信会推进关系，读信只拆一次', async () => {
  const [friends, send, readLetters, relation] = m.multiverseToolSpecs(conf)
  const id = m.loadRegistry(conf)[1].id
  const name = m.loadRegistry(conf)[1].name
  assert.equal(friends.name, 'friends')
  const before = m.relationOf('default', id)
  assert.equal(before, '陌生')
  const sent = await send.execute({ to: name, text: '你好，我是这边的她。' })
  assert.equal(sent.ok, true)
  assert.equal(m.relationOf('default', id), '好奇')
  const got = await readLetters.execute({ ids: ['none'] })
  assert.equal(got.ok, false)
  const all = await readLetters.execute({})
  assert.equal(all.ok, true)
  assert.match(all.text, /听见你那边有动静/)
  assert.match(all.text, /拆了 1 封/)
  const again = await readLetters.execute({})
  assert.match(again.text, /信箱空着/)
  const rel = await relation.execute({ other: name, action: 'set', stage: '亲近' })
  assert.match(rel.text, /亲近/)
})

test('公共区能写能读，只有一条共享留言板', () => {
  const a = m.writePublic('default', '今天下雨了。')
  assert.equal(a.ok, true)
  const b = m.writePublic('default', '窗户关着。')
  assert.equal(b.ok, true)
  const view = m.multiverseView(conf)
  assert.equal(view.public.length, 2)
  assert.match(view.public.join('\n'), /窗户关着/)
})

test('切换世界会换激活项和身体配置，提示词写她是谁', () => {
  const id = m.loadRegistry(conf)[1].id
  const got = m.switchWorld(id)
  assert.equal(got.ok, true)
  assert.equal(read(join(HOME, 'chenchen.json')).world, id)
  assert.equal(read(join(HOME, 'chenchen.body.json')).figure, 'laboon')
  assert.equal(m.loadRegistry({ world: id }).find((x) => x.id === id).active, true)
  const prompt = m.multiversePrompt({ world: id })
  assert.match(prompt, /隔壁的她/)
  assert.match(prompt, /圆脑袋/)
  assert.equal(prompt.includes('.dsh'), false)
  assert.equal(prompt.includes('chenchen.body.json'), false)
})

test('没拆的信提到提示词最前面，单独成句、写明去拆', () => {
  // 自己造一封，不依赖别的测试留下的状态
  m.sendLetter('default', 'meimei', '测一封没拆的')
  const prompt = m.multiversePrompt({ world: 'meimei' })
  assert.match(prompt, /信箱.*没拆的信/)
  const boxLine = prompt.split('\n').findIndex((l) => l.includes('没拆的信'))
  const friendLine = prompt.split('\n').findIndex((l) => l.includes('这附近还住着'))
  assert.ok(boxLine >= 0 && friendLine >= 0 && boxLine < friendLine, '信箱那行排在邻居介绍之前')
  // 名单尾巴不再重复说"有 N 封没拆的信"
  const dup = prompt.split('\n').filter((l) => l.includes('没拆的信'))
  assert.equal(dup.length, 1, '只在显眼处说一次')
})

test('移除只从名单拿掉，不删她住过的目录', () => {
  const id = m.loadRegistry({ world: 'default' })[1].id
  const root = join(HOME, 'worlds', id)
  const got = m.removeWorld(id)
  assert.equal(got.ok, true)
  assert.equal(m.loadRegistry(conf).length, 1)
  assert.equal(existsSync(root), true)
  const bad = m.removeWorld('default')
  assert.equal(bad.ok, false)
})

test('五个工具都挂上，描述里不谈后台机制', () => {
  const specs = m.multiverseToolSpecs(conf)
  assert.deepEqual(specs.map((s) => s.name), ['friends', 'send_letter', 'read_letters', 'relation', 'public_note'])
  for (const s of specs) {
    const blob = s.description + ' ' + Object.values(s.parameters || {}).map((p) => p.description || '').join(' ')
    for (const word of ['jsonl', 'registry.json', 'relations.json', '~/.dsh', 'prompt section', '世界', 'world', '另一个她', 'id']) {
      assert.equal(blob.includes(word), false, `${s.name} 露了「${word}」`)
    }
  }
})

test('跨世界看 builtin 那位不会标成「自己」，没记录时退回陌生', () => {
  // 妹妹这种 builtin 之外的世界看 default：账本没写，也不能把
  // default 写死的 relation='自己' 当成预设值回退出去。
  const made = m.createWorld({ name: '远房她', preset: 'penpal' })
  assert.equal(made.ok, true)
  const prompt = m.multiversePrompt({ world: made.id })
  assert.equal(prompt.includes('算「自己」'), false)
  // 账本写过的，按账本走（妹妹↔姐姐=亲近）。
  m.setRelation('default', made.id, '亲近')
  assert.equal(m.relationOf(made.id, 'default'), '亲近')
  const prompt2 = m.multiversePrompt({ world: made.id })
  assert.match(prompt2, /算「亲近」/)
  assert.equal(prompt2.includes('算「自己」'), false)
})

test('「朋友」抽屉里的纸条常驻，写清想认识新朋友走愿望', () => {
  // 自己造一个，不依赖前面测试留下的状态
  const made = m.createWorld({ name: '新朋友', preset: 'penpal' })
  assert.equal(made.ok, true)
  const note = join(HOME, 'worlds', made.id, 'room', '朋友', '想认识谁，写在这儿.md')
  assert.equal(existsSync(note), true)
  const text = readFileSync(note, 'utf8')
  assert.match(text, /愿望/)
  for (const word of ['唯一', '复制', '副本', '世界', 'registry', 'jsonl']) {
    assert.equal(text.includes(word), false, `纸条露了「${word}」`)
  }
})

test('给她看的提示词/工具不暗示她是副本，想认识新朋友走愿望', () => {
  const prompt = m.multiversePrompt(conf)
  for (const word of ['唯一', '复制', '副本', '另一个她', '世界', '切换', '不是唯一']) {
    assert.equal(prompt.includes(word), false, `提示词露了「${word}」`)
  }
  assert.match(prompt, /愿望/)
  const specs = m.multiverseToolSpecs(conf)
  const blob = JSON.stringify(specs)
  for (const word of ['唯一', '复制', '副本', '另一个她']) {
    assert.equal(blob.includes(word), false, `工具露了「${word}」`)
  }
})
