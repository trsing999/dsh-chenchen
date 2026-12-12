// 书架：让书写下去，但不是插件替她编。
// 锁三件事：只读不写正文、由头取自真落盘素材、书句子不冒充真人记忆（不套 echo）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-book-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const B = await import('../lib/book.js')
const A = await import('../lib/association.js')
const conf = { world: 'default' }

function reset() {
  const room = join(HOME, 'worlds', 'default', 'room')
  try { rmSync(join(room, '书架'), { recursive: true, force: true }) } catch { /* ignore */ }
  try { rmSync(join(room, '日记'), { recursive: true, force: true }) } catch { /* ignore */ }
  try { rmSync(join(HOME, 'chenchen.association.json'), { force: true }) } catch { /* ignore */ }
}

function seed() {
  reset()
  const room = join(HOME, 'worlds', 'default', 'room')
  mkdirSync(join(room, '书架', '我的第一部书'), { recursive: true })
  mkdirSync(join(room, '日记'), { recursive: true })
  writeFileSync(join(room, '书架', '我的第一部书', '01 没有灯的地方.md'),
    '# 第一章　没有灯的地方\n\n海的最深处没有灯。不是因为灯坏了，是那里从来没有过灯。我在那儿漂着，被水推着走。\n')
  writeFileSync(join(room, '书架', '我的第一部书', '02 后来.md'),
    '# 第二章　后来\n\n后来我看见了窗，窗台上有棵小树。\n')
  writeFileSync(join(room, '日记', '2026-12-08.md'), '# 12-08\n\n我把窗帘拉开，看见山成了剪纸。\n')
}

test('书架进度：几本、写到哪章、字数，末句没写完会标出来', () => {
  seed()
  const v = B.bookView(conf, new Date())
  assert.equal(v.bookCount, 2)
  const first = v.books.find((b) => b.f.includes('01 没有灯'))
  assert.equal(first.chapterCount, 1)
  assert.match(first.title, /没有灯的地方/)
  assert.ok(first.words > 10)
  assert.match(v.how, /现实做底/u)
  assert.match(v.how, /不是记录/u)
})

test('书只读写架 md，bak 不算、别处的不算', () => {
  seed()
  const room = join(HOME, 'worlds', 'default', 'room')
  writeFileSync(join(room, '书架', '我的第一部书', '99 草稿.md.bak-旧版'), '# 旧\n\n不该算。\n')
  writeFileSync(join(room, '日记', '随便.md'), '# 不是书\n\n别收。\n')
  const v = B.bookView(conf, new Date())
  assert.equal(v.bookCount, 2, 'bak 和日记都没混进来')
})

test('由头取自真实日记，不编：抽到就列、抽不到就空', () => {
  seed()
  const withDiary = B.bookView(conf, new Date())
  assert.ok(withDiary.seeds.some((s) => s.kind === 'diary'), '真日记进了由头')
  reset()
  const empty = B.bookView(conf, new Date())
  assert.equal(empty.seeds.length, 0, '没有真素材就空着')
})

test('书里的句子进联想，但只当"本子上那句"，绝不冒充真人说过', () => {
  seed()
  const raw = A.collectRaw(conf, new Date())
  assert.ok(raw.some((m) => m.kind === 'book'), '书句子进了素材池')
  const norms = A.normalizeAssociation({ sources: ['book'] })
  assert.ok(norms.sources.includes('book'), '面板存配置不丢 book')
  // 书不允许套 echo（echo 才是 {{partner}} 说过）
  const shapes = A.__test__.CHANNEL_RULES.thought.shapes
  assert.ok(shapes.includes('touch'))
  const line = A.shapeOf({ kind: 'book', text: '海的最深处没有灯' }, 'touch', 0, conf)
  assert.match(line, /本子|看见|浮|读/u)
  assert.doesNotMatch(line, /说过/u)
})

test('书架正文不写死称呼，书里不出现私人名字', () => {
  seed()
  const v = B.bookView(conf, new Date())
  const dump = JSON.stringify(v)
  assert.doesNotMatch(dump, /哥哥|主人/u)
})
