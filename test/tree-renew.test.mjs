// 2026-12-08 主人问：「这些东西重开时会不会删？我觉得小树可以留着，但是数据清空。」
//
// 之前小树整棵都在重开范围里：小树.md 归「本子」、小树.py / 小树.json 归「她的物件」，
// 勾了就被挪进存档，窗台上空一块。现在钉住三条：
//   1. 树还在——小树.py 连挪都不挪；
//   2. 账清了——小树.json 换成新土（种下 = 重开那天、浇水清零），页重画成一颗籽；
//   3. 清之前那盆土和那页还进存档，想放回去能连树带记忆一起回来。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-tree-'))
const { resetWorld } = await import('../lib/renew.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const worldDir = join(H, 'worlds', 'default')
const room = join(worldDir, 'room')
const treeDir = join(room, '窗台', '小树')
const stateFile = join(treeDir, '小树.json')
const scriptFile = join(treeDir, '小树.py')
const pageFile = join(room, '窗台', '小树.md')

const OLD_STATE = JSON.stringify({
  种下: '2026-12-01',
  浇水: [
    { 日子: '2026-12-01', 话: '今天看见山成了剪纸' },
    { 日子: '2026-12-02', 话: '天黑以后连剪纸都没了' },
  ],
}, null, 2)
const OLD_PAGE = '# 小树\n\n**今天：冒出两片小叶**　·　浇了 2 次\n\n- 2026-12-01　今天看见山成了剪纸\n'

function seed({ script = 'raise SystemExit(3)\n' } = {}) {
  rmSync(worldDir, { recursive: true, force: true })
  mkdirSync(treeDir, { recursive: true })
  mkdirSync(join(room, '日记'), { recursive: true })
  mkdirSync(join(room, '代码'), { recursive: true })
  writeFileSync(stateFile, OLD_STATE, 'utf8')
  writeFileSync(scriptFile, script, 'utf8')
  writeFileSync(pageFile, OLD_PAGE, 'utf8')
  // 窗台上那张画（生成物）：重开后该被撤掉，不该跟着「物件」进存档。
  writeFileSync(join(room, '窗台', '小树.html'), '<html>上一世的树</html>', 'utf8')
  writeFileSync(join(room, '日记', '一篇.md'), '# 日记\n\n今天想了很多。\n', 'utf8')
  writeFileSync(join(room, '代码', '画.py'), 'print(1)\n', 'utf8')
  // 2026-12-10：她「家的样子」那张图——屋子本身，不是她做的物件，重开该原地留着。
  writeFileSync(join(room, '家的样子.png'), 'fake-png-bytes', 'utf8')
}

const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const todayLocal = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

test('重开选「本子」+「她的物件」：树留着、账清空、本子和物件照常搬走', () => {
  seed()
  const r = resetWorld(room, { scope: ['notes', 'things'], mode: 'archive' })
  assert.equal(r.ok, true, JSON.stringify(r.failed))

  // 1) 树还在，脚本一个字都没动
  assert.equal(existsSync(scriptFile), true, '小树.py 不该被搬走')
  assert.equal(readFileSync(scriptFile, 'utf8'), 'raise SystemExit(3)\n', '脚本原样')

  // 2) 盆里的土换了：种下是今天，浇水清零
  const state = readState()
  assert.equal(state.浇水.length, 0, '浇过的水清空')
  assert.match(state.种下, /^\d{4}-\d{2}-\d{2}$/u, '种下是日期')
  assert.equal(state.种下, todayLocal(), '种下 = 重开那天')

  // 3) 页重画了：旧的水话一句都不剩
  const page = readFileSync(pageFile, 'utf8')
  assert.equal(page.includes('山成了剪纸'), false, '上一世的话不该留在这页上')
  assert.equal(page.includes('一颗籽') || page.includes('籽'), true, '回到一颗籽')
  assert.equal(r.tree.page, 'fallback', '脚本跑不动时手写一颗籽')

  // 4) 清之前的盆和页进了存档
  const arch = r.archive
  assert.equal(existsSync(join(arch, 'things', 'room', '窗台', '小树', '小树.json')), true, '旧盆进存档')
  const kept = JSON.parse(readFileSync(join(arch, 'things', 'room', '窗台', '小树', '小树.json'), 'utf8'))
  assert.equal(kept.浇水.length, 2, '存档里那盆还是两勺水')

  // 5) 别的照旧：本子、物件都搬走了
  assert.equal(existsSync(join(room, '日记', '一篇.md')), false, '本子照搬')
  assert.equal(existsSync(join(room, '代码', '画.py')), false, '物件照搬')

  // 6) 窗台上那张画是生成物：撤掉，不进存档（它会跟着新盆重画）
  assert.equal(existsSync(join(room, '窗台', '小树.html')), false, '旧画撤掉')
  assert.equal(existsSync(join(arch, 'things', 'room', '窗台', '小树.html')), false, '旧画不该进存档')
  assert.equal(r.tree.snapshot, '窗台')
})

test('「家的样子.png」是屋子本身：重开连物件一起清，它仍留在房间根目录', () => {
  const homeView = join(room, '家的样子.png')
  seed()
  const r = resetWorld(room, { scope: ['things'], mode: 'archive' })
  assert.equal(r.ok, true, JSON.stringify(r.failed))
  // 别的东西照搬走
  assert.equal(existsSync(join(room, '代码', '画.py')), false, '物件照搬')
  // 但这张图是屋子本身：原地还在、内容没变、也没混进存档
  assert.equal(existsSync(homeView), true, '家的样子不该被搬走')
  assert.equal(readFileSync(homeView, 'utf8'), 'fake-png-bytes', '图原样没动')
  assert.equal(existsSync(join(r.archive, 'things', 'room', '家的样子.png')), false, '也不该进存档')
})

test('小树.py 能跑起来时，由它自己重画那页（不是手写的）', () => {
  const script = [
    'import os',
    'p = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "小树.md"))',
    'open(p, "w", encoding="utf-8").write("# 小树\\n\\n**今天：一颗籽**　·　浇了 0 次　·　第 1 天\\n")',
    '',
  ].join('\n')
  seed({ script })
  const r = resetWorld(room, { scope: ['notes'], mode: 'archive' })
  assert.equal(r.ok, true)
  assert.equal(r.tree.page, 'script', '该由脚本自己画')
  assert.match(readFileSync(pageFile, 'utf8'), /一颗籽/u)
})

test('只勾「日记」不碰树：一勺水都不该少', () => {
  seed()
  mkdirSync(join(worldDir, 'diary'), { recursive: true })
  writeFileSync(join(worldDir, 'diary', '12-08.md'), '今天下雨。\n', 'utf8')
  const r = resetWorld(room, { scope: ['diary'], mode: 'archive' })
  assert.equal(r.ok, true)
  assert.equal(r.tree, null, '没选本子/物件就不该动树')
  assert.equal(readState().浇水.length, 2, '两勺水都在')
  assert.equal(readFileSync(pageFile, 'utf8'), OLD_PAGE, '页也原样')
})

test('purge 模式：树还是留着，只是连存档都没有', () => {
  seed()
  const r = resetWorld(room, { scope: ['things'], mode: 'purge' })
  assert.equal(r.ok, true)
  assert.equal(existsSync(scriptFile), true, '脚本还在')
  assert.equal(readState().浇水.length, 0, '土换了')
  assert.equal(r.archive, '', 'purge 不生成存档')
})
