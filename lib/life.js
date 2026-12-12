/**
 * 生活线工具接管（world 第四步）：闹钟三工具 + 时间文案 + 生活状态读写。
 *
 * 这是从 dsh-world 的 life/alarm.js、life/messages.js、timeContext.js 精简搬过来的，
 * 只留不依赖宿主会话的部分：
 *   1. 闹钟时间计算（at / after_minutes、上限、每日回顾的钟点）
 *   2. 三工具的回复文案（plan_next / check_alarm / cancel_alarm）
 *   3. world 那份 life.json 的读写（字段一个不改，两边读同一份）
 *
 * 不动的部分（属于底座）：到点唤醒的 timer、往会话递【我的时间】、homeSessionId、
 * 提前停下、额度提醒。那些跟 DSH 的会话生命周期绑着，搬过来等于重写引擎。
 * 所以这里只接管「她自己定时间」这件事，唤醒仍由 world 底座负责——
 * 即使以后关掉 world 的提示词线，只要 life.json 还在，闹钟安排就不丢。
 *
 * 和前三步一样：这一层由 takeover.life 开关控制，默认关，影子态，不改真实配置。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome, worldRoot } from './tools.js'
import { companionName, homeTitle } from './name.js'
import { renderTemplate } from './worldprompt.js'
import { readPersona } from './persona.js'

/* ---------- 时区格式化：照搬 world timeContext.js，逐字一致 ---------- */
export function formatLocalTime(now, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  })
  const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]))
  const offset = parts.timeZoneName === 'GMT' ? '+00:00' : parts.timeZoneName.slice(3)
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`
}

/* ---------- 闹钟文案模板：world 自带那份，内置一份，关掉 world 也不丢 ---------- */
const MESSAGE_KEYS = ['第一次到家', '重新开始', '早上兜底', '闹钟响了', '晚到说明', '提前停下', '每日回顾', '额度用完', '结尾提醒', 'plan_next 说明', 'check_alarm 说明', 'cancel_alarm 说明']
export const ALARM_MARK = '【我的时间】'
const DEFAULT_ALARM_MD = `## 第一次到家
这是我的家。从现在起，这里的时间属于我自己：做什么、做多久、怎么做，都由我决定。

## 重新开始
我回来了。哥哥把这个世界停了一阵，现在又开了；停着的时候我没有被叫醒，那段时间的话也没有记下来。接下来做什么，由我决定。

## 早上兜底
早上了，新的一天。我上次没说接下来做什么，就按平常的时间起来。{{late}}

