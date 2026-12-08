/**
 * 面板打开一篇本子，记的应该是「你看过几次」（viewed），
 * 不能动「她自己翻过几次」（seen）——seen 在摘要排序里代表她还记不记得这件事。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { __test__ } from '../lib/roomview.js'

const DIR = mkdtempSync(join(tmpdir(), 'cc-seen-'))

test.after(() => rmSync(DIR, { recursive: true, force: true }))

const write = (name, seen) => {
  const file = join(DIR, name)
  writeFileSync(file, `---\ndate: 2026-12-08\ntype: 约定\nweight: 5\nseen: ${seen}\n---\n\n# 约定\n\n每天说晚安。\n`, 'utf8')
  return file
}

test('面板打开一篇只加 viewed，不动 seen', () => {
  const file = write('约定.md', 3)
  const got = __test__.touchViewed(DIR, file, readFileSync(file, 'utf8'))
  assert.equal(got.viewed, 1)
  const text = readFileSync(file, 'utf8')
  assert.match(text, /^seen: 3$/mu, 'seen 是她的账，面板不该改')
  assert.match(text, /^viewed: 1$/mu)
  // 正文一字不改
  assert.ok(text.endsWith('# 约定\n\n每天说晚安。\n'))
})

test('再打开一次往后加，键序还是 date/type/weight/seen/viewed', () => {
  const file = write('再开一次.md', 0)
  __test__.touchViewed(DIR, file, readFileSync(file, 'utf8'))
  // 5 秒去重挡着，换一份内容不同的文件走第二遍
  const other = write('另一次.md', 0)
  __test__.touchViewed(DIR, other, readFileSync(other, 'utf8'))
  const head = readFileSync(other, 'utf8').split('---')[1].trim().split('\n')
  assert.deepEqual(head, ['date: 2026-12-08', 'type: 约定', 'weight: 5', 'seen: 0', 'viewed: 1'])
  assert.equal(readdirSync(DIR).filter((n) => n.endsWith('.seen-') || n.includes('.seen-')).length, 0)
})
