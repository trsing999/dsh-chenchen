/**
 * 「翻面板 + 申请修改」两个新工具的离线单测：沙盘 HOME，不碰真机。
 * 重点：她的写工具够不到 panel-requests/（申请放世界根就是为了这个）、
 * request_edit 的校验、panel 的页清单里没有重开、工具名里也不出现 world。
 * 跑法：node test/requests.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SANDBOX = mkdtempSync(join(tmpdir(), 'cc-requests-'))
process.env.DSH_HOME = SANDBOX
process.env.CHENCHEN_PYTHON = process.execPath // 哪个脚本都别真跑起来

const W = join(SANDBOX, 'worlds', 'default')
const ROOM = join(W, 'room')
const REQ = join(W, 'panel-requests')
mkdirSync(ROOM, { recursive: true })
writeFileSync(join(ROOM, '约定.md'), '---\ndate: 2026-12-04\ntype: 约定\nweight: 5\nseen: 1\n---\n\n# 约定\n\n每天说晚安。\n')
writeFileSync(join(ROOM, 'mood.md'), '今天有点粘人。\n')
// 人设两份也摆进沙盘——正是用来证明她翻不到的
writeFileSync(join(W, 'persona.md'), '# 底稿\n\n我叫琛琛，这是个秘密底稿标记 MARKER-BASE。\n')
writeFileSync(join(SANDBOX, 'chenchen.persona.json'), JSON.stringify({ body: '面板短文本 MARKER-PANEL' }))

const { toolSpecs, loadConfig, __test__ } = await import('../lib/tools.js')
const safeRoomTarget = __test__.safeRoomTarget

const conf = loadConfig({})
const specs = toolSpecs(conf)
const byName = new Map(specs.map((s) => [s.name, s]))
const panel = byName.get('panel')
const requestEdit = byName.get('request_edit')

test('两个新工具都注册了，且没有叫 world 的工具', () => {
  assert.ok(panel, 'panel 工具在')
  assert.ok(requestEdit, 'request_edit 工具在')
  assert.ok(!byName.has('world'), '没有叫 world 的工具')
  // 工具描述与参数文案里也不许出现「重开」——她不该从工具描述里知道这页
  const leak = JSON.stringify({ d: panel.description, p: panel.parameters })
    + JSON.stringify({ d: requestEdit.description, p: requestEdit.parameters })
  assert.ok(!leak.includes('重开') && !leak.includes('清空'), '描述里没提重开/清空', leak)
  // 人设两页也不给她看：panel 的页清单里没有 identity，描述里不引导她翻人设
  // （request_edit 的描述提人设是合法的——那是申请目标，不是翻看入口）
  const panelLeak = JSON.stringify({ d: panel.description, p: panel.parameters })
  assert.ok(!panelLeak.includes('人设'), 'panel 工具描述里不提人设', panelLeak.slice(0, 200))
  assert.ok(!panelLeak.includes('identity'), 'panel 工具里没有 identity 这个字')
})

test('她够不到 panel-requests：safeRoomTarget 拦住越界', () => {
  assert.equal(safeRoomTarget(conf, '../panel-requests/req-x.json'), undefined)
  assert.equal(safeRoomTarget(conf, join(W, 'panel-requests', 'req-x.json')), undefined)
})

test('request_edit：只收愿望，改文件改设定这类拒收，校验不过不落盘', async () => {
  const bad1 = await requestEdit.execute({ target: 'note', name: '约定.md', text: 'x' })
  assert.equal(bad1.ok, false, 'target 参数本身已经不收了')
  const bad2 = await requestEdit.execute({ text: '  ' })
  assert.equal(bad2.ok, false, '空愿望拒绝')
  const bad3 = await requestEdit.execute({ text: 'x'.repeat(2001) })
  assert.equal(bad3.ok, false, '超长拒绝')
  assert.equal(existsSync(REQ), false, '失败的申请一个文件都没写')
  // 描述里不许引导她去改东西
  const leak = JSON.stringify({ d: requestEdit.description, p: requestEdit.parameters })
  assert.ok(!leak.includes('本子') || !leak.includes('改'), 'request_edit 描述不引导改文件')
})

test('request_edit：合法愿望落盘成待审 json，panel 工具能看到进度', async () => {
  const r = await requestEdit.execute({
    text: '想要一盏能换颜色的床头灯。', reason: '夜里看书想暖光，白天想要白光',
  })
  assert.equal(r.ok, true, '交上去了', r)
  const files = readdirSync(REQ).filter((f) => f.endsWith('.json'))
  assert.equal(files.length, 1, '恰好一个申请文件')
  const j = JSON.parse(readFileSync(join(REQ, files[0]), 'utf8'))
  assert.equal(j.status, '待审')
  assert.equal(j.target, 'wish')
  assert.equal(j.by, '她')
  assert.match(j.id, /^req-\d{4}-\d{2}-\d{2}T[\d.]+Z-Z-[a-z0-9]{6}$/, 'id 形状与后端校验对得上')

  const view = await panel.execute({ page: 'requests' })
  assert.equal(view.ok, true)
  assert.ok(view.text.includes(files[0].replace('.json', '')), '进度里能看到这份愿望')
  assert.ok(view.text.includes('待审') || view.text.includes('待主人处理'), '状态是待审')
  assert.ok(view.text.includes('愿望'), 'target 显示成愿望')
})

test('panel：各页只读、总览兜底、单篇能翻', async () => {
  const overview = await panel.execute({ page: 'overview' })
  assert.equal(overview.ok, true)
  assert.ok(overview.text.includes('本子'), '总览报了本子数')

  const notes = await panel.execute({ page: 'notes' })
  assert.ok(notes.text.includes('约定.md'), '本子清单里有那篇')

  const one = await panel.execute({ page: 'notes', f: '约定.md' })
  assert.ok(one.text.includes('每天说晚安'), '单篇正文翻得到')

  const mood = await panel.execute({ page: 'mood' })
  assert.ok(mood.text.includes('粘人'), '心情翻得到')

  const bad = await panel.execute({ page: 'notes', f: '../../persona.md' })
  assert.equal(bad.ok, false, '单篇翻页拦住路径出逃')

  const unknown = await panel.execute({ page: 'world' })
  assert.equal(unknown.ok, true, '没有的页落到总览，不报错')
  assert.ok(!unknown.text.includes('重开'), '兜底总览也不提重开')

  // 人设两份翻不到：identity 页落回总览，且任何一页都不泄漏底稿或面板短文本
  const idPage = await panel.execute({ page: 'identity' })
  assert.ok(!String(idPage.text).includes('MARKER-BASE') && !String(idPage.text).includes('MARKER-PANEL'),
    'identity 页不给正文（落回总览也不行）', String(idPage.text).slice(0, 200))
  const ov2 = await panel.execute({ page: 'overview' })
  assert.ok(!String(ov2.text).includes('MARKER-BASE') && !String(ov2.text).includes('MARKER-PANEL'),
    '总览不泄漏人设内容')
  // 「人设」这个词在总览只允许出现在申请入口提示里（她能申请改，只是看不到内容）
  assert.ok(!String(ov2.text).includes('人设见 identity'), '总览不再引导她去翻人设页')
})

test('收尾：沙盘清掉', () => {
  rmSync(SANDBOX, { recursive: true, force: true })
  assert.ok(true)
})
