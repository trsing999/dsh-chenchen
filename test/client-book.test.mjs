import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 书架是本子页里的一块，不是新栏目（2026-12-09）。
 * 这类接线错误后端测不到：按钮点了没反应、渲染字段对不上、切页没收起——
 * 只有把 DOM、API、事件、渲染放一起比对才会露出来。
 */
const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('书架按钮在 cc-bar 里，展开块在本子页，不新开页签', () => {
  assert.match(src, /id="cc-book-btn"/u, 'cc-bar 里该有书架按钮')
  assert.match(src, /id="cc-book" hidden>/u, '书架是折叠块，默认收起')
  // 页签清单里没有书架——它是 notes 页里的一块。
  const tabs = [...src.matchAll(/class="cc-tab[^"]*" id="cc-tab-([a-z]+)"/gu)].map((m) => m[1])
  assert.equal(tabs.includes('book'), false, '书架不能新开一栏')
})

test('书架 API 封装存在且导出，走只读 /api/book', () => {
  assert.match(src, /async function getBook\(\)/u)
  assert.match(src, /getJson\(conn\.base, '\/api\/book'/u, '书架只读，不能是 post')
  assert.match(src, /getTree, getBook/u, 'getBook 要挂进导出对象')
})

test('书架按钮有事件、切页会收起、渲染用对 bookView 的字段', () => {
  assert.match(src, /bookBtn\.addEventListener\('click'/u, '书架按钮要能点')
  assert.match(src, /setBookOpen\(!bookOpen\)/u, '点击要切展开状态')
  assert.match(src, /bookEl\.hidden = !\(notes && bookOpen\)/u, '切走本子页要收起')
  // bookView 返回的字段是 title/chapterCount/words/mtime/trailing，别用错成 name/chars/lastAt。
  assert.match(src, /b\.chapterCount/u)
  assert.match(src, /b\.words/u)
  assert.match(src, /b\.mtime/u)
  assert.match(src, /bookData\.seedGroups/u, '真素材由头要画出来')
  assert.match(src, /bookData\.how/u, '写法说明要画出来')
})
