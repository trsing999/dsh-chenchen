// 重开后建家会话：补上 dsh-world 被摘掉时漏的那环，兑现「重启后重新开口」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-homeborn-'))
const saved = process.env.DSH_HOME
process.env.DSH_HOME = HOME
process.on('exit', () => {
  if (saved === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = saved
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})

const { needsHome, ensureHome, __test__: t } = await import('../lib/homeborn.js')
const { readLifeState, writeLifeState } = await import('../lib/life.js')

const WORLD = join(HOME, 'worlds', 'test')
const ROOM = join(WORLD, 'room')
mkdirSync(ROOM, { recursive: true })
const CONF = { world: 'test', room: ROOM, homeTitle: '小家的家', agentPreset: 'custom-preset' }
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

function fakeCtx({ create = true } = {}) {
  const calls = { create: [], rename: [], dispose: [], attach: [] }
  const ctrl = {
    create: async (arg) => { calls.create.push(arg); return create ? { sessionId: 'new-home-1' } : {} },
    rename: async (arg) => { calls.rename.push(arg) },
    dispose: async (id) => { calls.dispose.push(id) },
  }
  const ws = {
    id: 'ws-1', path: ROOM, title: '小家的家', sessionIds: [],
    attachSession: async (id) => { calls.attach.push(id); ws.sessionIds.push(id) },
  }
  const registry = {
    create: (path, title) => ws,
    list: () => [ws],
  }
  const ctx = { sessionController: ctrl, get: (key) => (key === 'workspaceRegistry' ? registry : undefined) }
  return { ctx, calls, ws }
}

test('needsHome：空骨架要建，已有家会话不建', () => {
  assert.equal(needsHome({ version: 1 }), true)
  assert.equal(needsHome({}), true)
  assert.equal(needsHome(undefined), true)
  assert.equal(needsHome({ homeSessionId: '  ' }), true)
  assert.equal(needsHome({ homeSessionId: 'old-home' }), false)
})

test('建家：空骨架 → 建会话 + 写回 homeSessionId 和 greeting=arrival，标题/预设走配置', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx, calls } = fakeCtx()
  const now = new Date('2026-12-09T14:00:00Z')
  const out = await ensureHome(ctx, CONF, now)
  assert.equal(out.ok, true)
  assert.equal(out.sessionId, 'new-home-1')
  assert.equal(calls.create.length, 1, '只建一次')
  assert.equal(calls.create[0].workspaceId, 'ws-1', '拿到工作区就带 workspaceId')
  assert.equal(calls.create[0].cwd, undefined, '有 workspaceId 时不重复传 cwd')
  assert.equal(calls.create[0].agentPreset, 'custom-preset', '预设走配置，不写死')
  assert.deepEqual(calls.rename[0], { sessionId: 'new-home-1', title: '小家的家' })
  assert.deepEqual(calls.attach, ['new-home-1'], '建完把会话挂进工作区，不让界面落在「未分组」')

  const state = readLifeState(CONF)
  assert.equal(state.homeSessionId, 'new-home-1')
  assert.equal(state.greeting.kind, 'arrival')
  assert.equal(state.greeting.at, now.toISOString())
})

test('拿不到工作区也能建：退回 cwd，不因此失败', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx, calls } = fakeCtx()
  ctx.get = () => undefined
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.ok, true)
  assert.equal(calls.create[0].cwd, ROOM)
  assert.equal(calls.create[0].workspaceId, undefined)
})

test('幂等：已有家会话不再建，也不动 greeting', async () => {
  writeLifeState(CONF, { version: 1, homeSessionId: 'kept-home', greeting: { at: 'old', kind: 'return' } })
  const { ctx, calls } = fakeCtx()
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.ok, false)
  assert.equal(out.reason, 'already')
  assert.equal(calls.create.length, 0, '一次都不建')
  const state = readLifeState(CONF)
  assert.equal(state.homeSessionId, 'kept-home')
  assert.equal(state.greeting.kind, 'return', '原来的 greeting 保留')
})

