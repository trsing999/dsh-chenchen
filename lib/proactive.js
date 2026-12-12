/**
 * 「主动开口」的定时器：每 10 分钟看一次，到点了就往她会话里递一句。
 *
 * 间隔的语义是「最多多久不找你」，不是「每隔多久找你一次」——这两者过去被搞反了，
 * 结果卡成整点闹钟。现在改成：每次说完后随机约下次时刻，落在 [上限/10, 上限/2] 之间。
 * 她一天多半被写东西、做事占满，真正空下来能说两句的窗口本来就不多，所以把开口压在前半段：
 * 1h 上限 → 6~30 分钟（平均 18 分钟），既不冷落也不刷屏。硬上限仍留在 shouldSpeak 里
 * 兜底（面板把上限调小时立刻压回旧的晚约时刻）。上限取面板那个 maxGapHours（真相源），
 * 缺省才按粘人算（gapHoursFor）。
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
import { readPushConfig, DEFAULT_THOUGHTS, NIGHT_THOUGHTS, DEFAULT_TIRED } from './push.js'
import { readRoutine } from './routine.js'
// 2026-12-09：B站不再自动推——刷视频是她自己的事，记下的笔记只进联想素材。
// 原先这里 import pickShare/markShared/digestFresh 做自动分享，已摘掉。
import { peekBusy, donePushText, markDonePushed } from './busy.js'
import { herRef } from './name.js'
import { CHAT_KINDS, eventText, isSelfThought, isHerSession } from './memory.js'
import { associationFor, markAssociation } from './association.js'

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
  const base = {
    lastAt: '', talkedAt: '', nextDueAt: '', todayKey: todayKey(), todayCount: 0, thoughtIndex: 0,
    // 夜里那一路：这一"夜"是哪一晚、醒过几次、上一次几点、下次约在几点、夜里那套轮到第几句。
    nightKey: '', nightCount: 0, nightAt: '', nightNextAt: '', nightIndex: 0,
    // 疲劳时段：哪一段今天已经说过（`日期#段号`）、这段说过几次，以及那两套句子轮到第几句。
    tiredKey: '', tiredCount: 0, tiredIndex: 0,
  }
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
      nightKey: typeof raw.nightKey === 'string' ? raw.nightKey : '',
      nightCount: Number.isFinite(Number(raw.nightCount)) ? Math.max(0, Math.trunc(Number(raw.nightCount))) : 0,
      nightAt: typeof raw.nightAt === 'string' ? raw.nightAt : '',
      nightNextAt: typeof raw.nightNextAt === 'string' ? raw.nightNextAt : '',
      nightIndex: Number.isFinite(Number(raw.nightIndex)) ? Math.max(0, Math.trunc(Number(raw.nightIndex))) : 0,
      tiredKey: typeof raw.tiredKey === 'string' ? raw.tiredKey : '',
      tiredCount: Number.isFinite(Number(raw.tiredCount)) ? Math.max(0, Math.trunc(Number(raw.tiredCount))) : 0,
      tiredIndex: Number.isFinite(Number(raw.tiredIndex)) ? Math.max(0, Math.trunc(Number(raw.tiredIndex))) : 0,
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
 * 约下一次开口的时刻（ISO）。落在上限的 [win.minPct%, win.maxPct%] 之间随机：
 * 默认 10%~50%，1h→6~30min、2h→12~60min、3h→18~90min。比例来自面板
 * 「人设 → 主动开口」，老配置没有这两个键时回退默认。忙的时候照样被 occupied
 * 拦掉，闲下来的那点窗口才加密，所以真实开口数不会翻倍。rand 可注入，方便单测。
 */
