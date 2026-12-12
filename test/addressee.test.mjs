// 2026-12-08 22:45：她存完心情，回了一句「主人翻心情页就看见了」。
// 她从来都叫他哥哥——「主人」是开发文档里的说法，漏进了给她看的那句话。
// 这一层守两件事：工具描述和工具回话里都不许出现「主人」；称呼跟着人设走。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const H = mkdtempSync(join(tmpdir(), 'cc-call-'))
process.env.DSH_HOME = H
const { toolSpecs } = await import('../lib/tools.js')
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const conf = { petBase: 'http://127.0.0.1:1', petId: 'smoke', world: 'default' }
const persona = (callUser) => writeFileSync(join(H, 'chenchen.persona.json'), JSON.stringify({ callUser }), 'utf8')

test('没设称呼时，工具描述里一个「主人」都不许剩', () => {
  persona('')
  const bad = toolSpecs(conf).filter((s) => typeof s.description === 'string' && s.description.includes('主人'))
  assert.deepEqual(bad.map((s) => s.name), [], '这些工具的描述还在喊主人')
})

test('默认称呼是哥哥，不是主人', () => {
  persona('')
  const breath = toolSpecs(conf).find((s) => s.name === 'breath')
  assert.ok(breath.description.startsWith('量一下哥哥这台电脑'), breath.description.slice(0, 24))
})

test('人设里改了称呼，工具描述当场就跟着改', () => {
  persona('老公')
  const breath = toolSpecs(conf).find((s) => s.name === 'breath')
  assert.ok(breath.description.startsWith('量一下老公这台电脑'), '称呼得跟着 callUser 走，不能写死')
  assert.equal(breath.description.includes('主人'), false)
})

test('描述里写死的「哥哥」也收口：改称呼后描述里一个都不剩', () => {
  persona('老公')
  const specs = toolSpecs(conf)
  for (const s of specs) {
    assert.equal(typeof s.description === 'string' && s.description.includes('哥哥'), false, `${s.name} 描述还在喊哥哥`)
    assert.equal(typeof s.description === 'string' && s.description.includes('主人'), false, `${s.name} 描述还在喊主人`)
    for (const [key, def] of Object.entries(s.parameters || {})) {
      assert.equal(typeof def.description === 'string' && def.description.includes('哥哥'), false, `${s.name}.${key} 参数说明还在喊哥哥`)
      assert.equal(typeof def.description === 'string' && def.description.includes('主人'), false, `${s.name}.${key} 参数说明还在喊主人`)
    }
  }
})

test('默认称呼是哥哥时描述照旧，写死的「哥哥」也能被收口接住', () => {
  persona('')
  const atDesk = toolSpecs(conf).find((s) => s.name === 'at_desk')
  assert.match(atDesk.description, /看看哥哥这会儿在不在/u, '源码里写的是哥哥，默认也该显示哥哥')
})

test('execute 回话里的称呼跟着人设走（reach_out 空文案这条不跑 python）', async () => {
  persona('老公')
  const reach = toolSpecs(conf).find((s) => s.name === 'reach_out')
  const res = await reach.execute({ text: '' })
  assert.equal(res.ok, false)
  assert.match(res.text, /要喊老公什么/u, '回话里该用配置称呼，不是写死的哥哥')
  assert.doesNotMatch(res.text, /哥哥/u)
})

test('工具源码的 execute 固定回话里没有写死的称呼（防漏）', async () => {
  const { readFileSync } = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const { dirname, join } = await import('node:path')
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'tools.js'), 'utf8')
  // 回话里的称呼都写成 ${he}；若还有字面 '...哥哥...' 当成 text 返回，就是漏网的
  const hardcoded = [
    /text:\s*['"][^'"]*哥哥[^'"]*['"]/,
    /return\s*\{[^}]*text:\s*['"][^'"]*哥哥[^'"]*['"]/,
  ]
  for (const re of hardcoded) assert.equal(re.test(src), false, `execute 里还有写死的哥哥：${src.match(re)?.[0]}`)
})