test('没会话服务 / 没房间 / 建失败：安静跳过，不写坏状态', async () => {
  writeLifeState(CONF, { version: 1 })
  assert.equal((await ensureHome({}, CONF)).reason, 'no-controller', '没 ctx 不建')
  assert.equal((await ensureHome({ get: () => undefined }, CONF)).reason, 'no-controller', '没会话服务不建')
  assert.equal((await ensureHome({ sessionController: { create: async () => ({}) } }, CONF)).reason, 'no-session-id', '建了没 id 也不写状态')
  const noRoom = await ensureHome(fakeCtx().ctx, { ...CONF, room: join(HOME, '不存在') })
  assert.equal(noRoom.reason, 'no-room')
  assert.equal((await ensureHome(fakeCtx({ create: false }).ctx, CONF)).reason, 'no-session-id')
  assert.deepEqual(readLifeState(CONF), { version: 1 }, '没建成时不留半成品')
})

test('真实宿主路径：控制器从 ctx.get 拿，不靠直读属性（未注入的直读会抛）', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx: fake, calls } = fakeCtx()
  const ctrl = fake.sessionController
  // 模拟 Cordis：ctx.sessionController 直读抛错，只有 ctx.get 给得出来。
  const ctx = {
    get: (key) => key === 'sessionController' ? ctrl : (key === 'workspaceRegistry' ? { create: () => ({ id: 'ws-2' }) } : undefined),
    get sessionController() { throw new Error('cordis: service not injected') },
  }
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.ok, true, 'get 拿得到控制器就能建')
  assert.equal(calls.create.length, 1)
  assert.equal(calls.create[0].workspaceId, 'ws-2', '工作区也从 get 拿')
})

test('工作区服务是异步的：await 后才拿得到 id，会话才登记进「家」', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx, calls } = fakeCtx()
  ctx.get = (key) => key === 'workspaceRegistry'
    ? { create: async () => ({ id: 'async-ws-1' }) } // 宿主真实行为：promise
    : (key === 'sessionController' ? ctx.sessionController : undefined)
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.ok, true)
  assert.equal(calls.create[0].workspaceId, 'async-ws-1', 'await 后拿到 id，不能再是 undefined')
})

test('create 只回 {id} 视图时：回查 list 换回带 attachSession 的真身，会话才真正进「家」', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx, calls } = fakeCtx()
  const live = {
    id: 'ws-view-only', path: ROOM, title: '小家的家', sessionIds: [],
    attachSession: async (id) => { calls.attach.push(id); live.sessionIds.push(id) },
  }
  ctx.get = (key) => key === 'workspaceRegistry'
    ? { create: async () => ({ id: 'ws-view-only' }), list: () => [live] }
    : (key === 'sessionController' ? ctx.sessionController : undefined)
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.ok, true)
  assert.equal(calls.create[0].workspaceId, 'ws-view-only')
  assert.deepEqual(calls.attach, ['new-home-1'], '只给 id 的视图不够，要 attachSession 才不会落到「未分组」')
})

test('软链路径要解析成真实房间：会话落在「家」工作区注册的路径，不另起一套', async () => {
  writeLifeState(CONF, { version: 1 })
  // 造一个软链：link → ROOM（真实房间），传 link 进去，应该按 ROOM 建。
  const { symlinkSync } = await import('node:fs')
  const link = join(HOME, 'room-link')
  try { symlinkSync(ROOM, link, 'junction') } catch { return } // 平台不给建就跳过这条
  const { ctx, calls } = fakeCtx()
  ctx.get = () => undefined // 没工作区服务，只能靠 cwd —— 更要验它解析对没有
  const out = await ensureHome(ctx, { ...CONF, room: link }, new Date())
  assert.equal(out.ok, true)
  const used = calls.create[0].cwd
  assert.equal(used, ROOM, '传软链进来，建会话用的必须是 realpath 后的真实房间')
})

test('并发兜底：建会话期间别处先建好了家，丢掉多余的会话不覆盖', async () => {
  writeLifeState(CONF, { version: 1 })
  const { ctx, calls } = fakeCtx()
  const ctrl = ctx.sessionController
  ctrl.create = async () => {
    writeLifeState(CONF, { version: 1, homeSessionId: 'other-built', greeting: { at: 'x', kind: 'arrival' } })
    return { sessionId: 'mine-extra' }
  }
  const out = await ensureHome(ctx, CONF, new Date())
  assert.equal(out.reason, 'already')
  assert.deepEqual(calls.dispose, ['mine-extra'], '多余的会话作废')
  assert.equal(readLifeState(CONF).homeSessionId, 'other-built', '不覆盖别处建好的家')
})
