// 来信门铃：查这个世界自己的未读信、按 id 去重、平实报信、记账不碰全局。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-mailbell-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

// 妹妹世界 + 姐姐世界，都要有房间目录（loadRegistry 要读注册）
mkdirSync(join(HOME, 'worlds', 'meimei', 'room'), { recursive: true })
mkdirSync(join(HOME, 'worlds', 'default', 'room'), { recursive: true })
const REG = [
  { id: 'meimei', name: '妹妹', relation: '亲近', persona: '', figure: '', preset: 'senpai', active: false, createdAt: '' },
  { id: 'default', name: '江晚汐', relation: '亲近', persona: '', figure: '', preset: '', active: true, createdAt: '' },
]
const { writeFileSync } = await import('node:fs')
writeFileSync(join(HOME, 'worlds', 'registry.json'), JSON.stringify(REG, null, 2), 'utf8')
// default 的名字走 companionName（真相源是 chenchen.json），测试里给上，避免回退成"她"
writeFileSync(join(HOME, 'chenchen.json'), JSON.stringify({ companionName: '江晚汐' }), 'utf8')

const { sendLetter, readLetters } = await import('../lib/multiverse.js')
const { bellText, pendingLetters, markBell, readAnnounced } = await import('../lib/mailbell.js')

const MEI = { world: 'meimei' }
const DEF = { world: 'default' }

test('没有信时不报', () => {
  assert.equal(bellText(MEI), '')
  assert.deepEqual(pendingLetters(MEI), [])
})

test('姐姐写信给妹妹：妹妹这边报平实一句，带姐姐名字、不念正文', () => {
  const r = sendLetter('default', 'meimei', '今天画画了，你呢？')
  assert.equal(r.ok, true)
  const text = bellText(MEI)
  assert.match(text, /信箱里有 1 封没拆的信/)
  assert.match(text, /江晚汐写来的/)
  assert.ok(!text.includes('今天画画了'), '不念信的正文')
  assert.ok(!text.includes('tools/'), '不写工具名')
})

test('报过就记账，同一封不再报；新信才报', () => {
  const before = pendingLetters(MEI)
  assert.equal(before.length, 1)
  assert.equal(markBell(MEI, before.map((x) => x.id)), true)
  assert.equal(bellText(MEI), '', '同一封不重复报')
  assert.equal(readAnnounced(MEI).length, 1)

  sendLetter('default', 'meimei', '第二封')
  assert.match(bellText(MEI), /1 封没拆的信/, '新信单独报')
})

test('已读的信不再报（她自己拆过了）', () => {
  const got = readLetters('meimei')
  assert.ok(got.ok && got.letters.length >= 1)
  assert.equal(bellText(MEI), '', '拆过之后没未读信了')
})

test('门铃状态记在妹妹世界自己的目录，不碰姐姐全局', () => {
  const f = join(HOME, 'worlds', 'meimei', 'state', 'mailbell.json')
  assert.ok(existsSync(f), '状态文件在妹妹世界下')
  assert.match(readFileSync(f, 'utf8'), /announced/)
  assert.ok(!existsSync(join(HOME, 'chenchen.mailbell.json')), '没有全局门铃文件')
})

test('只报这个世界自己的信，不串到姐姐那边', () => {
  sendLetter('meimei', 'default', '妹妹回信')
  assert.match(bellText(DEF), /妹妹写来的/)
  // 姐姐这边报报看，记账后不影响妹妹
  markBell(DEF, pendingLetters(DEF).map((x) => x.id))
  assert.equal(bellText(MEI), '', '妹妹这边仍没有新信')
})
