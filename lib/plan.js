/**
 * 她的规划：面板「规划」页的单一真相源。
 *
 * 哥哥在面板写、改；她那边只需要低头就能在屋里看到那一页——
 * 所以保存时除了写 ~/.dsh/chenchen.plan.json，还把同一份内容投影到
 * 房间/今天想做的.md（她 room_read 或直接 read 都能拿到）。
 *
 * 推送不是系统腔：时间到了，wake.js 会拿 remind 里那句「她自己冒出来的念头」
 * 递给她，只说想法，不提文件、不提后台。
 *
 * 存量只有这一份配置，面板和推送都读它，不存在两处打架。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome, worldRoot, inQuietHours } from './tools.js'
import { formatLocalTime } from './life.js'
import { readPushConfig } from './push.js'

const PLAN_FILE = 'chenchen.plan.json'
const PROJECT_FILE = '今天想做的.md'

/** 她提醒自己的那句话——换成她自己的念头，不带旁白、不提后台。 */
export const DEFAULT_REMIND = '今天想做的那几件事，我得逐条写下来，别让它只停在脑袋里。'

/**
 * 回看：她常常嘴上说了一句"要写"就过了，事没做。真人对没做完的针会反复想起来，
 * 所以第一次提醒之后，隔一阵再用她自己的念头回看还没动的那条——不是重复那句提醒，
 * 也不是系统腔，就是把她写下的话换一种"想起自己说过"的说法。
 * 频率默认每 4 小时一次，一天最多两次，夜里由 wake.js 的静默时段挡掉。
 */
export const DEFAULT_RECAP_HOURS = 4
export const MAX_RECAPS = 2
const RECAP_ALLOWED = [0, 3, 4, 6]
/**
 * 回看句式：{item} 只会是她自己写下的条目，绝不替她编事。
 * 真人对同一件没做完的事会换来花样地想，所以这里备了多种说法，按天轮换。
 */