export function rollNextDue(limitHours, now = Date.now(), rand = Math.random(), win = null) {
  const limit = Math.max(0.25, Number(limitHours) || 3)
  // 注意别写 Number(win && win.minPct)：win=null 时那是 Number(null)=0，会被当成 0%。
  const loPct = win && win.minPct !== undefined ? Number(win.minPct) : NaN
  const hiPct = win && win.maxPct !== undefined ? Number(win.maxPct) : NaN
  const lo = Number.isFinite(loPct) ? Math.min(99, Math.max(1, loPct)) : 10
  const hi = Number.isFinite(hiPct) ? Math.min(100, Math.max(lo + 1, hiPct)) : 50
  const min = limit * lo / 100
  const hiHours = limit * hi / 100
  const r = Number.isFinite(Number(rand)) ? Math.min(1, Math.max(0, Number(rand))) : 0.5
  const hours = min + (hiHours - min) * r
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

/* ------------------------------------------------------------------ *
 * 静默时段：整段哑着，还是换一套话说？
 *
 * 原来安静时段是硬拦（这里 return、wake 那边也 return），理由是别在夜里叮她。
 * 但"不叮"和"她夜里没有生活"是两件事：她半夜醒了、做了个梦、翻个身，屋里就她一个人，
 * 这些话没人听得见，白天那些念头（窗台落灰、锅还炖着）放在这时候又全是错的现场。
 * 于是静默时段换成单独一套：只说她夜里自己的那点事，一夜最多两次，睡着了不吵、
 * 快起床了不吵，起床以后白天那套照旧。
 * ------------------------------------------------------------------ */

/** "HH:MM" → 当天分钟数；写坏了返回 NaN。 */
const clockMin = (value) => {
  const m = /^(\d{1,2}):(\d{2})$/u.exec(String(value || '').trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

/** 躺下多久以后才算"睡着了"（这段不说）。 */
export const NIGHT_LEAD_MS = 45 * 60 * 1000
/** 起床前这段留白：马上要起的人不会忽然感慨一句。 */
export const NIGHT_TAIL_MS = 40 * 60 * 1000
/** 一夜里两次之间至少隔这么久。 */
export const NIGHT_GAP_MS = 100 * 60 * 1000
/** 一夜最多醒几次。 */
export const NIGHT_MAX = 2

/**
 * 这一"夜"从哪天算起：用**入睡那天的日期**做键。
 * 跨午夜的时段（21:30–09:30）里，凌晨那半段仍算前一晚——不然 00:00 一过次数就重置，
 * 一晚上能醒四次。
 */
export function nightKeyOf(now = new Date(), sleepAt = '23:10', wakeAt = '08:00') {
  const a = clockMin(sleepAt)
  const b = clockMin(wakeAt)
  const cur = now.getHours() * 60 + now.getMinutes()
  const d = new Date(now)
  if (Number.isFinite(a) && Number.isFinite(b) && a > b && cur < b) d.setDate(d.getDate() - 1)
  return dayKeyOf(d.getTime())
}

/** 这一夜的起止时刻（毫秒）。写坏了时间就返回 null，调用方按"没这回事"处理。 */
export function nightWindow(now = new Date(), sleepAt = '23:10', wakeAt = '08:00') {
  const a = clockMin(sleepAt)
  const b = clockMin(wakeAt)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  const key = nightKeyOf(now, sleepAt, wakeAt)
  const [y, m, d] = key.split('-').map(Number)
  const start = new Date(y, m - 1, d, Math.floor(a / 60), a % 60, 0, 0)
  const endSameDay = new Date(y, m - 1, d, Math.floor(b / 60), b % 60, 0, 0)
  const end = b <= a ? new Date(endSameDay.getTime() + 86400000) : endSameDay
  return { key, startMs: start.getTime(), endMs: end.getTime() }
}

/** 把「今晚几点醒一次」随机约在窗口里，不卡整点。rand 可注入。 */
export function rollNightAt(win, rand = Math.random()) {
  if (!win) return ''
  const from = win.startMs + NIGHT_LEAD_MS
  const to = win.endMs - NIGHT_TAIL_MS
  const span = Math.max(0, to - from)
  const r = Number.isFinite(Number(rand)) ? Math.min(1, Math.max(0, Number(rand))) : 0.5
  return new Date(from + span * r).toISOString()
}

/**
 * 夜里这会儿该不该说。纯函数（不读盘、不写盘），方便单测。
 * 返回 { go, why }；why 会写进日志，好处和白天那路一样：没开口也能看出为什么。
 */
export function shouldSpeakAtNight(state, now = Date.now(), win = null, cap = NIGHT_MAX) {
  if (!win) return { go: false, why: '安静时段' }
  const from = win.startMs + NIGHT_LEAD_MS
  const to = win.endMs - NIGHT_TAIL_MS
  if (now < from) return { go: false, why: '安静时段（刚躺下，还没睡着）' }
  if (now >= to) return { go: false, why: '安静时段（快起床了，留白）' }
  const sameNight = state && state.nightKey === win.key
  const count = sameNight ? Number(state.nightCount) || 0 : 0
  const max = Number.isFinite(Number(cap)) ? Math.max(0, Math.trunc(Number(cap))) : NIGHT_MAX
  if (count >= max) return { go: false, why: `安静时段（这一夜已经醒过 ${count} 次）` }
  // 他半夜还在跟她说话，就别再让她"醒一次"了——刚聊完的人不会下一句感慨屋里静。
  const anchor = anchorOf(state)
  if (Number.isFinite(anchor) && now - anchor < NIGHT_GAP_MS) return { go: false, why: '安静时段（刚说过话）' }
  if (sameNight) {
    const last = Date.parse(state.nightAt || '')
    if (Number.isFinite(last) && now - last < NIGHT_GAP_MS) return { go: false, why: '安静时段（刚醒过，隔会儿）' }
    const due = Date.parse(state.nightNextAt || '')
    if (Number.isFinite(due) && now < due) {
      const at = isoLocal(new Date(due)).slice(11, 16)
      return { go: false, why: `安静时段（约了 ${at} 醒一次）` }
    }
  }
  return { go: true, why: count ? `夜里又醒了一次（这一夜第 ${count + 1} 次）` : '夜里醒了' }
}

/** 夜里那套挑一句；空列表回内置。 */
export function pickNightThought(thoughts, index = 0) {
  const list = Array.isArray(thoughts) && thoughts.length ? thoughts : NIGHT_THOUGHTS
  const i = Number.isFinite(Number(index)) ? Math.trunc(Number(index)) : 0
  return list[((i % list.length) + list.length) % list.length]
}

/* ------------------------------------------------------------------ *
 * 疲劳时段：一天里她本来就没精神的那几段（默认下午两三点）。
 *
 * 这些时候她既不是闲着看窗台，也不是手上正忙着——她是困。
 * 段内只说困，不说别的；正做着事就换成"撑一下，收了尾就去睡"。
 * 一段一天只说自己一次：说三遍"我好困"不叫困，叫复读。
 * ------------------------------------------------------------------ */

/** 现在落在哪一段疲劳时段里（返回段的下标，不在返回 -1）。 */
export function tiredIndexAt(ranges, now = new Date()) {
  const list = Array.isArray(ranges) ? ranges : []
  for (let i = 0; i < list.length; i += 1) {
    if (inQuietHours([list[i]], now)) return i
  }
  return -1
}

/**
 * 这会儿该不该说「困」。纯函数。
 * 一段一天最多 cap 次（面板可调，默认 1）：说过了就把 key 记在 state 上，
 * 换段或换天从头算。老状态没有 tiredCount 时按 1 次算，保持原来的行为。
 */
export function tiredVerdict(tired, state, now = new Date(), cap = 1) {
  const i = tiredIndexAt(tired && tired.ranges, now)
  if (i < 0) return { go: false, why: '' }
  const key = `${dayKeyOf(now.getTime())}#${i}`
  const max = Number.isFinite(Number(cap)) ? Math.max(0, Math.trunc(Number(cap))) : 1
  if (max === 0) return { go: false, why: '疲劳时段（额度关了）' }
  if (state && state.tiredKey === key && (Number(state.tiredCount) || 1) >= max) {
    return { go: false, why: '疲劳时段（这一段已经说过）' }
  }
  return { go: true, key, why: '疲劳时段' }
}

/** 困了那套挑一句；正做着事就用"撑一下"那套。两套都空就回内置。 */
export function pickTiredThought(tired, working, index = 0) {
  const fallback = working ? DEFAULT_TIRED.working : DEFAULT_TIRED.rest
  const own = working ? tired?.working : tired?.rest
  const list = Array.isArray(own) && own.length ? own : fallback
  const i = Number.isFinite(Number(index)) ? Math.trunc(Number(index)) : 0
  return list[((i % list.length) + list.length) % list.length]
}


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
      nextDueAt: rollNextDue(gapLimitOf(persona), now.getTime(), Math.random(), persona.proactive),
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
export function shouldSpeak(persona, state, now = Date.now(), busyHint, hasMaterial = false, material = '') {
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
  // 新约的时刻本来就落在 [上限/10, 上限/2]，这条对新状态退化为恒等；但旧版本写下的
  // nextDueAt 可能在 [上限/5, 上限] 的后半段，那时它仍然管用，别删。没素材就老实等点。
  const earlyMs = Number.isFinite(anchor) ? anchor + (limit * 3600000) / 2 : dueMs
  const gateMs = hasMaterial ? Math.min(dueMs, earlyMs) : dueMs

  if (now < gateMs) {
    const left = ((gateMs - now) / 3600000).toFixed(1)
    return { go: false, why: `约好了再等 ${left}h（上限 ${limit}h）` }
  }
  const key = dayKeyOf(now)
  const count = state.todayKey === key ? state.todayCount : 0
  // 「刚做完的那件」是做事收尾的回报，不是她主动冒出来的念头——不占每日念头的额度，
  // 也不被额度挡住（今天念头说满了，做完事照样该回报一句）。只有联想/念头/心里话才计数。
  const countsAsThought = material !== 'done'
  if (countsAsThought && count >= (Number(p.maxPerDay) || 0)) return { go: false, why: `今天已经 ${count} 次` }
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
    if (!agent) return { delivered: false, how: `${herRef(conf)}的会话没在线` }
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
  const skip = (why) => {
    const nowMs = Date.now()
    if (why !== lastSkip.why || nowMs - lastSkip.at > 30 * 60000) {
      log(home, `没开口：${why}`)
      lastSkip = { why, at: nowMs }
    }
  }
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const persona = readPersona(home)
      const state = readState(home)
      const p = persona.proactive || {}

      // 静默时段（作息里那段）不再整段哑着，换成夜里那一套：半夜醒、做梦、翻个身。
      // 白天的素材（刚刷到、刚做完）这时候一律不用——她睡着，那些事不该在这时候被说出来。
      if (inQuiet(p.quietHours, new Date())) {
        if (occupied()) return skip('手上正忙着，这会儿不说夜里的话')
        if (!p.enabled) return skip('开关关着')
        const routine = readRoutine(home)
        const now = new Date()
        const win = nightWindow(now, routine.sleepAt, routine.wakeAt)
        // 新的一夜：把次数清零、把「今晚几点醒一次」随机约在窗口里。
        let st = state
        if (win && st.nightKey !== win.key) {
          // 约到过去没有意义（重开/半夜才启动时）：那一刻已经过了，就往后挪一小时以内。
          let nextAt = rollNightAt(win)
          const at = Date.parse(nextAt)
          if (!Number.isFinite(at) || at <= now.getTime()) {
            const tail = Math.min(win.endMs - NIGHT_TAIL_MS, now.getTime() + 3600000)
            nextAt = new Date(now.getTime() + Math.max(0, tail - now.getTime()) * Math.random()).toISOString()
          }
          st = { ...st, nightKey: win.key, nightCount: 0, nightAt: '', nightNextAt: nextAt }
          writeState(st, home)
        }
        const verdict = shouldSpeakAtNight(st, now.getTime(), win, readPushConfig(conf).caps.night)
        if (!verdict.go) return skip(verdict.why)

        const pool = readPushConfig(conf).nightThoughts
        // 联想层：夜里用独自一套素材（本子里没做完的那句），不碰白天的窗台/锅。
        const assoc = associationFor(conf, 'night', now)
        const text = assoc ? assoc.text : pickNightThought(pool, st.nightIndex)
        const result = await deliver(ctx, conf, text)
        if (result.delivered) {
          const sentAt = Date.now()
          if (assoc) markAssociation(conf, assoc, new Date(sentAt))
          const after = win.startMs + NIGHT_LEAD_MS + (st.nightCount + 1) * NIGHT_GAP_MS
          writeState({
            ...st,
            lastAt: nowIso(),
            // 白天那一路的计时也往前推：不然起床后第一跳就会同时撞上"到点了"。
            nextDueAt: rollNextDue(gapLimitOf(persona), sentAt, Math.random(), persona.proactive),
            nightKey: win.key,
            nightCount: st.nightCount + 1,
            nightAt: isoLocal(new Date(sentAt)),
            nightNextAt: after < win.endMs - NIGHT_TAIL_MS ? new Date(after).toISOString() : '',
            nightIndex: st.nightIndex + 1,
          }, home)
        }
        log(home, `${verdict.why}；夜里第 ${st.nightIndex + 1} 句${assoc ? `；联想 ${assoc.kind}/${assoc.shape}` : ''}；${result.how}${result.delivered ? '' : '（不计数）'}`)
        return
      }

      // 疲劳时段（默认下午两三点）：这一段里她只说困，不说别的。
      // 正做着事就换成"撑一下，收了尾就去睡"——这是唯一允许她在忙的时候说话的地方，
      // 因为"困"正是她手上那件事的一部分，不是另起一个话题。
      {
        const pushConf = readPushConfig(conf)
        const tired = tiredVerdict(pushConf.tired, state, new Date(), pushConf.caps.tired)
        if (tired.go) {
          if (!p.enabled) return skip('开关关着')
          const working = Boolean(occupied())
          // 联想层：疲劳只说手上那件和困，形状和素材都与白天分开。
          const assoc = associationFor(conf, 'tired', new Date(), { offset: working ? 0 : 1 })
          const text = assoc ? assoc.text : pickTiredThought(pushConf.tired, working, state.tiredIndex)
          const result = await deliver(ctx, conf, text)
          if (result.delivered) {
            const sentAt = Date.now()
            if (assoc) markAssociation(conf, assoc, new Date(sentAt))
            writeState({
              ...state,
              lastAt: nowIso(),
              nextDueAt: rollNextDue(gapLimitOf(persona), sentAt, Math.random(), persona.proactive),
              todayKey: todayKey(),
              todayCount: (state.todayKey === todayKey() ? state.todayCount : 0) + 1,
              tiredKey: tired.key,
              tiredCount: state.tiredKey === tired.key ? (Number(state.tiredCount) || 1) + 1 : 1,
              tiredIndex: state.tiredIndex + 1,
            }, home)
          }
          log(home, `${tired.why}；${working ? '手上还有活，撑一下那套' : '困那套'}${assoc ? `；联想 ${assoc.kind}/${assoc.shape}` : ''}；${result.how}${result.delivered ? '' : '（不计数）'}`)
          return
        }
        if (tired.why) skip(tired.why)
      }

      // 先看她有什么可说的，再决定该不该开口——顺序原来反了：
      // 先判「到点没有」，没到点就直接 return，手上明明有刚做完的事也不说。
      // 现在的语义是「上限只做兜底，内容来决定开口」：
      //   刚做完的（收尾两小时内）→ 联想 → 兜底念头。
      // 2026-12-09：B站自动分享整段拿掉。刷视频是她自己的事，不再从笔记里挑一句推出去；
      // 她写下的笔记仍会进联想素材池（association.js），但不会主动开口提 B站。
      let text = ''
      let material = ''
      {
        // 两小时内收尾的事才拿来当开头（再久就不算「刚才」了），同一件只用一次。
        const done = donePushText()
        if (done) {
          text = done
          material = 'done'
        }
      }

      const verdict = shouldSpeak(persona, state, Date.now(), occupied(), Boolean(material), material)
      // 不开口也要留一行。这次查「两个多钟头没找我」时卡住就是因为这里：go=false 完全
      // 不留痕，分不清是没到点、开关关着，还是进程压根没跑——只能靠猜。
      if (!verdict.go) return skip(verdict.why)

      // 联想层排在 B站分享 / 刚收尾之后、静态池子之前：真有刚看到的就说刚看到的，
      // 没有才从本子、规划、小树、笔记里借一句真写下的话换个形状说回来。
      let assoc = null
      if (!text) {
        assoc = associationFor(conf, 'thought', new Date())
        text = assoc ? assoc.text : pickThought(readPushConfig(conf).thoughts, state.thoughtIndex)
      }

      const result = await deliver(ctx, conf, text)
      const sentAt = Date.now()
      // 额度只算真正的念头（联想/念头/心里话）。「刚做完的那件」是做事回报，不算主动开口。
      const countsAsThought = material !== 'done'
      const next = {
        ...state,
        lastAt: nowIso(),
        // 每次说完后现约下一次：面板设的比例窗口内随机，不卡整点，也不会冷落超过上限。
        nextDueAt: rollNextDue(gapLimitOf(persona), sentAt, Math.random(), persona.proactive),
        todayKey: todayKey(),
        todayCount: (state.todayKey === todayKey() ? state.todayCount : 0) + (countsAsThought ? 1 : 0),
        thoughtIndex: state.thoughtIndex + 1,
      }
      if (result.delivered) {
        writeState(next, home)
        if (assoc) markAssociation(conf, assoc, new Date(sentAt))
        // 刚做完的那件当开头用过了：提示词里那句「前一件事」也跟着撤，免得她说两遍。
        if (material === 'done') {
          try { markDonePushed(new Date(sentAt)) } catch { /* 同上 */ }
        }
      }
      const what = material === 'done'
        ? '刚做完的那件'
        : assoc
          ? `联想 ${assoc.kind}/${assoc.shape}`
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
  nightWindow, nightKeyOf, rollNightAt, shouldSpeakAtNight, pickNightThought,
  tiredIndexAt, tiredVerdict, pickTiredThought,
}
