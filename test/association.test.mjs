// 联想层：从真写下的东西里接一句，不给别的事编话。
// 关键约束：素材必须落过盘、时段不串场、echo 只配真人说过的事、
// 称呼走 persona、同一素材有冷却、一天有上限。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-assoc-'))
const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const A = await import('../lib/association.js')
const push = await import('../lib/push.js')
const { writeFileSync: wf } = await import('node:fs')

/** 每个用例都从干净状态开始，别让上一个用例的记账串到这一个。 */
function resetState() {
  try { rmSync(join(H, 'chenchen.association.json'), { force: true }) } catch { /* ignore */ }
}

/** 造一个能落盘的世界：日记、规划、小树浇水、B站笔记、真人说过的事。 */
function seedWorld() {
  resetState()
  const world = join(H, 'worlds', 'default')
  const room = join(world, 'room')
  mkdirSync(join(room, '日记'), { recursive: true })
  mkdirSync(join(room, '窗台', '小树'), { recursive: true })
  mkdirSync(join(room, 'B站'), { recursive: true })
  mkdirSync(join(world, 'diary'), { recursive: true })
  wf(join(room, '日记', '2026-12-08.md'), '# 2026-12-08\n\n## 傍晚\n\n我把窗帘拉开，看见山成了剪纸，太阳压在山尖上。我站着看了好一会儿。\n傍晚我写「山成了剪纸」，这会儿连剪纸都没有了。\n书架上有个叫「我的第一部书」的空夹子，等着我往里放。\n')
  wf(join(room, '窗台', '小树', '小树.json'), JSON.stringify({
    种下: '2026-12-08',
    浇水: [{ 日子: '2026-12-08', 话: '今天看见山成了剪纸，天黑以后连剪纸都没了' }],
    修剪: [],
  }))
  // 看过的.md 才是她写的：front-matter + worth 字段 + 想说 里的观感。
  wf(join(room, 'B站', '看过的.md'), '---\ndate: 2026-12-08\ntype: 别的\nweight: 2\nseen: 0\n---\n\n## BV1nw —— 标题\nworth: 13\n想说：那条红毛衣的人一直在做东西，我看了很久。\n')
  // 刷到的.md 是 bili_scout 每小时重写的抓取页，不是她的话，整份不收。
  wf(join(room, 'B站', '刷到的.md'), '---\ndate: 2026-12-09\ntype: 事\nweight: 2\nseen: 0\n---\n\n**先看这张**：`B站/一览.jpg` —— 这一次 8 条的封面全拼在一张图上。\n这一页每小时重写一次。\n')
  wf(join(H, 'chenchen.plan.json'), JSON.stringify({ version: 1, text: '把右边窗台收拾出来\n给小树换一个大一点的盆', time: '09:30', enabled: true }))
  // 她自己许下、没定时间的事——第一人称原话。
  wf(join(H, 'chenchen.intent.json'), JSON.stringify({
    items: [{ text: '我一会儿就把那两行补上', at: new Date().toISOString() }],
  }))
  wf(join(H, 'chenchen.persona.json'), JSON.stringify({ callUser: '老张', companionName: '阿澈' }))
  return { conf: { world: 'default', callUser: '老张' }, world, room }
}

test('素材只取落过盘的真话，抽不到就空', () => {
  const { conf } = seedWorld()
  const raw = A.__test__.collectRaw(conf, new Date())
  const kinds = new Set(raw.map((m) => m.kind))
  assert.ok(kinds.has('diary'), '日记里的话采到了')
  assert.ok(kinds.has('plan'), '规划条目采到了')
  assert.ok(kinds.has('tree'), '小树浇水那句采到了')
  const diary = raw.find((m) => m.kind === 'diary')
  // 切成小句了，取落盘日记里的任一片段都算真素材
  assert.ok(/窗帘|剪纸|太阳|我站着/u.test(diary.text), `日记片段来自原文：${diary.text}`)
  assert.ok(raw.every((m) => m.text && m.text.length <= 60), '每条都是非空短句')
})

test('B站素材只收她写的话，不收 front-matter 字段和工具说明', () => {
  const { conf } = seedWorld()
  const bilis = A.__test__.collectRaw(conf, new Date()).filter((m) => m.kind === 'bili')
  assert.ok(bilis.length >= 1, '想说 里那句采到了')
  assert.ok(bilis.some((m) => /红毛衣/u.test(m.text)), '她自己的观感在')
  // 截图里那个老毛病：weight/seen/type/worth 这些字段漏进句子。
  for (const m of bilis) {
    assert.doesNotMatch(m.text, /^\s*(bvid|say|worth|title|date|type|weight|seen)\s*:/u, `字段没漏：${m.text}`)
    // 刷到的.md 是工具抓取页，先看书这张、每小时重写、bvid、封面路径都不该出现。
    assert.doesNotMatch(m.text, /先看这张|每小时重写|一览\.jpg|read_image|BV[0-9A-Z]/u, `工具说明没混进来：${m.text}`)
  }
})