export const RECAP_LINES = [
  '不知怎么又想起「{item}」，其实还没动呢',
  '「{item}」这件事还搁着，睡前想把它有个着落',
  '「{item}」那条还悬着，脑子里老转回来',
  '想起「{item}」，又有点坐不住了',
  '「{item}」我嘴上说过，手还没跟上',
  '绕了一圈，还是「{item}」没个交代',
  '「{item}」再搁着，我怕自己都忘了当时的劲头',
  '心里记着「{item}」呢，就是一直没顾上',
]
/** 从她写的内容里取第 index 条（去掉列表符号），没有就是空——空了就不回看。 */
function itemAt(text, index = 0) {
  const lines = String(text || '').split(/\r?\n/u)
    .map((l) => l.trim().replace(/^[-*+]\s+/u, '').replace(/^\d+[.、]\s*/u, '').replace(/^#+\s*/u, '').trim())
    .filter(Boolean)
  const s = lines[index] || lines[0] || ''
  return s ? s.slice(0, 60) : ''
}

/** 文本 → 稳定小整数，用来轮换句式；纯函数，图个每次不一样。 */
function hashText(text) {
  let h = 0
  for (const ch of String(text || '')) h = (h * 31 + ch.codePointAt(0)) | 0
  return h % 100000
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const validClock = (s) => typeof s === 'string' && CLOCK.test(s.trim()) ? s.trim() : ''
const validDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''

function planPath(home) {
  return join(home, PLAN_FILE)
}

function readRaw(home) {
  try {
    const file = planPath(home)
    if (!existsSync(file)) return {}
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function writeRaw(home, next) {
  try {
    const file = planPath(home)
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 投影到屋里那一页：她看得见、能自己改（但她改动不会被面板覆盖，除非面板再存一次）。 */
function projectToRoom(conf, text, time) {
  try {
    const file = join(worldRoot(conf), 'room', PROJECT_FILE)
    const dir = join(file, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const body = typeof text === 'string' ? text.trim() : ''
    const who = (conf && conf.callUser) || '哥哥'
    const page = '# 今天想做的\n\n'
      + (body ? body + '\n\n' : '（还没写。想到什么就添上来。）\n\n')
      + '---\n\n'
      + `这是${who}写给我的，我随时能翻。想做的、改主意的，我自己也往这页上添。\n`
    writeFileSync(file, page, 'utf8')
    return true
  } catch {
    return false
  }
}

/** 她现在那段静默时段（跟着作息走，不是写死的）。面板那句「夜里几点到几点不推」用它。 */
function quietText(home) {
  try {
    const raw = JSON.parse(readFileSync(join(home, 'chenchen.persona.json'), 'utf8').replace(/^\uFEFF/u, ''))
    const list = raw && raw.proactive && Array.isArray(raw.proactive.quietHours) ? raw.proactive.quietHours : []
    return list.map((s) => String(s).trim()).filter(Boolean).join('、')
  } catch {
    return ''
  }
}

/** 面板读到的视图。 */
export function readPlan(conf = {}) {
  const home = dshHome()
  const raw = readRaw(home)
  return {
    ok: true,
    text: typeof raw.text === 'string' ? raw.text : '',
    remind: typeof raw.remind === 'string' && raw.remind.trim() ? raw.remind : DEFAULT_REMIND,
    time: validClock(raw.time) || '09:30',
    enabled: raw.enabled !== false,
    // 静默时段：面板原来把这句写死成「23:10–08:00」，作息改成 23:00–09:30 之后就对不上了。
    // 现算现给，改作息就跟着变。
    quiet: quietText(home),
    // 回看间隔（小时）：只认允许的档，非法值退回默认，绝不因为写坏就一直推。
    recapHours: RECAP_ALLOWED.includes(Number(raw.recapHours)) ? Number(raw.recapHours) : DEFAULT_RECAP_HOURS,
    lastDay: validDay(raw.lastDay),
    recapDay: validDay(raw.recapDay),
    recapCount: Number.isFinite(Number(raw.recapCount)) ? Math.max(0, Number(raw.recapCount)) : 0,
    projected: PROJECT_FILE,
  }
}

/** 面板保存：写配置 + 投影到屋里那一页。 */
export function writePlan(payload, conf = {}) {
  const home = dshHome()
  const current = readRaw(home)
  const text = typeof payload && typeof payload.text === 'string' ? payload.text.slice(0, 8000) : ''
  const remind = typeof payload && typeof payload.remind === 'string' && payload.remind.trim()
    ? payload.remind.trim().slice(0, 500) : DEFAULT_REMIND
  const time = validClock(payload && payload.time) || '09:30'
  const enabled = payload && payload.enabled === false ? false : true
  const wantHours = Number(payload && payload.recapHours)
  const recapHours = RECAP_ALLOWED.includes(wantHours) ? wantHours : DEFAULT_RECAP_HOURS
  const next = { ...current, version: 1, text, remind, time, enabled, recapHours }
  if (!writeRaw(home, next)) return { ...readPlan(conf), ok: false, error: '写不进去' }
  projectToRoom(conf, text, time)
  return readPlan(conf)
}

/** wake.js 用：到点了没？同一天只推一次。 */
export function planDue(conf = {}, now = new Date(), timeZone = '', formatLocalTime) {
  const plan = readPlan(conf)
  if (!plan.enabled || !plan.text.trim()) return false
  const today = todayKey(now, timeZone, formatLocalTime)
  if (plan.lastDay === today) return false
  const at = parseClock(plan.time, now, timeZone, formatLocalTime)
  return Boolean(at && now.getTime() >= at)
}

/**
 * 面板用：现在到底会不会提醒、下一次是几点。
 * 主人问过「规划并没有推送」——那天的事实是配置里 text 是空的，
 * planDue 第一条就返回 false，日志里连一句 why 都没有，面板上也看不出为什么。
 * 所以把判断过程摊开给面板：空内容 / 关了 / 今天推过了 / 还没到点 / 到点了在等下一轮。
 */
export function planStatus(conf = {}, now = new Date()) {
  const plan = readPlan(conf)
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const fmt = (d, tz) => formatLocalTime(d, tz)
  const today = todayKey(now, timeZone, fmt)
  const at = parseClock(plan.time, now, timeZone, fmt)
  const hasText = Boolean(plan.text.trim())
  const firedToday = plan.lastDay === today
  const dueNow = Boolean(at && now.getTime() >= at)

  // 时间落在静默时段里 = 那条永远推不出来：到点时被静默挡，第二天再算又还没到点。
  // 这属于配置死路，必须在面板上说破，不然只会得到「怎么没推」。
  const spans = String(plan.quiet || '').split(/[、,]/u).map((s) => s.trim()).filter(Boolean)
  let clash = false
  if (spans.length && validClock(plan.time)) {
    const probe = new Date(now.getTime())
    probe.setHours(Number(plan.time.slice(0, 2)), Number(plan.time.slice(3, 5)), 0, 0)
    clash = inQuietHours(spans, probe)
  }

  let state = 'waiting'
  let note = ''
  if (!plan.enabled) {
    state = 'off'
    note = `开关关着，到 ${plan.time} 也不会提醒。`
  } else if (!hasText) {
    state = 'empty'
    note = '内容还是空的——没写东西就不会提醒。写好按「保存」才会真的排上。'
  } else if (clash) {
    state = 'quiet'
    note = `${plan.time} 落在静默时段（${plan.quiet}）里，那会儿一律不推——换个清醒的时间，否则这条永远等不到。`
  } else if (firedToday) {
    state = 'fired'
    note = `今天已经提醒过一次了，下一次在明天 ${plan.time}。`
  } else if (!dueNow) {
    state = 'waiting'
    note = `还没到点，今天 ${plan.time} 会提一句。`
  } else {
    state = 'due'
    note = `已经到点（${plan.time}），等下一次轮询就递进去；若正处在静默时段，睡醒后再提。`
  }

  // 下一次什么时候：到点了就是现在，没到点就是今天，今天已经过了就明天。
  let nextAt = ''
  if (hasText && plan.enabled && at) {
    if (firedToday) nextAt = new Date(at + 86400000).toISOString()
    else if (!dueNow) nextAt = new Date(at).toISOString()
    else nextAt = new Date(now.getTime()).toISOString()
  }

  return { ok: true, state, note, hasText, firedToday, dueNow, at: at ? new Date(at).toISOString() : '', nextAt }
}

/** 递出去后记账；失败不记，下一轮再试。 */export function markPlanFired(conf = {}, now = new Date(), timeZone = '', formatLocalTime) {
  const home = dshHome()
  const raw = readRaw(home)
  raw.lastDay = todayKey(now, timeZone, formatLocalTime)
  return writeRaw(home, raw)
}

/** 递话失败时把账撤回去，下一轮重试，不让她漏掉。 */
export function unmarkPlanFired(conf = {}) {
  const home = dshHome()
  const raw = readRaw(home)
  delete raw.lastDay
  return writeRaw(home, raw)
}

/**
 * 回看该不该递。条件全满足才返回 { text }：
 *   1. 当天第一次提醒已经递过（lastDay===今天）——没提过就谈不上"回看"；
 *   2. 面板没关回看（recapHours>0）、当天回看次数没满；
 *   3. 离上次提醒/回看已经过了间隔小时；
 *   4. 她写的内容里确有条目可回看（不替她编）。
 * 静默时段不在这里判——wake.js 的 checkDue 开头统一挡，所有推送一视同仁。
 */
export function recapDue(conf = {}, now = new Date(), timeZone = '', formatLocalTime) {
  const plan = readPlan(conf)
  if (!plan.enabled || !plan.text.trim() || !plan.recapHours) return null
  const today = todayKey(now, timeZone, formatLocalTime)
  if (plan.lastDay !== today) return null // 今天还没提过第一次
  // 一天回看几次由面板「规划」页定的额度决定（默认仍是原来的两次）；0 = 关掉回看。
  const cap = readPushConfig(conf).caps.recap
  if (!cap) return null
  if (plan.recapDay === today && plan.recapCount >= cap) return null
  // 起点：第一次提醒的时刻；之后按最后一次回看往后推。没记时刻就用当天提醒时间兜底。
  const raw = readRaw(dshHome())
  const anchorMs = plan.recapDay === today && raw.lastRecapAt
    ? Date.parse(raw.lastRecapAt)
    : (raw.firstFiredAt ? Date.parse(raw.firstFiredAt) : parseClock(plan.time, now, timeZone, formatLocalTime))
  if (!Number.isFinite(anchorMs) || now.getTime() - anchorMs < plan.recapHours * 3_600_000) return null
  const slot = plan.recapDay === today ? plan.recapCount : 0
  const item = itemAt(plan.text, slot)
  if (!item) return null
  // 句式按「第几次回看 + 今天第几条」轮换，同一件事连着回看也不会句句重复。
  const dayNum = Number(String(today).replace(/\D/gu, '').slice(-4)) || 0
  const lineIdx = (slot + dayNum + Math.abs(hashText(item))) % RECAP_LINES.length
  const template = RECAP_LINES[lineIdx]
  // item 原文一起带回：联想层要靠它锁定「回看的是 A，想的也是 A」，不能另起一句。
  return { text: `（${template.replace('{item}', item)}。）`, slot, item }
}

/** 回看递出去后记账；失败不记，下一轮再试。 */
export function markRecapFired(conf = {}, now = new Date(), timeZone = '', formatLocalTime) {
  const home = dshHome()
  const raw = readRaw(home)
  const today = todayKey(now, timeZone, formatLocalTime)
  const sameDay = raw.recapDay === today
  raw.recapDay = today
  raw.recapCount = (sameDay ? Number(raw.recapCount || 0) : 0) + 1
  raw.lastRecapAt = now.toISOString()
  return writeRaw(home, raw)
}

/** 第一次提醒递出去时顺手记下时刻，给回看算间隔用。 */
export function markFirstFiredAt(now = new Date()) {
  const home = dshHome()
  const raw = readRaw(home)
  raw.firstFiredAt = now.toISOString()
  return writeRaw(home, raw)
}

function todayKey(now, timeZone, formatLocalTime) {
  if (typeof formatLocalTime === 'function') {
    try { return String(formatLocalTime(now, timeZone)).slice(0, 10) } catch { /* 落回 UTC */ }
  }
  return now.toISOString().slice(0, 10)
}

function parseClock(hhmm, now, timeZone, formatLocalTime) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || ''))
  if (!m) return null
  const date = typeof formatLocalTime === 'function' ? localDate(now, timeZone) : now
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), Number(m[1]), Number(m[2]), 0, 0).getTime()
}

function localDate(now, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined,
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now)
    const get = (t) => Number(parts.find((p) => p.type === t).value)
    return new Date(get('year'), get('month') - 1, get('day'))
  } catch {
    return now
  }
}

export const __test__ = { validClock, readRaw, writeRaw, projectToRoom, todayKey, parseClock, itemAt, recapDue }
