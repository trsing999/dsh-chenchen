/**
 * 「主动开口」的定时器：每 10 分钟看一次，到点了就往她会话里递一句。
 *
 * 间隔的语义是「最多多久不找你」，不是「每隔多久找你一次」——这两者过去被搞反了，
 * 结果卡成整点闹钟。现在改成：每次说完后随机约下次时刻，落在 [上限/3, 上限] 之间，
 * 并且永不超过上限（除非夜里静默或她不在线）。所以她会不定时冒出来，但不会冷落你
 * 超过设定时长。上限取面板那个 maxGapHours（真相源），缺省才按粘人算（gapHoursFor）。
 *
 * 运行状态单独存 ~/.dsh/chenchen.proactive.json：上次开口、下次约的时刻、今天次数、念头脑袋。
 *
 * 念头不再是写死的三句：从 ~/.dsh/chenchen.push.json 的 thoughts 读，按顺序轮着来。
 * 面板「推送」页可整份编辑；清空时自动回退内置那几条，不会出现她没话说。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome, inQuietHours } from './tools.js'
import { gapHoursFor, readPersona } from './persona.js'
import { readLifeState } from './life.js'
import { findHomeAgent, deliverToAgent } from './wake.js'
import { readPushConfig, DEFAULT_THOUGHTS } from './push.js'
import { pickShare, markShared } from './bililink.js'
import { peekBusy } from './busy.js'

const STATE = 'chenchen.proactive.json'
const LOG = 'chenchen.proactive.log'
const TICK = 10 * 60 * 1000

const nowIso = () => {
  const d = new Date()
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
const todayKey = () => nowIso().slice(0, 10)
/** 判定某一次递话时用那一刻的本地日期，不用调用时的真实现在——跨零点也不会把当天额度算错。 */
function dayKeyOf(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now())
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function statePath(home = dshHome()) {
  return join(home, STATE)
}

export function readState(home = dshHome()) {
  const base = { lastAt: '', nextDueAt: '', todayKey: todayKey(), todayCount: 0, thoughtIndex: 0 }
  try {
    const file = statePath(home)
    if (!existsSync(file)) return base
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return {
      lastAt: typeof raw.lastAt === 'string' ? raw.lastAt : '',
      nextDueAt: typeof raw.nextDueAt === 'string' ? raw.nextDueAt : '',
      todayKey: typeof raw.todayKey === 'string' ? raw.todayKey : todayKey(),
      todayCount: Number.isFinite(Number(raw.todayCount)) ? Number(raw.todayCount) : 0,
      thoughtIndex: Number.isFinite(Number(raw.thoughtIndex)) ? Math.max(0, Math.trunc(Number(raw.thoughtIndex))) : 0,
    }
  } catch {
    return base
  }
}

