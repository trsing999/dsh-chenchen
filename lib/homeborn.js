/**
 * 建家会话 + 重连第一句。
 *
 * 缘由：2026-12-05 chenchen 全权接管 dsh-world 后，把生活线、到点唤醒都搬了过来，
 * 唯独漏了「建家会话 + 写 greeting=arrival」这一环——那原本是 dsh-world 的 home.open()
 * 在启动时做的。于是重开清空 life.json 后，没有任何东西去建新会话、写第一句，
 * 面板上「重启后会重新建家、重新开口」就成了空话：life.json 一直停在 {"version":1}。
 *
 * 这里补上那一环。用 DSH 本体的会话服务（sessionController.create），不依赖 dsh-world。
 *
 * 约束：
 * - 只在 life.json 是空骨架（没有 homeSessionId）时建，幂等；已有家会话绝不重复建。
 * - 调用方（ctx）拿不到会话服务时安静跳过，不连累插件加载。
 * - 建完写回 homeSessionId + greeting=arrival，wake 那路自然递出「我到了」。
 * - 标题、称呼走 conf（homeTitle），不写死名字；agentPreset 走配置，默认 standard。
 */

import { appendFileSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { readLifeState, writeLifeState } from './life.js'
import { homeTitle } from './name.js'
import { dshHome } from './tools.js'

/**
 * 房间是软链（worlds/<id>/room → soulmate/plugin-sessions/房间）。宿主按工作区的
 * 真实路径存会话，dsh-world 当年用 canonicalPath 跟随软链再建家。少了这一步，
 * 会话就落进软链路径的目录，跟「家」工作区对不上——同一个屋子两套会话身份。
 * 建家前一律解析成真实路径，跟重开的 sessionDirOfRoom 也保持一致。
 */
function canonicalRoom(room) {
  if (!room) return room
  try { return realpathSync.native(room) } catch { return room }
}

/** 建家的失败要留痕：之前静默跳过，重开后什么也没发生还没人知道为什么。 */
function logHome(message) {
  try {
    appendFileSync(join(dshHome(), 'chenchen.log'), `${new Date().toISOString()} [homeborn] ${message}\n`, 'utf8')
  } catch { /* 写不了日志也不能连累插件 */ }
}

/** 重开后 life.json 只留 {"version":1}——这状态就是要建家的信号。 */
export function needsHome(state) {
  return !state || !state.homeSessionId || !String(state.homeSessionId).trim()
}

/**
 * 多渠道拿宿主服务。这个宿主上直接读未注入的属性会抛（dsh-world 原话），
 * 而且 chenchen 实测 ctx.inject 的回调也不一定触发——所以 get / reflect / root / 直读都试，
 * 哪个拿到算哪个。面板挂 webServer 早就是这么做的，这里照搬。
 */
function serviceOf(ctx, name) {
  if (!ctx) return undefined
  const tries = [
    () => ctx.get?.(name),
    () => ctx.reflect?.get?.(name),
    () => ctx.root?.get?.(name),
    () => ctx.root?.[name],
    () => ctx[name],
  ]
  for (const get of tries) {
    try {
      const svc = get()
      if (svc) return svc
    } catch { /* 未注入的属性访问会抛，换下一条路 */ }
  }
  return undefined
}

/** 拿 DSH 的会话控制器：本体的服务，dsh-world 关掉也还在。 */
function sessionControllerOf(ctx) {
  const svc = serviceOf(ctx, 'sessionController')
  return svc && typeof svc.create === 'function' ? svc : undefined
}

/**
 * 工作区是可选的：拿到就带上 workspaceId，拿不到就只用 cwd，照样能建会话。
 * registry.create 在宿主里是 async（dsh-world 也是 await 它）——同步调用会拿到 Promise，
 * ws.id 是 undefined，会话就不会登记进「家」工作区，于是 cwd 对了、工作区却是空的。
 *
 * 借鉴 dsh-world/lib/life/home.js 的做法：create 只保证工作区存在、拿到 id，
 * 「会话进这个工作区」要靠活实体的 attachSession 显式登记。宿主 create 只传 workspaceId
 * 并不自动挂进去——这正是新会话落到「未分组」的原因。create 返回的有时只是 {id} 视图，
 * 所以和 soulmate 的 chat-home-workspace 一样，回查 list 换回带 attachSession 的真身。
 */
async function workspaceOf(ctx, roomDir, title) {
  try {
    const registry = serviceOf(ctx, 'workspaceRegistry')
    if (!registry || typeof registry.create !== 'function') return undefined
    const list = () => {
      const all = typeof registry.list === 'function' ? registry.list() : []
      return Array.isArray(all) ? all : []
    }
    let ws = list().find((w) => canonicalRoom(String(w?.path || '')) === roomDir)
      || list().find((w) => String(w?.title || '').trim() === title)
    if (!ws) {
      const made = await registry.create(roomDir, title)
      ws = made && made.id ? made : (made?.workspace || made)
    }
    if (!ws || !ws.id) return undefined
    if (typeof ws.attachSession !== 'function' || !Array.isArray(ws.sessionIds)) {
      ws = list().find((w) => String(w?.id) === String(ws.id)) || ws
    }
    return ws
  } catch {
    return undefined
  }
}

/** 把已建的会话挂进工作区。幂等：已在列表里就不重复 attach。 */
async function attachSession(ws, sessionId) {
  if (!ws || !sessionId || typeof ws.attachSession !== 'function') return false
  try {
    const members = Array.isArray(ws.sessionIds) ? ws.sessionIds.map(String) : []
    if (members.includes(String(sessionId))) return true
    await ws.attachSession(String(sessionId))
    return true
  } catch {
    return false
  }
}

/**
 * 确保她的家会话存在。返回 { ok, reason, sessionId }。
 * 纯判定 + 落盘，不直接递话——递话交给 wake 读 greeting 那条路。
 */
export async function ensureHome(ctx, conf = {}, now = new Date()) {
  const state = readLifeState(conf)
  if (!needsHome(state)) return { ok: false, reason: 'already', sessionId: state.homeSessionId }

  const ctrl = sessionControllerOf(ctx)
  if (!ctrl) return { ok: false, reason: 'no-controller' }

  const requested = String(conf.room || '').trim()
  if (!requested || !existsSync(requested)) return { ok: false, reason: 'no-room' }
  // 跟随软链：会话要建在「家」工作区注册的真实路径上，不另起一套。
  const roomDir = canonicalRoom(requested)

  const title = conf.homeTitle || homeTitle(conf)
  const preset = typeof conf.agentPreset === 'string' && conf.agentPreset.trim() ? conf.agentPreset.trim() : 'standard'
  const ws = await workspaceOf(ctx, roomDir, title)
  const workspaceId = ws && ws.id ? ws.id : undefined

  let sessionId
  try {
    const made = await ctrl.create({
      ...(workspaceId ? { workspaceId } : { cwd: roomDir }),
      agentPreset: preset,
    })
    sessionId = made && (made.sessionId || made.id)
  } catch {
    return { ok: false, reason: 'create-failed' }
  }
  if (!sessionId) return { ok: false, reason: 'no-session-id' }

  // create 只带了 workspaceId，宿主不会自动把会话挂进工作区（实测落在「未分组」）。
  // world home.js 建完会检查 workspace.sessionIds 并 attachSession——照搬这一步。
  const attached = await attachSession(ws, sessionId)
  if (!attached) logHome(`家会话 ${sessionId} 没能挂进工作区 ${workspaceId || '(无)'}，界面可能落在「未分组」`)

  // 标题是宿主按第一条 prompt 自动改的，这里先改一次，第一轮结束还会再改。
  try {
    if (typeof ctrl.rename === 'function') await ctrl.rename({ sessionId, title })
  } catch { /* 改不成不影响家会话本身 */ }

  // 写回顺序：先 greeting 再 homeSessionId 一起写。wake 读到 greeting.at<=now 才会递。
  const fresh = readLifeState(conf)
  if (!needsHome(fresh)) {
    // 别的路（world 万一还在、或 IM 桥）已经把家建好了：丢弃我们这个多余的会话，不覆盖。
    try { if (typeof ctrl.dispose === 'function') await ctrl.dispose(sessionId) } catch { /* ignore */ }
    return { ok: false, reason: 'already', sessionId: fresh.homeSessionId }
  }
  const written = writeLifeState(conf, {
    ...fresh,
    homeSessionId: String(sessionId),
    greeting: { at: now.toISOString(), kind: 'arrival' },
  })
  if (!written) return { ok: false, reason: 'write-failed', sessionId }

  return { ok: true, sessionId: String(sessionId) }
}

/**
 * 挂进插件加载流程。用 ctx.effect 起异步建家：不阻塞 apply，也不会被当成清理函数误清。
 */
export function installHomeBorn(ctx, conf) {
  let attempts = 0
  let waiting = false
  let settled = false
  let lastReason = ''

  const run = async () => {
    if (settled || waiting) return
    let result
    try {
      result = await ensureHome(ctx, conf, new Date())
    } catch (error) {
      lastReason = error instanceof Error ? error.message : String(error)
      result = { ok: false, reason: 'threw' }
    }
    if (result.ok) {
      settled = true
      logHome(`建了新家会话 ${result.sessionId}，写回 homeSessionId + greeting=arrival`)
      try { ctx.logger?.info?.('[dsh-chenchen] 重开后建了新家会话，她会开口说第一句') } catch { /* 日志不是必须 */ }
      return
    }
    if (result.reason === 'already') {
      settled = true
      return
    }
    lastReason = result.reason
    // 房间不存在是配置问题，等也没用；其余（服务没就绪、建失败）值得再试——
    // 宿主的服务常在插件加载后才挂上，一次拿不到就放弃正是上次什么都没发生的原因。
    if (result.reason === 'no-room') {
      settled = true
      logHome(`没建家：房间不可用（${conf.room || '未配置'}）`)
      return
    }
    attempts += 1
    if (attempts >= 60) {
      settled = true
      logHome(`没建家：等了 60 次仍是 ${lastReason}，放弃（重载 DSH 可再试）`)
      return
    }
    waiting = true
    const timer = setTimeout(() => { waiting = false; void run() }, attempts < 15 ? 200 : 1000)
    timer.unref?.()
  }

  const kick = () => { void run() }
  // inject 先试一次（这宿主上不一定触发，不靠它），再立即跑一轮 + 有界轮询兜底——
  // 跟面板挂 webServer 的做法一致，谁先拿到服务算谁。
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['sessionController'], kick)
  } catch { /* inject 不保证触发 */ }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(kick, 'dsh-chenchen: homeborn')
    else kick()
  } catch { kick() }
  return kick
}

export const __test__ = { needsHome, ensureHome, sessionControllerOf, workspaceOf, attachSession }
