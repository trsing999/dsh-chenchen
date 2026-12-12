/**
 * 她翻工具柜（toolbox list）时，每样本事后面附上贴着的那张纸条。
 * 称呼走 persona，不写死；测试里用临时 DSH_HOME，避免碰真实配置。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
process.env.DSH_HOME = join(HERE, '.tmp-toolkit-paper')

const { herToolAction } = await import('../lib/toolkit.js')

test('toolbox list 每样本事附上对应纸条，内容来自 paper 池、不串台', async () => {
  const res = await herToolAction('list', '', {})
  assert.equal(res.ok, true)
  assert.match(res.text, /贴着的一张纸条/u)
  // cook 那张的开头是"灶"相关；at_desk 那张提到屏幕/哥哥 —— 各归各的
  assert.match(res.text, /贴着的一张纸条：.*(锅|灶|火)/mu)
})

test('翻工具柜的纸条称呼走配置：定制版是哥哥，换称呼也跟着变', async () => {
  const withBrother = await herToolAction('list', '', { callUser: '哥哥' })
  const withDear = await herToolAction('list', '', { callUser: '亲爱的' })
  // at_desk 那张带 {{partner}}：两种称呼下文案应不同，且都不留占位符
  assert.ok(!withBrother.text.includes('{{partner}}'))
  assert.ok(!withDear.text.includes('{{partner}}'))
  assert.notEqual(withBrother.text, withDear.text)
})

test('list 不再把整段常驻纸条清单重复塞进来', async () => {
  const res = await herToolAction('list', '', {})
  assert.doesNotMatch(res.text, /【屋里贴着的纸条】/u)
})