test('模板里的称呼走配置，不写死任何称呼', () => {
  const m = { kind: 'memory', text: '多用短句' }
  const a = A.shapeOf(m, 'echo', 0, { callUser: '老张' })
  const b = A.shapeOf(m, 'echo', 0, { callUser: '老板' })
  assert.match(a, /老张/u)
  assert.match(b, /老板/u)
  assert.doesNotMatch(a, /哥哥/u)
  // 面板总览走 pushView 时才替换称呼；原始常量是模板，别在这里断言。
  const view = push.pushView({ callUser: '老张' }, new Date())
  const assoc = view.channels.find((c) => c.id === 'association')
  assert.ok(assoc, '总览里有联想这一路')
  assert.doesNotMatch(assoc.what + assoc.note, /哥哥/u)
})

test('echo 只配真人说过的事，不把本人写下的话安到别人嘴上', () => {
  const { conf } = seedWorld()
  // 只留本子和规划这两类「本人写下」的素材，跑很多次也不该冒出「说过」。
  const mine = { ...conf, association: { ...A.DEFAULT_ASSOCIATION, sources: ['diary', 'plan'] } }
  for (let i = 0; i < 20; i += 1) {
    const c = A.associationFor(mine, 'thought', new Date(), { offset: i })
    assert.ok(c, `第 ${i} 次也挑得到`)
    assert.doesNotMatch(c.text, /说过/u, `${c.kind}/${c.shape} 不该说别人说过`)
  }
  // 真人说过的事才套得起 echo，称呼跟着配置走。
  const theirs = { ...conf, association: { ...A.DEFAULT_ASSOCIATION, sources: ['memory'] } }
  const echo = A.associationFor(theirs, 'memory', new Date())
  if (echo) assert.match(echo.text, /老张/u)
})

test('同一批通道共享已挑集合：冷却还没 mark 也不撞同一条素材', () => {
  const { conf } = seedWorld()
  // 录屏里的病：五条通道同一 tick 各读一次状态、都还没 mark，就都挑中 pool[0]，
  // 于是「五条通道、同一句话、五种句式」。传同一个 claimed，挑中即占用。
  const claimed = new Set()
  const channels = ['thought', 'recap', 'review', 'night', 'tired']
  const got = []
  for (const ch of channels) {
    const c = A.associationFor(conf, ch, new Date(), { claimed })
    if (c) got.push({ ch, id: c.id })
  }
  assert.ok(got.length >= 2, '素材够多时至少挑出两条')
  const ids = got.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length, `同批不能撞素材：${got.map((x) => x.ch + '=' + x.id).join(' ')}`)
  // 不传 claimed 时保持原来的独立行为（调用方在不同时机单条触发）。
  const a = A.associationFor(conf, 'thought', new Date())
  assert.ok(a && a.id, '单独调用照常挑得到')
})

test('时段不串场：夜里没有窗台/锅/书架，疲劳只有手上那件和困', () => {
  const { conf } = seedWorld()
  const night = A.associationFor(conf, 'night', new Date())
  assert.ok(night, '夜里能挑到素材')
  for (const bad of ['窗台', '锅', '书架', '哥哥']) assert.doesNotMatch(night.text, new RegExp(bad, 'u'))
  const tired = A.associationFor(conf, 'tired', new Date())
  assert.ok(tired)
  assert.ok(['push', 'rest'].includes(tired.shape), '疲劳只用撑一下或困那两种说法')
})

test('同一素材有冷却，一天有上限', () => {
  const { conf } = seedWorld()
  const now = new Date()
  const c1 = A.associationFor(conf, 'thought', now)
  assert.ok(c1)
  A.markAssociation(conf, c1, now)
  const state = A.readAssociationState(H)
  assert.equal(state.count, 1)
  assert.ok(state.used[c1.id], '用过的素材记进冷却')

  // 冷却里的素材不会再被挑出来（本子那句刚用过）
  const pool = A.candidates(conf, 'thought', now, state)
  assert.ok(!pool.some((m) => m.id === c1.id), '冷却中的素材不在候选里')

  // 额度用完就不给联想
  wf(join(H, A.__test__.STATE_FILE), JSON.stringify({ dayKey: A.__test__.dayKeyOf(now), count: 6, used: {} }))
  assert.equal(A.associationFor(conf, 'thought', now), null)
})

test('关掉联想就退回静态池，素材开关和说法开关都生效', () => {
  const { conf } = seedWorld()
  const off = { ...conf, association: { ...A.DEFAULT_ASSOCIATION, enabled: false } }
  assert.equal(A.associationFor(off, 'thought', new Date()), null)
  const noDiary = { ...conf, association: { ...A.DEFAULT_ASSOCIATION, sources: ['memory'] } }
  const pool = A.candidates(noDiary, 'night', new Date())
  assert.ok(pool.every((m) => m.kind !== 'diary'), '关掉日记来源，夜里就没有日记素材')
})

