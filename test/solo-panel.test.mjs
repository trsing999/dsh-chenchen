import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-solo-'))
const { __test__ } = await import('../lib/roomview.js')
const { soloPage } = __test__

test('独立面板页内联整套前端，不依赖外部 CDN / script src', () => {
  const html = soloPage('meimei', '妹妹')
  assert.match(html, /^<!doctype html>/u)
  assert.ok(html.includes('window.__ccSolo='), '注入了 solo 配置')
  assert.ok(html.includes('__ModuleLoader__'), '带模块加载器垫片')
  assert.ok(html.includes('cc-id-wrap'), '前端 client.js 全文内联了')
  assert.ok(!/<script[^>]+src=/iu.test(html), '没有外链脚本')
})

test('独立面板锁定世界、限定页签，名字进标题', () => {
  const html = soloPage('meimei', '妹妹')
  const m = /window\.__ccSolo=(\{[^<]+\});/u.exec(html)
  assert.ok(m, '配置是合法 JSON 片段')
  const cfg = JSON.parse(m[1])
  assert.equal(cfg.world, 'meimei')
  assert.equal(cfg.name, '妹妹')
  assert.deepEqual(cfg.tabs, ['notes', 'diary', 'mood', 'album', 'drawer', 'identity', 'world'])
  assert.ok(html.includes('妹妹的世界'), '标题用了她的名字')
})

test('前端的写守卫与页签白名单都在内联代码里', () => {
  const html = soloPage('meimei', '妹妹')
  // 2026-12-11：从一刀切只读改成按接口分——共用项挡、她自己的放行。
  assert.ok(html.includes('姐姐那份共用的，不能从这里改'), '共用项的写请求在前端被挡')
  assert.ok(html.includes("'/api/save'"), '本子写在前端白名单里')
  assert.ok(html.includes("'/api/drawer'"), '抽屉写在前端白名单里')
  assert.ok(html.includes('SOLO_WRITES'), '写白名单在前端')
  assert.ok(html.includes('SOLO_TABS'), '页签白名单在前端')
  assert.ok(html.includes('独立面板只留自己的页'), '页签过滤逻辑在前端')
})

test('切世界/移除/离开编辑页不用被 Electron 禁掉的系统弹窗', () => {
  const html = soloPage('meimei', '妹妹')
  assert.ok(!html.includes('window.prompt('), '没用 window.prompt（Electron 会抛 prompt() is not supported）')
  assert.ok(!html.includes('window.confirm('), '没用 window.confirm')
  assert.ok(!html.includes('window.alert('), '没用 window.alert')
  assert.ok(html.includes('function askWord('), '切世界/移除改用面板内输入确认')
  assert.ok(html.includes('function askYesNo('), '离开编辑页改用面板内二选一')
})

test('名字里的尖括号被转义，不会注进页面', () => {
  const html = soloPage('meimei', '<img src=x onerror=alert(1)>')
  assert.ok(!html.includes('<img src=x'), '标题里的尖括号被转义')
  assert.ok(html.includes('&lt;img'), '转义成了实体')
})