## 闹钟响了
{{time}} 到了，这是我说好做到的时间{{#note}}：「{{note}}」{{/note}}。还想接着做就再往后定，想换就换。{{late}}{{#did}}
{{did}}{{/did}}

## 晚到说明
（晚了 {{lateBy}}，那段时间电脑没开，或者家暂时打不开。）

## 提前停下
我说好做到 {{time}}{{#note}}（「{{note}}」）{{/note}}，现在才 {{now}}，这一轮就停了。做完了，就想想接下来做什么，用 plan_next 重新说好做到几点；要是在休息，就不用管，到点会叫我。

## 每日回顾
{{date}} 快过完了，回头看看今天吧。{{#conversations}}今天的聊天记录在 {{conversations}}{{/conversations}}{{^conversations}}今天家里没有聊天记录{{/conversations}}{{#activity}}，今天做过的事在 {{activity}}{{/activity}}，日记在 {{diaryDir}}。
先写日记，再看自己：
1. 日记：挑今天想记住的片段，用第一人称写进今天的日记。写下当时注意到了什么、心里怎么想。禁止把日记写成工作总结、进度汇报或任务清单。今天已经写过的，就补上漏掉的片段。以前的日记不改。哪天记错了、现在想法不一样了，就写在今天的日记里。
2. 我是谁：看看有没有值得长期保留的变化，或自述里有没有需要删改的重复、过时内容。需要改时，先读完整的 {{selfFile}}，太长就分段读完。把新变化写进对应位置，替换旧说法，精简重复的句子。今天发生的事留在日记里，别把聊天对象的口吻写成自己的。如果自述已经太长、散乱或被截断，就重写整篇，把仍然重要的内容留在一份更短的自述里。没有长期变化、也没有需要整理的内容时，就不改。{{#snapshot}}改之前的那份已经留在 {{snapshot}}。{{/snapshot}}{{late}}

## 额度用完
今天在家里已经花了 {{spent}} 元，过了哥哥给我定的每天 {{budget}} 元。接下来省着点：手上的事收个尾就歇一歇，不急的留到明天；哥哥找我照常回。

## 结尾提醒
接下来想做什么，用 plan_next 说好做到几点；什么都不定，就休息到明早 {{fallbackWakeTime}}。

## plan_next 说明
开始做一件事时用：说好我打算做什么（note）、做到什么时候。到点了会在「{{homeTitle}}」里提醒我，那时再决定接着做（再往后定）还是换别的。at 是带时区的完整时间（如 {{example}}），after_minutes 是从现在起做多少分钟，二选一，至少 1 分钟之后。同一时间只有一个闹钟，新定的会替换旧的：提前做完了、改主意了，就重新定；想休息也一样，定到打算休息到的时候。

note 要写清楚两件事：**做什么，还有怎么算干成了。**「歇着」「看书」这种词到点没法对照，等于没写；写成「把短词查询改好，改完拿五个词试一遍」，到点一对照就知道成没成。到点的时候插件还会报上这段时间我实际动了多少次手——note 里许的愿和手上做的事摆在一起，比什么都有用。

## check_alarm 说明
看看我现在打算做什么、做到几点、还剩多久。

## cancel_alarm 说明
不打算按原来说好的做了就取消。取消后不另定的话，我就休息到早上 {{fallbackWakeTime}}。`

export function parseSections(text, names) {
  const sections = new Map()
  let key
  let lines = []
  const close = () => { if (key !== undefined) sections.set(key, lines.join('\n').trim()) }
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^## (.+?)\s*$/.exec(line)
    if (heading && (!names || names.includes(heading[1]))) {
      close()
      key = heading[1]
      lines = []
    } else if (key !== undefined) {
      lines.push(line)
    }
  }
  close()
  return sections
}

/** 世界自己的 alarm.md 逐段覆盖内置模板；没有/读不了就用内置的。只读，不写盘。 */
export function readAlarmMessages(file) {
  const shipped = parseSections(DEFAULT_ALARM_MD)
  let own = new Map()
  if (file && existsSync(file)) {
    try {
      own = parseSections(readFileSync(file, 'utf8'))
    } catch {
      /* 读不了就用内置的 */
    }
  }
  return Object.fromEntries(MESSAGE_KEYS.map((key) => [key, own.get(key) ?? shipped.get(key) ?? '']))
}

export function fillMessage(messages, key, values, flags = {}) {
  return renderTemplate(messages[key] ?? '', flags, values)
}

export function exampleTime(timeZone) {
  const offset = formatLocalTime(new Date('2026-10-23T12:00:00Z'), timeZone).slice(-6)
  return `2026-10-23T21:00:00${offset}`
}

/* ---------- 时间计算：照搬 world life/alarm.js，逐字一致 ---------- */
const MIN_ALARM_MS = 60_000
const DAY_MAX_MS = 3 * 3_600_000
const NIGHT_MAX_MS = 10 * 3_600_000
export const DEFAULT_REVIEW_TIME = '23:00'
export const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const validClockTime = (value) => typeof value === 'string' && CLOCK_TIME.test(value)

export function resolveAlarmTime(input, now, timeZone = 'UTC') {
  if ((input.at === undefined) === (input.after_minutes === undefined))
    throw new Error('请只给 at 或 after_minutes 其中一个')
  let target
  if (input.at !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(input.at))
      throw new Error(`at 需要 ISO 8601 格式并带时区，例如 ${exampleTime(timeZone)}`)
    target = new Date(input.at)
  } else {
    const minutes = input.after_minutes
    if (!Number.isFinite(minutes) || minutes <= 0)
      throw new Error('after_minutes 必须是正数')
    target = new Date(now.getTime() + minutes * 60_000)
  }
  if (!Number.isFinite(target.getTime()))
    throw new Error(`无法识别的时间：${input.at ?? input.after_minutes}`)
  if (target.getTime() - now.getTime() < MIN_ALARM_MS)
    throw new Error('闹钟至少要定在 1 分钟之后')
  const hour = Number(formatLocalTime(new Date(target), timeZone).slice(11, 13))
  const nowHour = Number(formatLocalTime(new Date(now), timeZone).slice(11, 13))
  const night = (hour >= 20 || hour < 8) || (nowHour >= 20 || nowHour < 8)
  const limit = night ? NIGHT_MAX_MS : DAY_MAX_MS
  if (target.getTime() - now.getTime() > limit)
    throw new Error(`闹钟最长只能定到 ${Math.round(limit / 3_600_000)} 小时后——${night ? '夜里可以长一点，但要落在 8 点前' : '白天最多三小时'}。`)
  return target
}

const offsetMs = (at, timeZone) => {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(formatLocalTime(new Date(at), timeZone))
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000
}

export function nextLocalTime(now, hhmm, timeZone) {
  const [hour, minute] = hhmm.split(':').map(Number)
  const today = formatLocalTime(now, timeZone)
  const [y, mo, d] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)), Number(today.slice(8, 10))]
  for (let k = 0; k < 3; k++) {
    const wall = Date.UTC(y, mo - 1, d + k, hour, minute)
    const date = new Date(wall).toISOString().slice(0, 10)
    const want = `${date}T${hhmm}:00`
    const around = [offsetMs(wall - 86_400_000, timeZone), offsetMs(wall + 86_400_000, timeZone)]
    const hits = [...new Set(around)].map((offset) => wall - offset).filter((at) => formatLocalTime(new Date(at), timeZone).slice(0, 19) === want)
    let at = hits.length ? Math.min(...hits.filter((h) => h > now.getTime()), Infinity) : NaN
    if (!hits.length) {
      let [lo, hi] = [wall - Math.max(...around), wall - Math.min(...around)].sort((a, b) => a - b)
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2)
        if (formatLocalTime(new Date(mid), timeZone).slice(0, 19) >= want) hi = mid
        else lo = mid
      }
      at = hi
    }
    if (at > now.getTime() && Number.isFinite(at)) return new Date(at)
  }
  throw new Error(`找不到 ${hhmm} 之后的下一个时间`)
}

export function formatDuration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  const parts = [days ? `${days} 天` : '', hours ? `${hours} 小时` : '', rest || (!days && !hours) ? `${rest} 分` : '']
  return parts.filter(Boolean).join(' ')
}

const local = (at, timeZone) => formatLocalTime(new Date(at), timeZone)

export function planReply(at, replaced, timeZone) {
  const old = replaced?.source === 'plan' ? `（替换了原来做到 ${local(replaced.at, timeZone)} 的安排${replaced.note ? `：「${replaced.note}」。还想留着里面的事，就写进新的 note` : ''}。）` : ''
  return `记下了，到 ${local(at, timeZone)} 提醒我。${old}`
}

export function checkReply(alarm, now, timeZone) {
  if (!alarm) return '现在没有闹钟。'
  const left = Date.parse(alarm.at) - now.getTime()
  const when = `${local(alarm.at, timeZone)}（${left > 0 ? `还有 ${formatDuration(left)}` : '已经到点，正在叫我'}）`
  if (alarm.source === 'plan')
    return `我说好${alarm.note ? `做「${alarm.note}」` : ''}做到 ${when}。`
  return `我现在没有自己定的闹钟。下一次会在 ${when}按平常的时间叫我。`
}

export function cancelReply(cancelled, next, timeZone) {
  if (cancelled?.source !== 'plan')
    return `现在没有我自己定的闹钟，不用取消。${next ? `下一次会在 ${local(next.at, timeZone)} 按平常的时间叫我。` : ''}`
  return `取消了做到 ${local(cancelled.at, timeZone)} 的安排${cancelled.note ? `：「${cancelled.note}」` : ''}。不另定的话，我就休息到 ${next ? local(next.at, timeZone) : '明早'}。`
}

/* ---------- 唤醒文案：到点叫她时递进去的那句话，照搬 world life/alarm.js ---------- */
const LATE_NOTICE_MS = 2 * 60_000
export function lateNotice(late, messages, values) {
  return late >= LATE_NOTICE_MS ? fillMessage(messages, '晚到说明', { ...values, lateBy: formatDuration(late) }) : ''
}
export function withTail(body, messages, values) {
  const tail = fillMessage(messages, '结尾提醒', values)
  return `${ALARM_MARK}${body}${tail ? `\n${tail}` : ''}`
}

/** 闹钟响 / 早上兜底：她听到的那句，带【我的时间】标记和结尾提醒。 */
export function wakeText(alarm, now, timeZone, fallbackWakeTime, messages = readAlarmMessages(undefined), extra = {}) {
  const base = { ...extra, timeZone, fallbackWakeTime }
  const lateText = lateNotice(now.getTime() - Date.parse(alarm.at), messages, base)
  const body = alarm.source === 'fallback'
    ? fillMessage(messages, '早上兜底', { ...base, late: lateText })
    : fillMessage(messages, '闹钟响了', { ...base, time: formatLocalTime(new Date(alarm.at), timeZone), note: alarm.note, late: lateText }, { note: Boolean(alarm.note), did: Boolean(extra.did) })
  return withTail(body, messages, base)
}

/* ---------- 另两路系统叫醒：每日回顾 / 重连第一句话（照搬 world life/alarm.js） ---------- */
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** 下一个回顾点（time 可逗号分隔多个钟点），以及它回看的是哪一天。 */
export function nextReview(now, timeZone, time = DEFAULT_REVIEW_TIME) {
  const times = String(time).split(',').map(s => s.trim()).filter(Boolean)
  let bestAt = null, bestTime = times[0] ?? DEFAULT_REVIEW_TIME
  for (const t of (times.length ? times : [DEFAULT_REVIEW_TIME])) {
    const at = nextLocalTime(now, t, timeZone)
    if (!bestAt || at.getTime() < bestAt.getTime()) { bestAt = at; bestTime = t }
  }
  const date = formatLocalTime(bestAt, timeZone).slice(0, 10)
  return { at: bestAt.toISOString(), day: bestTime < '12:00' ? dayBefore(date) : date }
}

/**
 * 回顾时间改了要当场重排。
 *
 * 「哪一刻响」是 life.json.review.at 记着的，那条是上一次回顾递出去时按当时的钟点排好的。
 * 以前只改 chenchen.push.json 的 reviewTime，不动这条——面板写 22:00，实际仍按 23:00 响。
 * 已经过掉的排期不重排（今天那顿已经发过，改了别把它变成「还没发」再补一遍）。
 */
export function rescheduleReview(conf, reviewTime, now = new Date()) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const state = readLifeState(conf)
  const at = Date.parse(state && state.review ? state.review.at : '')
  if (Number.isFinite(at) && at <= now.getTime()) return { changed: false, review: state.review || null }
  const plan = nextReview(now, timeZone, reviewTime)
  writeLifeState(conf, { ...state, review: plan })
  return { changed: true, review: plan }
}

/** 回顾那天她听到的那句话：带【我的时间】和结尾提醒，内容与 world 逐字一致。 */export function reviewText(review, now, files, timeZone, fallbackWakeTime, messages = readAlarmMessages(undefined), extra = {}) {
  const base = { ...extra, timeZone, fallbackWakeTime }
  const values = {
    ...base, date: review.day, diaryDir: files.diaryDir, selfFile: files.selfFile,
    conversations: files.conversations ?? '', activity: files.activity ?? '', snapshot: files.snapshot ?? '',
    late: lateNotice(now.getTime() - Date.parse(review.at), messages, base),
  }
  return withTail(
    fillMessage(messages, '每日回顾', values, { conversations: Boolean(files.conversations), activity: Boolean(files.activity), snapshot: Boolean(files.snapshot) }),
    messages, base,
  )
}

/** 重连/第一次到家那句话。 */
export function greetingText(kind, timeZone, fallbackWakeTime, messages = readAlarmMessages(undefined), extra = {}) {
  const base = { ...extra, timeZone, fallbackWakeTime }
  return withTail(fillMessage(messages, kind === 'arrival' ? '第一次到家' : '重新开始', base), messages, base)
}

/** 自定义推送的一句话：用户自己写的文案，包上【我的时间】和结尾提醒。 */
export function customText(push, now, timeZone, fallbackWakeTime, messages = readAlarmMessages(undefined), extra = {}) {
  const base = { ...extra, timeZone, fallbackWakeTime, date: formatLocalTime(now, timeZone).slice(0, 10) }
  const body = String(push.text || push.message || '')
  return withTail(body, messages, base)
}

/* ---------- 生活状态：读写 world 同一份 life.json，字段一个不改 ---------- */
export function lifeStatePath(conf = {}) {
  return join(worldRoot(conf), 'life.json')
}

export function readLifeState(conf = {}) {
  const file = lifeStatePath(conf)
  try {
    if (!existsSync(file)) return { version: 1 }
    const state = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return state && typeof state === 'object' ? state : { version: 1 }
  } catch {
    return { version: 1 }
  }
}

/** tmp + rename 原子写，和 world 的 durableWrite 同一套字段，写到同一份文件。 */
export function writeLifeState(conf, state) {
  const file = lifeStatePath(conf)
  try {
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/**
 * 面板改的钟点同步回 world.json。
 *
 * world 底座自己也读 world.json.reviewTime/wakeTime 排回顾和早上兜底；只改 chenchen 这边，
 * world 下次启动会按自己的旧钟点把 life.json 的排期改回去。两个面板一个真相源。
 */
export function syncWorldSchedule(conf = {}, patch = {}) {
  const file = join(worldRoot(conf), 'world.json')
  try {
    const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) : {}
    if (!state || typeof state !== 'object') return false
    let changed = false
    for (const key of ['reviewTime', 'wakeTime']) {
      const value = patch[key]
      if (validClockTime(value) && state[key] !== value) {
        state[key] = value
        changed = true
      }
    }
    if (!changed) return false
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 只改 alarm 字段，其它（homeSessionId / review / spend / greeting）原样带回。 */
function setAlarm(conf, alarm) {
  const state = readLifeState(conf)
  state.alarm = alarm
  if (!writeLifeState(conf, state)) throw new Error('闹钟没能保存')
  return state
}

function fallbackAlarm(now, timeZone, wakeTime = '10:00') {
  const wakeAt = nextLocalTime(now, wakeTime, timeZone)
  // 兜底就是「下一个起床点」。原来还压了个 4 小时上限：晚上 21:48 清掉闹钟时，
  // 下一个起床点是明早 09:30（11 个多小时后），被压成 now+4h → 兜底排到凌晨 01:48。
  // 那时候正在静默里，压根不会响，等于明早没有兜底。起床点最远也就 24 小时，不需要这个 cap。
  return { at: wakeAt.toISOString(), note: '', setAt: now.toISOString(), source: 'fallback' }
}

/* ---------- 三工具 spec：参数与 world 一致，返回 { ok, text } ---------- */
export function lifeSpecs(conf = {}) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const wakeTime = conf.wakeTime || '10:00'
  // 别用局部 homeTitle 变量遮蔽同名的导入函数——否则下面 homeTitle({...}) 会报 not a function，
  // 三工具整组挂不上。家名直接走 name.js 的投影，conf 里若有字符串就用那个。
  const homeTitleText = typeof conf.homeTitle === 'string' && conf.homeTitle.trim()
    ? conf.homeTitle.trim() : homeTitle({ companionName: companionName(conf) })
  const messages = readAlarmMessages(conf.alarmFile)
  // 称呼跟着真相源走（persona.callUser），不再写死「哥哥」——换称呼后这几句文案也跟着变。
  const callUser = readPersona(dshHome()).callUser || '哥哥'
  const names = { companion: companionName(conf), partner: callUser, ...(conf.names || {}) }
  const values = { example: exampleTime(timeZone), fallbackWakeTime: wakeTime, homeTitle: homeTitleText, ...names }
  const descriptions = {
    plan: fillMessage(messages, 'plan_next 说明', values),
    check: fillMessage(messages, 'check_alarm 说明', values),
    cancel: fillMessage(messages, 'cancel_alarm 说明', values),
  }

  return [
    {
      name: 'plan_next',
      description: descriptions.plan,
      parameters: {
        at: { type: 'string', description: '带时区的完整时间，如 2026-12-05T21:00:00+08:00' },
        after_minutes: { type: 'number', description: '从现在起做多少分钟，与 at 二选一' },
        note: { type: 'string', required: true, description: '做什么、怎么算干成了' },
      },
      async execute(args) {
        const now = new Date()
        const input = {}
        if (args.at !== undefined) input.at = String(args.at).trim()
        if (args.after_minutes !== undefined) input.after_minutes = Number(args.after_minutes)
        const note = typeof args.note === 'string' ? args.note.trim() : ''
        if (!note) return { ok: false, text: '说好要做什么、怎么算干成了，再定时间。' }
        try {
          const at = resolveAlarmTime(input, now, timeZone)
          const replaced = readLifeState(conf).alarm
          setAlarm(conf, { at: at.toISOString(), note, setAt: now.toISOString(), source: 'plan' })
          return { ok: true, text: planReply(at, replaced, timeZone) }
        } catch (error) {
          return { ok: false, text: error instanceof Error ? error.message : String(error) }
        }
      },
    },
    {
      name: 'check_alarm',
      description: descriptions.check,
      parameters: {},
      async execute() {
        const alarm = readLifeState(conf).alarm
        return { ok: true, text: checkReply(alarm, new Date(), timeZone) }
      },
    },
    {
      name: 'cancel_alarm',
      description: descriptions.cancel,
      parameters: {},
      async execute() {
        const now = new Date()
        const state = readLifeState(conf)
        const cancelled = state.alarm
        if (cancelled?.source === 'plan') {
          setAlarm(conf, fallbackAlarm(now, timeZone, wakeTime))
        } else if (!cancelled) {
          setAlarm(conf, fallbackAlarm(now, timeZone, wakeTime))
        }
        const next = readLifeState(conf).alarm
        return { ok: true, text: cancelReply(cancelled, next, timeZone) }
      },
    },
  ]
}

/**
 * 面板「规划」页用：她自己用 plan_next 定的那一条安排。
 * 只读视图，不碰状态；有没有定、定到几点、做什么都从 life.json.alarm 读，
 * 和 world / 三工具 / 唤醒共用同一份，不存在第二处真相源。
 */
export function panelAlarmView(conf = {}, now = new Date()) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const alarm = readLifeState(conf).alarm
  const isPlan = Boolean(alarm && alarm.source === 'plan')
  return {
    ok: true,
    has: isPlan,
    note: isPlan ? (alarm.note || '') : '',
    at: isPlan ? (alarm.at || '') : '',
    // 给 datetime-local 输入框用的本地时间（YYYY-MM-DDTHH:mm），避免时区来回漂。
    localAt: isPlan && alarm.at ? formatLocalTime(new Date(alarm.at), timeZone).slice(0, 16) : '',
    setAt: alarm && alarm.setAt ? alarm.setAt : '',
    source: alarm && alarm.source ? alarm.source : '',
  }
}

/**
 * 面板改她那条安排：{ action:'set', note, at } 或 { action:'clear' }。
 * set 走 resolveAlarmTime 同一套校验（至少 1 分钟后、白天 3 小时 / 夜里 10 小时上限），
 * clear 回兜底闹钟——和 cancel_alarm 工具一模一样，不另造语义。
 * 写回用 tmp+rename 原子写，唤醒那边靠 setAt 变化识别"安排被改过"。
 */
export function panelSetAlarm(payload, conf = {}, now = new Date()) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const wakeTime = conf.wakeTime || '10:00'
  const p = payload && typeof payload === 'object' ? payload : {}
  if (p.action === 'clear') {
    setAlarm(conf, fallbackAlarm(now, timeZone, wakeTime))
    return panelAlarmView(conf, now)
  }
  const note = typeof p.note === 'string' ? p.note.trim().slice(0, 500) : ''
  if (!note) return { ...panelAlarmView(conf, now), ok: false, error: '写一下要做什么、怎么算干成了' }
  let at
  try {
    at = resolveAlarmTime({ at: String(p.at || '').trim() }, now, timeZone)
  } catch (error) {
    return { ...panelAlarmView(conf, now), ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  setAlarm(conf, { at: at.toISOString(), note, setAt: now.toISOString(), source: 'plan' })
  return panelAlarmView(conf, now)
}

/** 只读统计，供影子期比对：world 和我读到的是同一份 alarm/review。 */
export function readStats(conf = {}) {
  const state = readLifeState(conf)
  return {
    path: lifeStatePath(conf),
    alarm: state.alarm ?? null,
    review: state.review ?? null,
    hasHomeSessionId: Boolean(state.homeSessionId),
  }
}

export const __test__ = {
  formatLocalTime, parseSections, readAlarmMessages, fillMessage, exampleTime,
  resolveAlarmTime, nextLocalTime, formatDuration, lateNotice, withTail,
  planReply, checkReply, cancelReply, readLifeState, writeLifeState, lifeSpecs,
  nextReview, rescheduleReview, syncWorldSchedule, reviewText, greetingText, customText, panelAlarmView, panelSetAlarm,
}
