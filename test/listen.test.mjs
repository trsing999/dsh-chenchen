// listen 工具：把 now_playing 的「看标题」和 hear_pc 的「真听见声音」合成一件。
// 只测接线与文案，不真跑环回（那要有声音在放）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const H = mkdtempSync(join(tmpdir(), 'cc-listen-'))
process.env.DSH_HOME = H
const { toolSpecs } = await import('../lib/tools.js')
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const conf = { petBase: 'http://127.0.0.1:1', petId: 'smoke', world: 'default',
  toolsDir: 'D:/HuaweiMoveData/Users/YB198/Documents/deepseek-harness/default-workspace/tools' }

test('listen 在工具表里，now_playing 已被合并掉', () => {
  const specs = toolSpecs(conf)
  const listen = specs.find((s) => s.name === 'listen')
  assert.ok(listen, 'listen 工具该在')
  assert.equal(specs.some((s) => s.name === 'now_playing'), false, '旧工具不该再单列')
})

test('listen 说明确认真能听见声音：环回、转文字、耳机也算', () => {
  const listen = toolSpecs(conf).find((s) => s.name === 'listen')
  assert.match(listen.description, /环回/)
  assert.match(listen.description, /本地转成文字/)
  assert.match(listen.description, /耳机/)
  assert.match(listen.description, /网课/)
})

test('listen 收口称呼：跟着 persona.callUser 走，不写死', () => {
  writeFileSync(join(H, 'chenchen.persona.json'), JSON.stringify({ callUser: '老公' }), 'utf8')
  const listen = toolSpecs(conf).find((s) => s.name === 'listen')
  assert.equal(listen.description.includes('哥哥'), false, '改了称呼不该还剩哥哥')
  assert.equal(listen.description.includes('主人'), false)
  assert.match(listen.description, /老公/)
})

test('listen 有秒数参数，默认 12 秒、最多 60', () => {
  const listen = toolSpecs(conf).find((s) => s.name === 'listen')
  assert.ok(listen.parameters.seconds, '有 seconds 参数')
  assert.match(listen.parameters.seconds.description, /12/)
  assert.match(listen.parameters.seconds.description, /60/)
})
