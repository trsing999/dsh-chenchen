import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 人设页按钮的事件路由防回归。
 *
 * 2026-12-09 的老问题：改名按钮写成了 cc-name-save，而 identityEl 的 click
 * 监听器只放行 cc-id- 开头的 id。按钮点下去第一道 if 就 return 了，看起来
 * 就是「一键改名和同步无效」——后端 renameEverywhere() 其实完全正常。
 *
 * 这类 bug 光测后端抓不到，只有把「渲染出来的按钮 id」和「监听器接受的 id」
 * 放在一起比对才会露出来。
 */
const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const start = src.indexOf('function renderIdentity()')
const end = src.indexOf('function startIdentityEdit', start)
const headStart = src.indexOf('function idHead(', start - 2000)
assert.ok(start >= 0 && end > start, '找不到 renderIdentity 函数体')

// idHead() 也在同一区域渲染按钮，一起纳入检查。
const rendered = src.slice(headStart > 0 ? headStart : start, end)
// 只取 <button ... id="...">，input 有自己的监听器，不受前缀过滤影响。
const buttons = [...rendered.matchAll(/<button[^>]*id="(cc-[a-z-]+)"/gu)].map((m) => m[1])
const handler = src.slice(src.indexOf("identityEl.addEventListener('click'"))
const section = handler.slice(0, handler.indexOf('identityEl.addEventListener(\'input\''))
const guard = /!\/\^(cc-[a-z-]+)-\/u\.test\(el\.id/u.exec(section)?.[1]
const handled = [...section.matchAll(/el\.id === '(cc-[a-z-]+)'/gu)].map((m) => m[1])

test('人设页每个按钮都能通过事件监听器的前缀过滤', () => {
  assert.ok(guard, '找不到 click 监听器的 id 前缀过滤')
  assert.ok(buttons.length >= 4, `按钮数不对：${buttons.length}`)
  for (const id of buttons) {
    assert.match(id, new RegExp(`^${guard}-`), `按钮 ${id} 会被 click 监听器挡掉`)
  }
  // idHead() 里那个「改」按钮是拼出来的，单独确认它也没跑出前缀之外。
  assert.match(rendered, /id="cc-id-edit-' \+ which \+ '"/u)
  assert.ok(handled.includes('cc-id-edit-base') && handled.includes('cc-id-edit-panel'))
})

test('人设页每个按钮都有对应的处理分支', () => {
  for (const id of buttons) {
    assert.ok(handled.includes(id), `按钮 ${id} 渲染了却没人处理`)
  }
})

test('改名按钮确实走 commitName', () => {
  assert.ok(buttons.includes('cc-id-name-save'))
  assert.match(section, /cc-id-name-save'\s*\)\s*commitName\(\)/u)
})

test('做事推送把内置句子画出来，不再只有一个空输入框', () => {
  assert.match(src, /function mindPreviewHtml\(mind, defaults\)/u)
  // 渲染处确实调了它，位置在「改句子」按钮之前。
  const at = src.indexOf('function mindPreviewHtml')
  const block = src.slice(src.indexOf('做事推送：'), src.indexOf('联想层：'))
  assert.ok(at > 0 && block.includes('mindPreviewHtml(mind, pushData.mindDefaults)'))
  // 四类事由 kinds 数组统一铺开，途中和做完各取一句。
  assert.match(src, /const kinds = \[\['write', '写代码'\], \['cook', '做饭'\], \['bili', '刷B站'\], \['stroll', '出去逛'\]\]/u)
  assert.match(block, /poolOf\(kind, 'mid', midDef\[kind\]\)/u)
  assert.match(block, /poolOf\(kind, 'done', doneDef\[kind\]\)/u)
  assert.match(block, /途中/u)
  assert.match(block, /做完/u)
})
