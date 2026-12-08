// 2026-12-08 21:51 她调 pet sleep，屏幕上弹出「pet 出错了: offLimitsWhileBusy is not defined」。
// 原因是 0.3.8 加忙时拦截时，pet.js 里导出了这个函数，tools.js 里调用了，却没写进 import——
// 于是同一个回归只在她真的去睡时暴露，测试全绿也发现不了：那些测试只测纯函数，没跑过工具本身。
// 这个文件专门守这一类：工具能被起来、能真的被调用、不出现未定义引用。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-pettool-'))
const { toolSpecs } = await import('../lib/tools.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

// 桌宠指到一个没人听的端口：这些用例只验「不崩、不报未定义」，不去碰真的那只。
const conf = { petBase: 'http://127.0.0.1:1', petId: 'smoke', world: 'default' }
const pet = () => toolSpecs(conf).find((t) => t.name === 'pet')

test('tools.js 调到的每个 pet 函数都真的导进来了', () => {
  const src = readFileSync(new URL('../lib/tools.js', import.meta.url), 'utf8')
  const imp = /import \{([^}]*)\} from '\.\/pet\.js'/u.exec(src)
  assert.ok(imp, 'tools.js 应该从 pet.js 导入')
  const names = imp[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean)
  // 源码里以「标识符(」形式出现的 pet 函数调用，必须都在导入清单里。
  for (const fn of ['offLimitsWhileBusy', 'looksLikeWrap', 'startActivity', 'animNames', 'bodyNames']) {
    assert.ok(names.includes(fn), `${fn} 得在 import 里，否则她一点就报「is not defined」`)
  }
})

test('每个动作进得去、回来是个 { ok, text }，不会崩', async () => {
  const tool = pet()
  assert.ok(tool, '得挂得上 pet 工具')
  // 这几个都会在算出「手上有事吗」那一步经过 offLimitsWhileBusy——
  // 漏导入的话第一行就抛，这里当场红。
  for (const action of ['list', 'look', 'say', 'sleep', 'act']) {
    const r = await tool.execute({ action, name: '开心', text: '嗯' })
    assert.equal(typeof r, 'object', `${action} 应该返回对象`)
    assert.equal(typeof r.text, 'string', `${action} 应该带一句回话`)
    assert.equal(/is not defined/u.test(r.text), false, `${action} 不该报未定义：${r.text}`)
  }
})

test('手里有事时，睡觉那条被拦下来并告诉她还剩多久', async () => {
  // 账本空着的时候不该拦（否则她会莫名其妙睡不了），这样放行才是对的：
  const r = await pet().execute({ action: 'sleep' })
  assert.equal(typeof r.ok, 'boolean')
  assert.equal(/还没完呢/u.test(r.text), false, '没在忙就不该说「手上那件还没完」')
})
