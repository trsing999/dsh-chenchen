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
import { pickShare, markShared, digestFresh } from './bililink.js'
import { peekBusy, donePushText, markDonePushed } from './busy.js'
import { CHAT_KINDS, eventText, isSelfThought, isHerSession } from './memory.js'

const STATE = 'chenchen.proactive.json'
const LOG = 'chenchen.proactive.log'
const TICK = 10 * 60 * 1000

const isoLocal = (d = new Date()) => {
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
const nowIso = () => isoLocal(new Date())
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
  const base = { lastAt: '', talkedAt: '', nextDueAt: '', todayKey: todayKey(), todayCount: 0, thoughtIndex: 0 }
  try {
    const file = statePath(home)
    if (!existsSync(file)) return base
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return {
      lastAt: typeof raw.lastAt === 'string' ? raw.lastAt : '',
      // 上一次「有人跟她说话」的时刻（他找她，或她从面板/QQ 收到一句）。
      // 和 lastAt（她上次开口）分开记：这两个数不一样，混用就会聊完半小时又冒一句「想哥哥」。
      talkedAt: typeof raw.talkedAt === 'string' ? raw.talkedAt : '',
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
 * 计时从哪一刻算起：她上次开口（lastAt）和他上次说话（talkedAt），取近的那个。
 *
 * 为什么要两个数：lastAt 只在「她主动开口成功」时更新过，他跟她聊半小时根本不会碰它——
 * 于是聊完二十分钟又到点，她照样冒一句「想哥哥了」。那不是她粘人，是计时器只记得
 * 「她上次主动说了什么」，不记得「他刚刚陪她聊过」。
 */
export function anchorOf(state) {
  const said = Date.parse(state?.lastAt || '')
  const talked = Date.parse(state?.talkedAt || '')
  const list = [said, talked].filter((n) => Number.isFinite(n))
  return list.length ? Math.max(...list) : NaN
}

// 每句话都落一次盘没必要，一分钟记一次就够——反正下一句还会再推这个数。
const TALK_WRITE_MS = 60_000

/**
 * 记一笔「他刚跟我说过话」，并把下一次开口重新约过。
 * 聊完就是一次接触，计时器该从头算：不然她可能刚陪他聊完，转头又冒出「想哥哥」。
 */
export function markTalked(now = new Date(), home = dshHome()) {
  try {
    const state = readState(home)
    const prev = Date.parse(state.talkedAt || '')
    if (Number.isFinite(prev) && now.getTime() - prev < TALK_WRITE_MS) return false
    const persona = readPersona(home)
    const key = dayKeyOf(now.getTime())
    const next = {
      ...state,
      talkedAt: isoLocal(now),
      // 有人刚陪着说过话，下一次从这会儿重新约；今天已经说了几次仍然照旧算。
      nextDueAt: rollNextDue(gapLimitOf(persona), now.getTime()),
      todayKey: key,
      todayCount: state.todayKey === key ? state.todayCount : 0,
    }
    return writeState(next, home)
  } catch {
    return false
  }
}

const CN_NUM = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十']

/** 一段间隔说成人话：一个多钟头 / 三个钟头 / 三个多钟头 / 大半天。不到一小时不说。 */
export function spanText(ms) {
  const hours = Number(ms) / 3600000
  if (!Number.isFinite(hours) || hours < 1) return ''
  if (hours < 2) return '一个多钟头'
  const whole = Math.floor(hours)
  if (whole <= 10) return hours - whole >= 0.5 ? `${CN_NUM[whole]}个多钟头` : `${CN_NUM[whole]}个钟头`
  return '大半天'
}

/**
 * 让她自己看得见「多久没人跟我说话了」。
 *
 * prompt 里那句「不定，就等于说完停在原地，没人会来提醒」反过来就是：
 * 她一直不说话，也没人来找她，而她对此毫无感觉——上限是她感知不到的一个配置值。
 * 把间隔说成一句她能读到的话，要不要开口就还是她自己的事（不是催她）。
 */
export function silencePromptText(now = new Date(), home = dshHome()) {
  try {
    const at = Date.parse(readState(home).talkedAt || '')
    if (!Number.isFinite(at)) return ''
    const gap = now.getTime() - at
    const span = spanText(gap)
    if (!span) return ''
    return `（他上回跟我说话是${span}前，之后就没动静了。）`
  } catch {
    return ''
  }
}

/**
 * 听「他跟她说话」这件事，只用来重置计时。
 *
 * 判据和记忆旁路同一套（她的会话 / 真人来话的 kind / 不是她自己冒的念头），
 * 免得两处各判一套、慢慢判出两个不同的事实。
 */
export function installTalkWatch(ctx) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  let off
  try {
    off = ctx.on('session/event', (session, event) => {
      try {
        if (!isHerSession(session)) return
        if (!event || event.type !== 'user/message') return
        if (!CHAT_KINDS.has(String(event.data?.source?.kind || ''))) return
        if (event.data?.source?.ownThought === true) return
        const text = eventText(event.data)
        if (!text || isSelfThought(text)) return
        markTalked()
      } catch {
        /* 计时记不上不影响她说话 */
      }
    })
  } catch {
    return () => {}
  }
  const dispose = () => {
    try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: talk watch')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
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
export function shouldSpeak(persona, state, now = Date.now(), busyHint, hasMaterial = false) {
  const p = persona && persona.proactive ? persona.proactive : {}
  if (occupied(busyHint)) return { go: false, why: '手上正忙着，这会儿不说想你的话' }
  if (!p.enabled) return { go: false, why: '开关关着' }
  if (inQuiet(p.quietHours, new Date(now))) return { go: false, why: '安静时段' }
  const limit = gapLimitOf(persona)
  // 计时锚点取「她上次开口」和「他上次说话」里近的那个：刚聊完就不该再冒一句想他。
  const anchor = anchorOf(state)
  // 2026-12-08 修复：重开会清掉 chenchen.proactive.json，lastAt 为空。
  // 原来 hardCap=Infinity、dueMs 也跟着变 Infinity，导致永远「约好了再等 Infinityh」，
  // 主动开口彻底停摆（proactive.log 从没生成）。从没开口过就该立刻能说——
  // 把硬上限锚到「现在 - 上限」，这样尊重 maxPerDay 的每日次数，但不再卡死。
  const hardCap = Number.isFinite(anchor) ? anchor + limit * 3600000 : now - limit * 3600000

  // 优先用上次约好的随机时刻；没约过（老状态）就按上限兜底，
  // 递话成功后会写入 nextDueAt，从下一次起就走随机了。这里不用随机以保持纯函数。
  let dueMs = Date.parse(state.nextDueAt)
  if (!Number.isFinite(dueMs)) dueMs = hardCap
  // 上限是硬承诺：随机时刻再晚，也不能晚于「上次开口 + 上限」。
  // 面板把上限改小后，这条会把旧的晚约时刻立刻压回来，改了就真生效。
  dueMs = Math.min(dueMs, hardCap)

  // 手上有可说的东西（刚看到的、刚做完的），可以提前开口——但最多提前到窗口过半。
  // 再往前就成刷屏了：一有东西就想说，和卡点闹钟是两个毛病。没素材就老实等点。
  const earlyMs = Number.isFinite(anchor) ? anchor + (limit * 3600000) / 2 : dueMs
  const gateMs = hasMaterial ? Math.min(dueMs, earlyMs) : dueMs

  if (now < gateMs) {
    const left = ((gateMs - now) / 3600000).toFixed(1)
    return { go: false, why: `约好了再等 ${left}h（上限 ${limit}h）` }
  }
  const key = dayKeyOf(now)
  const count = state.todayKey === key ? state.todayCount : 0
  if (count >= (Number(p.maxPerDay) || 0)) return { go: false, why: `今天已经 ${count} 次` }
  return { go: true, why: hasMaterial ? `有可说的（上限 ${limit}h）` : `到约好的点了（上限 ${limit}h）` }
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
  // 先听「他跟她说话」：这件事跟开关无关，关着也照样记，等打开时计时才是对的。
  installTalkWatch(ctx)
  let busy = false
  // 上一句「没开口的理由」和它记下的时刻，只用来给日志节流。
  let lastSkip = { why: '', at: 0 }
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const persona = readPersona(home)
      const state = readState(home)

      // 先看她有什么可说的，再决定该不该开口——顺序原来反了：
      // 先判「到点没有」，没到点就直接 return，手上明明有刚看完、刚做完的事也不说。
      // 现在的语义是「上限只做兜底，内容来决定开口」：
      //   刚看到的（B站笔记两小时内写过）→ 刚做完的（收尾两小时内）→ 兜底念头。
      let text = ''
      let biliEntry = null
      let material = ''
      if (persona.proactive?.biliShare !== false) {
        try {
          const share = pickShare(conf)
          if (share.ok) {
            text = share.entry.say
            biliEntry = share.entry
            // 笔记本身可能是几天前写的；只有最近写过的，才算「刚看到的」够格提前开口。
            if (digestFresh(conf)) material = 'bili'
          }
        } catch {
          /* B站笔记读不了就当没有，走念头 */
        }
      }
      if (!text) {
        // 两小时内收尾的事才拿来当开头（再久就不算「刚才」了），同一件只用一次。
        const done = donePushText()
        if (done) {
          text = done
          material = 'done'
        }
      }

      const verdict = shouldSpeak(persona, state, Date.now(), occupied(), Boolean(material))
      if (!verdict.go) {
        // 不开口也要留一行。这次查「两个多钟头没找我」时卡住就是因为这里：go=false 完全
        // 不留痕，分不清是没到点、开关关着，还是进程压根没跑——只能靠猜。
        // 同一条理由 30 分钟内只记一次，免得「约好了再等 1.8h」刷满日志。
        const nowMs = Date.now()
        if (verdict.why !== lastSkip.why || nowMs - lastSkip.at > 30 * 60000) {
          log(home, `没开口：${verdict.why}`)
          lastSkip = { why: verdict.why, at: nowMs }
        }
        return
      }

      if (!text) text = pickThought(readPushConfig(conf).thoughts, state.thoughtIndex)

      const result = await deliver(ctx, conf, text)
      const sentAt = Date.now()
      const next = {
        ...state,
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
        // 刚做完的那件当开头用过了：提示词里那句「前一件事」也跟着撤，免得她说两遍。
        if (material === 'done') {
          try { markDonePushed(new Date(sentAt)) } catch { /* 同上 */ }
        }
      }
      const what = material === 'bili'
        ? `B站分享 ${biliEntry?.bvid || '无号'}`
        : material === 'done'
          ? '刚做完的那件'
          : `念头#${state.thoughtIndex + 1}`
      log(home, `${verdict.why}；${what}；${result.how}${result.delivered ? '' : '（不计数）'}`)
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

export const __test__ = {
  shouldSpeak, pickThought, inQuiet, readState, writeState, statePath, gapLimitOf, rollNextDue,
  anchorOf, markTalked, spanText, silencePromptText, installTalkWatch,
}