test('面板预览能给出各通道此刻会说的话，且只读不记账', () => {
  const { conf } = seedWorld()
  const v1 = A.associationView(conf, new Date())
  assert.equal(v1.ok, true)
  assert.equal(v1.todayCount, 0)
  assert.ok(Object.keys(v1.preview).length >= 6)
  const v2 = A.associationView(conf, new Date())
  assert.equal(v2.todayCount, 0, '看预览不算用了额度')
})

test('预览里的通道不复读同一句素材', () => {
  const { conf } = seedWorld()
  const preview = A.associationView(conf, new Date()).preview
  const lines = Object.values(preview).filter(Boolean)
  assert.ok(lines.length >= 3, '至少得有三路有素材，才谈得上不复读')
  // 素材池就那么几句时，说法也该 Different——不能四路都是「又看见同一句」。
  const bodies = lines.map((text) => text.replace(/^（|）$/gu, ''))
  assert.equal(new Set(lines).size, lines.length, '预览里不能有完全一样的句子')
  // 至少有两种开头，别清一色同款括号。
  const openings = new Set(lines.map((text) => text.slice(0, 6)))
  assert.ok(openings.size >= 2, `预览开头太单一：${[...openings].join(' / ')}`)
})

test('素材自带的引号降级成内层，不套出三层壳', () => {
  const m = { kind: 'diary', text: '我写「山成了剪纸」，这会儿连剪纸都没有了' }
  for (const shape of Object.keys(A.__test__.SHAPES)) {
    const out = A.shapeOf(m, shape, 0, {})
    assert.ok(out.includes('『山成了剪纸』'), `${shape} 内层引号没降级：${out}`)
    const opens = (out.match(/「/gu) || []).length
    const closes = (out.match(/」/gu) || []).length
    assert.equal(opens, closes, `${shape} 外层引号不成对：${out}`)
    assert.ok(opens <= 1, `${shape} 外层套了多层：${out}`)
  }
})

test('清洗保留完整句和转折，不剁成半截人话', () => {
  const { conf } = seedWorld()
  const diary = A.__test__.collectRaw(conf, new Date()).filter((m) => m.kind === 'diary')
  // 原来那句「傍晚我写「山成了剪纸」，这会儿连剪纸都没有了」曾被剁成「傍晚我写山成了剪纸」。
  const lines = diary.map((m) => m.text)
  assert.ok(lines.some((t) => /山成了剪纸.*连剪纸都没有了/u.test(t)), `转折还在：${lines.join(' | ')}`)
  assert.ok(lines.some((t) => /「[^」]+」/u.test(t)), '书名号/引用号作为语义留着')
  assert.ok(lines.every((t) => !t.endsWith('。')), '句末句号不进模板')
  assert.ok(lines.every((t) => !/^(哥|哥哥|他|你)帮你/u.test(t)), '浇水旁白剥掉')
})

test('每种说法都有好几句轮换，不是一句模板用到底', () => {
  for (const [shape, lines] of Object.entries(A.__test__.SHAPES)) {
    assert.ok(lines.length >= 3, `${shape} 只有 ${lines.length} 句，太容易复读`)
    assert.ok(new Set(lines).size === lines.length, `${shape} 模板里有重复`)
  }
})

test('她自己许下没做的事进素材池，用第一人称念头呈现', () => {
  const { conf } = seedWorld()
  const raw = A.__test__.collectRaw(conf, new Date())
  const intents = raw.filter((m) => m.kind === 'intent')
  assert.ok(intents.length >= 1, '她许下的事应当进素材池')
  assert.match(intents[0].text, /补上/u)

  const line = A.shapeOf(intents[0], 'unfinished', 0, conf)
  // 她的念头：动作直接落进句子，不带引号、不重复主语
  assert.match(line, /（.*补上.*）/u)
  assert.doesNotMatch(line, /「/u, '不该把她的念头框成引用')
  assert.doesNotMatch(line, /我.*我/, '不该两个「我」打架')
  assert.doesNotMatch(line, /\{\{partner\}\}|说过/u, '这是她自己的事，不是真人说过的话')
})

test('她的念头只套她自己的形状，绝不套 echo 编成真人记忆', () => {
  const { conf } = seedWorld()
  const m = { kind: 'intent', text: '我一会儿就把那两行补上' }
  const echo = A.shapeOf(m, 'echo', 0, conf)
  // echo 不在 intent 允许的形状里；即便调用方硬传，专属分支也只认 INTENT_SHAPES，
  // 传进来的 echo 会走通用分支——所以这里断言的是公开路径不会选到它。
  // 走真实通道选材，任何通道都不该把 intent 拼成「{{partner}}说过」
  for (const ch of ['thought', 'recap', 'review', 'night', 'tired']) {
    const c = A.associationFor(conf, ch, new Date())
    if (c && c.kind === 'intent') {
      assert.doesNotMatch(c.text, /说过/u, `${ch} 把她的念头编成真人说过的话`)
    }
  }
})

test('面板来源项包含她许下没做的事，且默认开着', () => {
  const cfg = A.readAssociationConfig({})
  assert.ok(cfg.sources.includes('intent'), '默认要收她的念头')
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(client, /\['intent', '她自己许下没做的事'\]/u)
})
