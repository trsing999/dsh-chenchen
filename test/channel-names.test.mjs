// 面板说给主人听的文案，不写死「她」和「哥哥」：
// 名字走 companionName，称呼走 callUser。没名字才回退成「她」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-chnames-'))
const { pushView } = await import('../lib/push.js')
const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const flat = (v) => v.channels.map((c) => [c.name, c.what, c.where, c.note].join(' ')).join(' ')

test('有名字就叫名字，不喊「她」也不喊「哥哥」', () => {
  const text = flat(pushView({ companionName: '小满', callUser: '老公', timeZone: 'Asia/Shanghai' }))
  assert.equal(text.includes('她'), false, '通道文案里不该再出现「她」')
  assert.equal(text.includes('哥哥'), false, '称呼不该写死成「哥哥」')
  assert.ok(text.includes('小满'), '该用名字')
  assert.ok(text.includes('老公'), '该用配置里的称呼')
})

test('没名字（重开后的初始态）才回退成「她」，不冒空字符串', () => {
  const text = flat(pushView({ timeZone: 'Asia/Shanghai' }))
  assert.ok(text.includes('她'), '无名时回退「她」')
  assert.equal(text.includes('undefined'), false)
  assert.equal(text.includes(' 的'), false, '别拼出「 的」这种空名字痕迹')
})
