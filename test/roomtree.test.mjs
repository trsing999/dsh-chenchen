// 面板「长势」那一栏的数：房间走一遍，数它有多少字、哪儿还在长。
// 规矩要跟 tools/room_tree.py 一模一样，不然面板和那张 SVG 会报两个数。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanRoom } from '../lib/roomtree.js'

const root = mkdtempSync(join(tmpdir(), 'cc-roomtree-'))
process.on('exit', () => { try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ } })

const room = join(root, 'room')
const put = (rel, body) => {
  const file = join(room, rel)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, body, 'utf8')
  return file
}

test('数得对：md 的字、图片的张数、跳过的东西', () => {
  put('我是谁.md', '# 我是谁\n\n我是琛琛。') // 11 个字符左右
  put('日记/12-08.md', '今天下雨。'.repeat(10))
  put('代码/画.py', 'print(1)\n')
  put('代码/画.py.bak-20261208', 'x'.repeat(999)) // 备份不算
  put('.hidden.md', 'x'.repeat(50)) // 点开头不算
  put('B站/封面/a.jpg', 'fake')
  put('B站/封面/b.png', 'fake')
  put('state/life.jsonl', 'x'.repeat(400)) // 机器流水：进树但不算字
  put('空目录/placeholder.txt', '') // txt 是 0 字，但这个目录还算有页

  const r = scanRoom(room)
  const byRel = Object.fromEntries(r.rows.map((row) => [row.rel, row]))
  assert.equal(byRel['我是谁.md'].chars, '# 我是谁\n\n我是琛琛。'.length)
  assert.equal(byRel['日记/12-08.md'].chars, '今天下雨。'.repeat(10).length)
  assert.equal(byRel['代码/画.py.bak-20261208'], undefined, '备份不进树')
  assert.equal(byRel['.hidden.md'], undefined, '点开头的不进树')
  assert.equal(byRel['state/life.jsonl'].chars, 0, '机器流水不算字')
  assert.equal(r.imgs, 2, '两张封面按张数记')
})

test('一层层加起来对得上：目录的字 = 里面所有页的字', () => {
  const r = scanRoom(room)
  const dir = r.rows.find((row) => row.rel === '日记')
  const page = r.rows.find((row) => row.rel === '日记/12-08.md')
  assert.equal(dir.chars, page.chars)
  assert.equal(dir.pages, 1)
})

test('一小时里动过的算「还在长」，排最前面', () => {
  const old = put('旧页.md', '很久没动了。')
  const past = new Date(Date.now() - 5 * 3600 * 1000)
  utimesSync(old, past, past)
  put('新页.md', '刚写的。')
  const r = scanRoom(room)
  assert.equal(r.growing.length > 0, true)
  assert.equal(r.growing[0].rel, '新页.md', '刚写的排最前面')
  assert.equal(r.growing.some((g) => g.rel === '旧页.md'), false, '五小时前的不算')
})

test('正在写（有 .typewrite.lock）标出来', () => {
  put('写到一半.md', '半句')
  put('写到一半.md.typewrite.lock', '')
  const r = scanRoom(room)
  const row = r.rows.find((x) => x.rel === '说到一半.md' || x.rel === '写到一半.md')
  assert.equal(row.writing, true)
})

test('我给她写的东西不算她的字：小树.py、窗台上的画、venv 全不进', () => {
  put('窗台/小树/小树.py', 'x'.repeat(4000))
  put('窗台/小树/小树.json', '{"浇水": []}')
  put('窗台/小树.html', 'y'.repeat(5000))
  put('venv/装包.ps1', 'z'.repeat(900))
  const r = scanRoom(room)
  const rels = r.rows.map((x) => x.rel)
  assert.equal(rels.includes('窗台/小树/小树.py'), false, '树脚本不算她写的')
  assert.equal(rels.includes('窗台/小树.html'), false, '那张画不算')
  assert.equal(rels.some((rel) => rel.startsWith('venv')), false, 'venv 是基础设施')
  assert.equal(r.rows.find((x) => x.rel === '窗台/小树/小树.json').chars, '{"浇水": []}'.length)
})
