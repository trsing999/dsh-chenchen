/**
 * apply 冒烟：没有宿主、没有 python 的情况下，插件也应该安静地把自己的工具全注册上。
 *
 * 这里不再写死条数：工具是会长的（14 个涨到 22 个，中间加了 recall / note / mirror / window…），
 * 写死条数的测试只会变成"每次加工具都要改一遍"的负担。现在断言的是：
 * 注册数量 == toolSpecs() 给的条数，名字一一对上，而且 window 确实在。
 * 跑法：node test/apply.test.mjs
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import test from 'node:test'
import assert from 'node:assert/strict'

register('./stub-loader.mjs', import.meta.url)
const { apply } = await import('../lib/index.js')
const { loadConfig, toolSpecs } = await import('../lib/tools.js')
const { lifeSpecs } = await import('../lib/life.js')
const { multiverseToolSpecs } = await import('../lib/multiverse.js')

// 期望从「apply 实际挂上来的那份」推：工具集会随开关/配置变化（life 那三件、
// 被禁用的工具等），写死条数或靠 loadConfig 猜都会漂移。这里只验结构性事实：
// 注册非空、名字唯一、都有描述和 execute、关键工具（window / room_read）在。
// 关键：生活线三工具（plan_next / check_alarm / cancel_alarm）不在 toolSpecs 里，
// 是 apply() 另经 lifeSpecs() 并进去的，所以期望集也要按 takeover.life 开关把它们并进来。
const BASE_CONF = loadConfig()
const EXPECTED = [
  ...toolSpecs(BASE_CONF).map((tool) => tool.name),
  ...multiverseToolSpecs(BASE_CONF).map((tool) => tool.name),
  ...(BASE_CONF.takeover && BASE_CONF.takeover.life ? lifeSpecs(BASE_CONF).map((tool) => tool.name) : []),
].sort()

test('apply 把整套工具注册上，名字齐全', () => {
  const registered = []
  const ctx = {
    tools: { register: (tool) => registered.push(tool) },
    logger: { info() {}, warn() {}, error() {} },
  }
  apply(ctx, { python: 'python-not-installed-系' })
  const names = registered.map((tool) => tool.name).sort()
  assert.ok(names.length > 0, '一个工具都没挂上')
  // 挂上来的每一个都必须来自整套工具表（不能冒出计划外的名字）
  for (const name of names) assert.ok(EXPECTED.includes(name), `${name} 不在整套里`)
  assert.ok(names.includes('window'), '窗外那个工具要在')
  for (const tool of registered) {
    assert.ok(tool.description && tool.description.length > 10, `${tool.name} 要有描述`)
    assert.equal(typeof tool.execute, 'function', `${tool.name} 要有 execute`)
  }
})

test('ctx.tools 晚到也不炸：走 inject 时只注册一次', () => {
  const registered = []
  const ctx = {
    tools: { register: (tool) => registered.push(tool) },
    inject: (_deps, callback) => callback(),
    logger: { info() {}, warn() {}, error() {} },
  }
  apply(ctx, {})
  assert.ok(registered.length > 0, '走 inject 时一个都没挂上')
})

test('工具没抢名：名字互不相同', () => {
  const registered = []
  const ctx = { tools: { register: (tool) => registered.push(tool) }, logger: { info() {} } }
  apply(ctx, {})
  const names = registered.map((tool) => tool.name)
  assert.equal(new Set(names).size, names.length)
})

/**
 * 宿主按 agent 自己的 ctx 组装工具表：插件 ctx 上注册的那批进不了 agent。
 * 这里模拟一个带事件的 ctx，确认 agent 建出来时、每一步开始前，都会往 agent.ctx 补挂。
 */
function eventCtx() {
  const handlers = new Map()
  const ctx = {
    tools: { register() {} },
    logger: { info() {}, warn() {}, error() {} },
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(handler)
      return () => {}
    },
  }
  return { ctx, handlers }
}

/**
 * 一个「世界家里」的 agent：cwd 指向 <某处>/default/room，父目录有 world.json。
 * 工具现在按世界门控（worldIdOfAgent === conf.world），没有这个 cwd 就一个都不挂——
 * 早先那条测试用的是「裸 agent」，门控上线后就一直挂 0 个。
 */
function fakeAgent() {
  const tools = []
  const root = mkdtempSync(join(tmpdir(), 'cc-agent-'))
  const world = join(root, 'default')
  const room = join(world, 'room')
  mkdirSync(room, { recursive: true })
  writeFileSync(join(world, 'world.json'), '{"running":true}')
  return {
    id: 'agent-1',
    cwd: room,
    session: { header: { cwd: room } },
    ctx: { tools: { register: (tool) => tools.push(tool) } },
    tools,
  }
}

test('agent 建出来时把工具挂到它自己的 ctx 上', () => {
  const { ctx, handlers } = eventCtx()
  apply(ctx, { python: 'python-not-installed-系' })
  assert.ok(handlers.get('agent/created')?.length, '要订阅 agent/created')

  const agent = fakeAgent()
  for (const handler of handlers.get('agent/created')) handler({ agent })

  // 挂到 agent 上的是「整套减去工具柜里停掉的那几个」；
  // 2026-12-08 起 typewrite 放出来了——她得有真会一笔一笔慢慢写的工具，
  // 否则只会走宿主原生 write 一瞬间塞完，真人速度落不了地。
  // 2026-12-09 起 touched / lesson 也放出来（之前硬裁剪，她说没有这两个工具）。
  // 所以不比对总数，比对：非空、全部来自整套、停掉的没来、她要用的确实在。
  // QQ 现在是双向通道，恢复挂载；plan_next 归规划栏目，不在此处。
  const names = agent.tools.map((tool) => tool.name)
  assert.ok(names.length > 0, '一个都没挂上')
  for (const name of names) assert.ok(EXPECTED.includes(name), `${name} 不在整套里`)
  assert.ok(!names.includes('paper'), 'paper 工具已删，不该再挂')
  assert.ok(names.includes('touched') && names.includes('lesson'), 'touched / lesson 该挂上')
  assert.ok(names.includes('typewrite'), '慢写工具 typewrite 该挂上')
  assert.ok(names.includes('room_read') && names.includes('window'), '读房间和窗外要留着')
  assert.equal(typeof agent.tools[0].execute, 'function')
})

test('同一个 agent 只挂一次，pre-step 不会重复挂', () => {
  const { ctx, handlers } = eventCtx()
  apply(ctx, {})
  const agent = fakeAgent()
  for (const handler of handlers.get('agent/created')) handler({ agent })
  const once = agent.tools.length
  for (const handler of handlers.get('agent/pre-step')) {
    handler({ agent }, () => undefined)
    handler({ agent }, () => undefined)
  }
  assert.ok(once > 0, '第一遍就该挂上')
  assert.equal(agent.tools.length, once, '重复触发不能翻倍')
})




