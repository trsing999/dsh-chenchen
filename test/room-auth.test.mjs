import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-auth-'))
process.env.DSH_HOME = HOME

const { __test__ } = await import('../lib/roomview.js')
const { crossSite, panelRequest, guardDangerous } = __test__
const { writeSayBridge } = await import('../lib/imsay.js')

const PORT = 9157
writeSayBridge(PORT)
const TOKEN = JSON.parse(readFileSync(join(HOME, 'chenchen.say.json'), 'utf8')).token

const req = (origin, token, panel) => ({
  headers: {
    ...(origin ? { origin } : {}),
    ...(token ? { 'x-dsh-world-token': token } : {}),
    ...(panel ? { 'x-dsh-panel': '1' } : {}),
  },
})

test('外站来源一律挡掉', () => {
  assert.equal(crossSite(req('https://evil.example'), PORT), true)
  assert.equal(crossSite(req('http://127.0.0.1.evil.example'), PORT), true)
  assert.equal(guardDangerous(req('https://evil.example'), PORT).error, '来源不对')
})

test('本机别的端口不再算自己人（同一个机器上的另一个本地应用）', () => {
  assert.equal(crossSite(req('http://127.0.0.1:8080'), PORT), true)
  assert.equal(panelRequest(req('http://127.0.0.1:8080'), PORT), false)
  assert.equal(guardDangerous(req('http://127.0.0.1:8080'), PORT).error, '来源不对')
})

test('面板自己发的（同端口）照旧放行，不用带令牌', () => {
  assert.equal(crossSite(req(`http://127.0.0.1:${PORT}`), PORT), false)
  assert.equal(panelRequest(req(`http://127.0.0.1:${PORT}`), PORT), true)
  assert.equal(guardDangerous(req(`http://127.0.0.1:${PORT}`), PORT), null)
  assert.equal(guardDangerous(req('dsh-app://app'), PORT), null)
})

test('不带 origin 的脚本要带令牌才让真删东西', () => {
  assert.equal(guardDangerous(req(''), PORT).error, '令牌不对')
  assert.equal(guardDangerous(req('', TOKEN), PORT), null)
  assert.equal(guardDangerous(req('', 'wrong'), PORT).error, '令牌不对')
})

test('端口没认出来时退回老口径，别把面板挡在外面', () => {
  assert.equal(panelRequest(req('http://127.0.0.1:1234'), 0), true)
  assert.equal(guardDangerous(req('http://127.0.0.1:1234'), 0), null)
})

test('面板身份头：Origin 被代理丢掉也认得出是自己人，不用令牌', () => {
  // 改名那个老毛病：相对路径经宿主代理，Origin 没了，又被当成外部脚本索要令牌。
  assert.equal(panelRequest(req('', '', true), PORT), true)
  assert.equal(guardDangerous(req('', '', true), PORT), null)
  // 带身份头也不能越过跨站那道闸——外站伪造不出这个头，但万一带了仍要挡。
  assert.equal(guardDangerous(req('https://evil.example', '', true), PORT).error, '来源不对')
})

test('没有身份头、没有 origin 的脚本仍要令牌，安全边界不松', () => {
  assert.equal(guardDangerous(req('', '', false), PORT).error, '令牌不对')
  assert.equal(guardDangerous(req('', 'wrong', false), PORT).error, '令牌不对')
  assert.equal(guardDangerous(req('', TOKEN, false), PORT), null)
})
