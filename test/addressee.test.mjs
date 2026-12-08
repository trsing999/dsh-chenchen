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