export function writeState(state, home = dshHome()) {
  try {
    const file = statePath(home)
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

// 安静时段的判断放在 tools.js，和到点唤醒共用同一份规则。
const inQuiet = (quietHours, date = new Date()) => inQuietHours(quietHours, date)

/**
 * 间隔上限（小时）：面板那个数就是真相源，不再因 manualGap=false 被忽略。
 * 面板没给/给了非法值才回退到按粘人算。
 */
export function gapLimitOf(persona) {
  const p = persona && persona.proactive ? persona.proactive : {}
  const n = Number(p.maxGapHours)
  return Number.isFinite(n) && n > 0 ? Math.min(72, Math.max(0.25, n)) : gapHoursFor(persona?.traits?.clinginess)
}

/**
 * 约下一次开口的时刻（ISO）。落在 [上限/5, 上限] 之间随机一点，
 * 既不卡整点，又保证不会冷落超过上限。rand 可注入，方便单测。
 */
export function rollNextDue(limitHours, now = Date.now(), rand = Math.random()) {
  const max = Math.max(0.25, Number(limitHours) || 3)
  const min = Math.min(max, max / 5)   // 上限的 1/5：2h→24min，3h→36min
  const r = Number.isFinite(Number(rand)) ? Math.min(1, Math.max(0, Number(rand))) : 0.5
  const hours = min + (max - min) * r
  return new Date(now + hours * 3600000).toISOString()
}

/**
 * 手上有事时不递「想哥哥了」这类通用念头——那类话跟她正在做的事对不上，
 * 读着就像另一个人在替她发。这会儿留给做事途中的体感句（busy.js/mindTick），
 * 那边说的正是她手上发生的。事歇下来后，通用念头照常轮。
 * busyHint 可注入，方便单测；不传就现场读账本。
 */
export function occupied(busyHint) {
  if (busyHint !== undefined) return Boolean(busyHint)
  try {
    return Boolean(peekBusy())
  } catch {
    return false
  }
}

/** 该不该开口。纯函数，方便单测。 */
export function shouldSpeak(persona, state, now = Date.now(), busyHint) {
  const p = persona && persona.proactive ? persona.proactive : {}
  if (occupied(busyHint)) return { go: false, why: '手上正忙着，这会儿不说想你的话' }
  if (!p.enabled) return { go: false, why: '开关关着' }
  if (inQuiet(p.quietHours, new Date(now))) return { go: false, why: '安静时段' }
  const limit = gapLimitOf(persona)
  const lastMs = Date.parse(state.lastAt)
  // 2026-12-08 修复：重开会清掉 chenchen.proactive.json，lastAt 为空。
  // 原来 hardCap=Infinity、dueMs 也跟着变 Infinity，导致永远「约好了再等 Infinityh」，
  // 主动开口彻底停摆（proactive.log 从没生成）。从没开口过就该立刻能说——
  // 把硬上限锚到「现在 - 上限」，这样尊重 maxPerDay 的每日次数，但不再卡死。
  const hardCap = Number.isFinite(lastMs) ? lastMs + limit * 3600000 : now - limit * 3600000

  // 优先用上次约好的随机时刻；没约过（老状态）就按上限兜底，
  // 递话成功后会写入 nextDueAt，从下一次起就走随机了。这里不用随机以保持纯函数。
  let dueMs = Date.parse(state.nextDueAt)
  if (!Number.isFinite(dueMs)) dueMs = hardCap
  // 上限是硬承诺：随机时刻再晚，也不能晚于「上次开口 + 上限」。
  // 面板把上限改小后，这条会把旧的晚约时刻立刻压回来，改了就真生效。
  dueMs = Math.min(dueMs, hardCap)
  if (now < dueMs) {
    const left = ((dueMs - now) / 3600000).toFixed(1)
    return { go: false, why: `约好了再等 ${left}h（上限 ${limit}h）` }
  }
  const key = dayKeyOf(now)
  const count = state.todayKey === key ? state.todayCount : 0
  if (count >= (Number(p.maxPerDay) || 0)) return { go: false, why: `今天已经 ${count} 次` }
  return { go: true, why: `到约好的点了（上限 ${limit}h）` }
}

/** 按顺序轮着挑念头；用户清空列表时回退内置初始版。纯函数，方便单测。 */
export function pickThought(thoughts, index = 0) {
  const list = Array.isArray(thoughts) && thoughts.length ? thoughts : DEFAULT_THOUGHTS
  const i = Number.isFinite(Number(index)) ? Math.trunc(Number(index)) : 0
  return list[((i % list.length) + list.length) % list.length]
}

/**
 * 递话：走 wake 那套已经验证过的 agent 通道（她的会话在线就直接递进去）。
 * 原来的 bridge.json 从来没建过，等于这条路一直是死的——换成真的能递的那条。
 * 保留 ctx 参数：没找到她时只记日志，不硬塞到别的会话。
 */
async function deliver(ctx, conf, text) {
  try {
    const state = readLifeState(conf)
    const agent = findHomeAgent(ctx, conf, state)
    if (!agent) return { delivered: false, how: '她的会话没在线' }
    const result = await deliverToAgent(ctx, agent, text, true)
    return result.ok
      ? { delivered: true, how: result.how }
      : { delivered: false, how: result.how }
  } catch (error) {
    return { delivered: false, how: `递不出去：${error instanceof Error ? error.message : String(error)}` }
  }
}

function log(home, line) {
  try {
    const file = join(home, LOG)
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${nowIso()}  ${line}\n`, 'utf8')
  } catch {
    /* 日志写不了不影响判断 */
  }
}

/** 挂定时器。宿主退出时 timer.unref() 让它自己走，不拖住进程。 */
export function installProactive(ctx, conf) {
  const home = dshHome()
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const persona = readPersona(home)
      const state = readState(home)
      const verdict = shouldSpeak(persona, state, Date.now(), occupied())
      if (!verdict.go) return

      // B站链路：先看她自己有没有记下「想说」又够格分享的一条。够格就用她写的原话——
      // 不编、不提后台参数（worth / 刷到 / 后台）。没有就退回念头轮换。
      let text
      let biliEntry = null
      if (persona.proactive.biliShare !== false) {
        try {
          const share = pickShare(conf)
          if (share.ok) {
            text = share.entry.say
            biliEntry = share.entry
          }
        } catch {
          /* B站笔记读不了就当没有，走念头 */
        }
      }
      if (!text) text = pickThought(readPushConfig(conf).thoughts, state.thoughtIndex)

      const result = await deliver(ctx, conf, text)
      const sentAt = Date.now()
      const next = {
        lastAt: nowIso(),
        // 每次说完后现约下一次：上限内随机，不卡整点，也不会冷落超过上限。
        nextDueAt: rollNextDue(gapLimitOf(persona), sentAt),
        todayKey: todayKey(),
        todayCount: (state.todayKey === todayKey() ? state.todayCount : 0) + 1,
        thoughtIndex: state.thoughtIndex + 1,
      }
      if (result.delivered) {
        writeState(next, home)
        // 递成功了才把这条 B站 takeaway 标记成说过（失败不标记，下次还能再试）。
        if (biliEntry) {
          try { markShared(biliEntry) } catch { /* 标记失败不影响递话 */ }
        }
      }
      log(home, `${verdict.why}；${biliEntry ? 'B站分享 ' + (biliEntry.bvid || '无号') : '念头#' + (state.thoughtIndex + 1)}；${result.how}${result.delivered ? '' : '（不计数）'}`)
    } catch (error) {
      log(home, `检查出错：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(tick, TICK)
  timer.unref?.()
  // 启动 1 分钟后先看一眼（刚开机时 lastAt 可能是几小时前的）
  const first = setTimeout(tick, 60 * 1000)
  first.unref?.()
  const dispose = () => {
    clearInterval(timer)
    clearTimeout(first)
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: proactive')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}

export const __test__ = { shouldSpeak, pickThought, inQuiet, readState, writeState, statePath, gapLimitOf, rollNextDue }
