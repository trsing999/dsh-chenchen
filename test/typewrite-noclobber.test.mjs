// 2026-12-08 22:39：她的日记被「整篇覆盖」撕了两次。
// 第一次是两版内容叠在同一页上（接缝：「桌上全是颜料管哥回话了」），
// 第二次是到点收尾拿账本里 1160 字的旧稿 rename 上去，盖掉了磁盘上 1621 字那版，
// 「十点以后」「我种了一棵树」两节当场没了。
// 这个文件守的就是这条：这一页已经有字、又不是我这篇的开头时，一个字都不许动。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const H = mkdtempSync(join(tmpdir(), 'cc-tw-'))
process.env.DSH_HOME = H
// 沙盘里把限速关掉：这条用例验的是「覆不覆盖」，不是「写多慢」，不必等 worker
writeFileSync(join(H, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: false }), 'utf8')

const { toolSpecs } = await import('../lib/tools.js')
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const TOOLS_DIR = process.env.CHENCHEN_TOOLS
  || 'D:/HuaweiMoveData/Users/YB198/Documents/deepseek-harness/default-workspace/tools'
const conf = { petBase: 'http://127.0.0.1:1', petId: 'smoke', world: 'default', toolsDir: TOOLS_DIR, python: 'python' }
const tw = () => toolSpecs(conf).find((t) => t.name === 'typewrite')

const paper = join(H, 'room', '日记', '今天.md')
mkdirSync(join(H, 'room', '日记'), { recursive: true })
const onDisk = () => (existsSync(paper) ? readFileSync(paper, 'utf8') : '')

test('这一页是空的：照常从头写', async () => {
  const r = await tw().execute({ path: paper, content: '第一节。', cps: 50 })
  assert.equal(r.ok, true, r.text)
  assert.equal(onDisk(), '第一节。')
})

test('已有的是我这篇的开头：接着写完，不重描一遍', async () => {
  writeFileSync(paper, '第一节。', 'utf8')
  const r = await tw().execute({ path: paper, content: '第一节。第二节。', cps: 50 })
  assert.equal(r.ok, true, r.text)
  assert.equal(onDisk(), '第一节。第二节。', '不能出现「第一节。第一节。第二节。」这种重描')
})

test('已有的是另一版：拒绝，磁盘一个字都不动', async () => {
  const before = '另一版完整的稿子，跟她手上这篇开头不一样。'
  writeFileSync(paper, before, 'utf8')
  const r = await tw().execute({ path: paper, content: '我手上这篇开头是别的。', cps: 50 })
  assert.equal(r.ok, false, '这种情况必须拒，不能默默覆盖')
  assert.match(r.text, /已经有字/u)
  assert.equal(onDisk(), before, '拒绝时磁盘必须原样')
})

test('显式 append：接在后面，前面的字一个不少', async () => {
  writeFileSync(paper, '原来的第一段。', 'utf8')
  const r = await tw().execute({ path: paper, content: '后来又补的一段。', cps: 50, mode: 'append' })
  assert.equal(r.ok, true, r.text)
  const now = onDisk()
  assert.ok(now.startsWith('原来的第一段。'), '前面的字得留着')
  assert.ok(now.includes('后来又补的一段。'), '新的一段得在')
})

test('显式 overwrite：真要整篇重来时，才允许换掉', async () => {
  writeFileSync(paper, '旧的整篇。', 'utf8')
  const r = await tw().execute({ path: paper, content: '新的整篇。', cps: 50, mode: 'overwrite' })
  assert.equal(r.ok, true, r.text)
  assert.equal(onDisk(), '新的整篇。')
})

test('收尾（__commit）不会拿旧稿盖掉磁盘上更新的一版', async () => {
  // 到点那一跳：账本里记的是短稿，磁盘上已经是她后来重写的长稿
  writeFileSync(paper, '短稿。', 'utf8')
  const tool = tw()
  // 先把它写成「磁盘上更新过」的状态
  writeFileSync(paper, '短稿。后来又写了一整节更长的，比账本里那份多。', 'utf8')
  const r = await tool.execute({ path: paper, content: '短稿。', cps: 50, __commit: true })
  assert.equal(r.ok, true)
  const now = onDisk()
  assert.ok(now.includes('后来又写了一整节更长的'), '磁盘上那版更长的字必须留住')
})

test('CRLF 日记 + LF 账本：worker 写好了就认，不许整段再追加一遍', async () => {
  // 2026-12-10 18:15：日记在 Windows 上是 CRLF，
  // 账本里存的是 LF，只比 trimEnd 永远对不上，收尾时整段又写了一遍。
  const written = '更早的一节。\r\n\r\n第二节。\r\n'
  writeFileSync(paper, written, 'utf8')
  const r = await tw().execute({
    path: paper, content: '第二节。', cps: 50, mode: 'append', __commit: true,
  })
  assert.equal(r.ok, true, r.text)
  assert.equal(onDisk(), written, '磁盘一个字都不能动')
})

test('append 真没写完时补一笔：别把 CRLF 页混成两种换行', async () => {
  writeFileSync(paper, '原有的第一段。\r\n', 'utf8')
  const r = await tw().execute({
    path: paper, content: '后来补的一段。', cps: 50, mode: 'append', __commit: true,
  })
  assert.equal(r.ok, true, r.text)
  const now = onDisk()
  assert.ok(now.includes('原有的第一段。'), '前面的字留着')
  assert.ok(now.includes('后来补的一段。'), '缺的那段补上了')
  assert.ok(!/(?<!\r)\n/.test(now), '不能出现裸 LF：CRLF 页要保持 CRLF')
})
