// 2026-12-11：/w/<world> 前缀下跨世界写的白名单。
// 只挡「写到别人/全局」的；「只写她自己房间」的（本子/抽屉/人设底稿）放行。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-world-write-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })
// 妹妹世界要存在，路由才会把 roomRoot 指过去。
const MEI = join(HOME, 'worlds', 'meimei', 'room')
mkdirSync(join(MEI, '抽屉'), { recursive: true })
mkdirSync(join(MEI, '书架'), { recursive: true })
const DEFAULT = join(HOME, 'worlds', 'default', 'room')
mkdirSync(DEFAULT, { recursive: true })

const { mountRoomView } = await import('../lib/roomview.js')
let handler = null
mountRoomView({ register({ handler: h }) { handler = h } }, DEFAULT, {}, {})
assert.ok(handler, '挂上了 handler')

function call(path, method = 'GET', body = '') {
  return new Promise((resolve) => {
    const req = {
      url: path, method,
      headers: { 'x-dsh-panel': '1' },
      socket: { localPort: 12345 },
      on(ev, cb) { if (ev === 'data') { cb(Buffer.from(body)); } if (ev === 'end') cb() },
    }
    const res = {
      statusCode: 0, headers: {},
      writeHead(s) { this.statusCode = s },
      setHeader() {},
      end(b) { resolve({ status: this.statusCode, body: String(b || '') }) },
    }
    Promise.resolve(handler(req, res, () => resolve({ status: 'next', body: '' })))
      .catch((e) => resolve({ status: 'throw', body: String(e) }))
  })
}
const W = '/dsh-chenchen/room-view/w/meimei'

test('写她自己房间的本子：放行，且真落到妹妹房间', async () => {
  const r = await call(W + '/api/create', 'POST', JSON.stringify({ name: '新本子.md', head: {}, body: '试写一句' }))
  assert.equal(r.status, 200, JSON.stringify(r))
  assert.ok(existsSync(join(MEI, '新本子.md')), '文件写进妹妹房间了')
  assert.ok(!existsSync(join(DEFAULT, '新本子.md')), '没写进姐姐房间')
})

test('写她自己房间的抽屉：放行', async () => {
  writeFileSync(join(MEI, '抽屉', '清单.md'), '原来的', 'utf8')
  const r = await call(W + '/api/drawer', 'POST', JSON.stringify({ f: '抽屉/清单.md', text: '改成妹妹的' }))
  assert.equal(r.status, 200, JSON.stringify(r))
  assert.match(readFileSync(join(MEI, '抽屉', '清单.md'), 'utf8'), /改成妹妹的/)
})

test('会碰姐姐全局配置的写仍被挡', async () => {
  for (const path of ['/api/push', '/api/routine', '/api/name', '/api/persona', '/api/chat', '/api/bili', '/api/toolkit', '/api/neighbor', '/api/requests/decide', '/api/plan']) {
    const r = await call(W + path, 'POST', '{}')
    assert.equal(r.status, 403, `${path} 该被挡：${JSON.stringify(r)}`)
  }
})

test('人设底稿只写妹妹那份，不碰姐姐全局 json', async () => {
  const mine = join(HOME, 'worlds', 'meimei', 'persona.md')
  writeFileSync(mine, '## 名字\n妹妹\n', 'utf8')
  const globalJson = join(HOME, 'chenchen.persona.json')
  writeFileSync(globalJson, JSON.stringify({ body: '姐姐的' }), 'utf8')
  const r = await call(W + '/api/identity', 'POST', JSON.stringify({ which: 'base', text: '## 名字\n妹妹\n## 性格\n直' }))
  assert.equal(r.status, 200, JSON.stringify(r))
  assert.match(readFileSync(mine, 'utf8'), /性格/, '妹妹底稿改了')
  assert.match(readFileSync(globalJson, 'utf8'), /姐姐的/, '全局 json 没被碰')
})

test('人设的 promptPush / panel 在跨世界下被挡（那是姐姐那份）', async () => {
  const r1 = await call(W + '/api/identity', 'POST', '{"promptPush":false}')
  assert.equal(r1.status, 403, JSON.stringify(r1))
  const r2 = await call(W + '/api/identity', 'POST', '{"which":"panel","text":"x"}')
  assert.equal(r2.status, 403, JSON.stringify(r2))
})

test('跨世界重开三件套放行确认词校验（不再被只读 403 挡在门外）', async () => {
  for (const path of ['reset', 'restore', 'delete']) {
    const r = await call(`${W}/api/world/${path}`, 'POST', '{"word":"wrong"}')
    assert.notEqual(r.status, 403, `${path} 不该被只读 403 挡掉：${JSON.stringify(r)}`)
    assert.equal(r.status, 400, `${path} 该走到确认词校验：${JSON.stringify(r)}`)
  }
})

test('主世界（无 /w/ 前缀）的普通写不受影响', async () => {
  const r = await call('/dsh-chenchen/room-view/api/save', 'POST', '{}')
  assert.notEqual(r.status, 403, JSON.stringify(r))
})
