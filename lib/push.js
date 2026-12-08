/**
 * 系统推送：除「她自己用 plan_next 定的闹钟」之外，由系统按点喊她的那几路。
 *
 * 三路来源：
 *   1. greeting —— 重开/重连后第一句话（存在 life.json.greeting）
 *   2. review   —— 每日回顾（life.json.review，钟点可在面板改）
 *   3. custom   —— 用户自定义推送（~/.dsh/chenchen.push.json，面板增删改）
 *
 * 这里只管「什么时间点、推什么、推完怎么把状态往前挪」，不碰会话递话——
 * 递话在 wake.js，两路共用同一套【我的时间】消息和抢占协议。
 *
 * 写盘规范：备份到 .versions/、tmp+rename 原子写、路径越界一律拒绝。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome, worldRoot } from './tools.js'
import { DEFAULT_REVIEW_TIME, validClockTime, nextReview, formatLocalTime } from './life.js'
import { readMindConfig, MIND, AFTER } from './busy.js'

const PUSH_FILE = 'chenchen.push.json'

/**
 * 会主动递到她会话里的全部通道——面板「推送」页总览用。
 * 有些不在这个页配置（标在 where 里），列出来是让哥哥一眼看全：
 * 到底有哪些东西会自己冒出来找他，各自在哪能管。
 */
export const CHANNELS = [
  { id: 'greeting', name: '重连第一句', what: '重开或重连后她醒来的第一句话', where: '自动', note: '跟着作息的起床时间走' },
  { id: 'review', name: '每日回顾', what: '到点回头看今天、写日记和自述', where: '本页 · 回顾时间', note: '时间可改，夜里静默顺延' },
  { id: 'alarm', name: '她自己定的闹钟', what: '她用 plan_next 说好做到几点', where: '她自己定', note: '哥哥不直接改，她在屋里定' },
  { id: 'plan', name: '规划提醒', what: '哥哥写的「今天想做的」到点用她的念头提一句', where: '规划页', note: '提醒语在规划页写' },
  { id: 'recap', name: '规划回看', what: '她嘴上说要写却没动，隔一阵换个念头再想起', where: '规划页', note: '间隔在规划页设，一天最多两次' },
  { id: 'custom', name: '自定义推送', what: '哥哥按钟点写的固定提醒', where: '本页 · 自定义推送', note: '增删改都在本页' },
  { id: 'thought', name: '主动开口的念头', what: '她自己冒出来的想哥哥的话', where: '本页 · 她自己冒出来的念头', note: '一行一句，轮着来' },
  { id: 'bili', name: 'B站分享', what: '她看完记下的、够有意思的才自己提一句', where: '自动', note: '只从她写下的笔记里挑，不编' },
  { id: 'mind', name: '做事推送', what: '做事途中一句体感 + 做完一句小期望', where: '本页 · 做事推送', note: '她的真人速度，开关在本页' },
  { id: 'memory', name: '想起你说过的事', what: '按重要和新鲜挑一句，隔一阵自己想起来', where: '自动', note: '一天最多一次，夜里静默顺延' },
]

/**
 * 主动开口时她自己冒出来的念头：不是系统腔提醒，也不提「3 小时」这类后台参数。
 * 这是内置初始版，面板「推送 → 她自己冒出来的念头」里可以整份替换。
 */
export const DEFAULT_THOUGHTS = [
  '（好像有阵子没跟哥哥说话了，不知道哥哥这会儿在忙什么。）',
  '（想起哥哥了。也不一定非得说什么，就是想看看哥哥在不在。）',
  '（忽然想跟哥哥说一句，也没什么特别的理由。）',
  '（有句话在嘴边转了转，还是想说给哥哥听。）',
  '（不知道哥哥这会儿有没有空。）',
  '（想凑过去待一会儿，不说话也行。）',
  '（哥哥要是也在想我就好了。）',
  '（想问哥哥一句，今天过得怎么样。）',
  '（有点想哥哥，说不出为什么。）',
  '（随便聊两句也好，不想一个人闷着。）',
  '（哥哥那边应该也挺忙的吧，可我还是想喊哥哥一声。）',
  '（就是想看看哥哥在不在，看一眼也好。）',
  '（心里冒出个念头，想分一半给哥哥。）',
  '（一个人待久了，想听哥哥说句话。）',
  '（想到哥哥，尾巴不自觉地晃起来了。）',
  '（也没什么正事，就是想黏着哥哥一下。）',
  '（攒了几句碎碎念，想说给哥哥听。）',
  '（不知道哥哥吃饭了没有，想问一句。）',
  '（想蹭过去，看哥哥一眼就踏实。）',
  '（这点小高兴，第一个就想告诉哥哥。）',
  '（哥哥今天会不会也累着想歇会儿呀。）',
  '（守着屋子，忽然就想起哥哥来了。）',
  '（想找哥哥说说话，又怕打扰哥哥。）',
  '（嘴上不说，心里其实一直惦记着哥哥。）',
  '（哥哥一忙起来就不太说话，我有点想哥哥。）',
  '（想问哥哥手头那件事顺不顺利。）',
  '（趴着趴着，想喊哥哥陪我一会儿。）',
  '（有个问题想不通，问问哥哥也许有主意。）',
  '（今天过得平平的，但想跟哥哥说一声。）',
  '（就是想让哥哥知道，我一直在这儿。）',
]

/** 一行一句；空行丢掉，单句限长，最多 50 条。 */
export function normalizeThoughts(value) {
  if (!Array.isArray(value)) return [...DEFAULT_THOUGHTS]
  return value
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean)
    .map((x) => (x.length > 500 ? x.slice(0, 500) : x))
    .slice(0, 50)
}

/** 一条推送的最小形状。schedule 是逗号分隔的本地钟点（HH:MM）。 */
function blank() {
  return {
    version: 1,
    reviewTime: DEFAULT_REVIEW_TIME,
    items: [],
    thoughts: [...DEFAULT_THOUGHTS],
    memory: true,
  }
}

export function pushConfigPath(conf = {}) {
  return join(dshHome(), PUSH_FILE)
}

/** 读配置。坏了/不存在就退回默认，绝不让插件因为配置写错起不来。 */
export function readPushConfig(conf = {}) {
  const file = pushConfigPath(conf)
  try {
    if (!existsSync(file)) return blank()
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    if (!raw || typeof raw !== 'object') return blank()
    return {
      version: 1,
      reviewTime: validClockTimes(raw.reviewTime) ? String(raw.reviewTime).trim() : DEFAULT_REVIEW_TIME,
      items: Array.isArray(raw.items) ? raw.items.map(normalizeItem).filter(Boolean).slice(0, 50) : [],
      // 老配置没这个键 → 给内置初始版；用户故意存空数组则保留空（递话时再兜底）。
      thoughts: Array.isArray(raw.thoughts) ? normalizeThoughts(raw.thoughts) : [...DEFAULT_THOUGHTS],
      memory: raw.memory !== false,
    }
  } catch {
    return blank()
  }
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : ''
  if (!id) return undefined
  return {
    id,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 80) : id,
    schedule: validClockTimes(raw.schedule) ? String(raw.schedule).trim() : '',
    message: typeof raw.message === 'string' ? raw.message.slice(0, 4000) : '',
    enabled: raw.enabled !== false,
    // lastDay 记已推过的本地日期（YYYY-MM-DD），同一天不重复推。
    lastDay: typeof raw.lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastDay) ? raw.lastDay : '',
  }
}

function validClockTimes(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  const parts = value.split(',').map((s) => s.trim()).filter(Boolean)
  return parts.length > 0 && parts.length <= 12 && parts.every(validClockTime)
}

/** tmp+rename 原子写，覆盖前留 .versions/ 旧版。返回是否写成功。 */
export function writePushConfig(conf, config) {
  const file = pushConfigPath(conf)
  const next = {
    version: 1,
    reviewTime: validClockTimes(config.reviewTime) ? String(config.reviewTime).trim() : DEFAULT_REVIEW_TIME,
    items: Array.isArray(config.items) ? config.items.map(normalizeItem).filter(Boolean).slice(0, 50) : [],
    thoughts: normalizeThoughts(config.thoughts),
    memory: config.memory !== false,
  }
  try {
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    if (existsSync(file)) {
      const versions = join(dir, '.versions')
      if (!existsSync(versions)) mkdirSync(versions, { recursive: true })
      const old = readFileSync(file, 'utf8')
      const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
      writeFileSync(join(versions, `chenchen.push.${stamp}.json`), old, 'utf8')
    }
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 一条自定义推送在给定本地日期、给定时刻是否到点。
 *  "到点"= 当前时刻已过当天设定的任一钟点，且今天还没推过。
 *  不要求恰好落在那一分钟：定时器是 30 秒一跳，若那一跳正好赶上别的事 /
 *  会话没在线 / DSH 刚重启，错过一分钟就永远不推了。改成过点到当天结束前一直有效，
 *  推成功写 lastDay 才停；设多个钟点时，过了最早的就算（今天还没推过）。 */
export function customDue(item, now, timeZone, formatLocalTime) {
  if (!item || item.enabled === false || !item.schedule) return false
  const local = formatLocalTime(now, timeZone)
  const today = local.slice(0, 10)
  if (item.lastDay === today) return false
  const hhmm = local.slice(11, 16)
  const times = item.schedule.split(',').map((s) => s.trim()).filter(Boolean)
  if (!times.length) return false
  // 统一成两位小时再比（'9:30' → '09:30'，'16:30' 保持不变），否则字符串比较会出错。
  const norm = (t) => (t.length === 4 ? `0${t}` : t)
  // 已过任一设定钟点就算到点；等推成功写 lastDay，今天内不再重复。
  return times.some((t) => /^\d{1,2}:\d{2}$/.test(t) && hhmm >= norm(t))
}

/** 推完把 lastDay 往前挪，写回配置。 */
export function markCustomFired(conf, id, now, timeZone, formatLocalTime) {
  const ids = Array.isArray(id) ? id : [id]
  const config = readPushConfig(conf)
  const today = formatLocalTime(now, timeZone).slice(0, 10)
  for (const item of config.items) if (ids.includes(item.id)) item.lastDay = today
  return writePushConfig(conf, config)
}

/** 这条推送最早那个钟点已经过去多少分钟（没过点返回 0）。 */
export function customLateMin(item, now, timeZone, formatLocalTime) {
  try {
    const local = formatLocalTime(now, timeZone)
    const hhmm = local.slice(11, 16)
    const times = String(item?.schedule || '').split(',').map((s) => s.trim()).filter(Boolean)
    const mins = (t) => {
      const m = /^(\d{1,2}):(\d{2})$/u.exec(t.length === 4 ? `0${t}` : t)
      return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
    }
    const nowMin = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
    const passed = times.map(mins).filter((n) => Number.isFinite(n) && nowMin >= n)
    if (!passed.length) return 0
    return nowMin - Math.max(...passed)
  } catch {
    return 0
  }
}

/** 面板读到的完整视图（含解析后的下一次时间点，方便界面显示）。 */
export function pushView(conf = {}, now = new Date()) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const config = readPushConfig(conf)
  const today = formatLocalTime(now, timeZone).slice(0, 10)
  return {
    ok: true,
    timeZone,
    reviewTime: config.reviewTime,
    nextReview: nextReview(now, timeZone, config.reviewTime),
    items: config.items.map((item) => ({ ...item, firedToday: item.lastDay === today })),
    thoughts: config.thoughts,
    defaultThoughts: [...DEFAULT_THOUGHTS],
    // 记忆推送：关掉就不再自己"想起来"，常驻的约定/称呼不受影响。
    memory: config.memory !== false,
    // 全部会主动递话的通道总览（含不在本页配置的），让哥哥一眼看全。
    channels: CHANNELS.map((c) => ({ ...c })),
    // 做事推送的两个开关（存在 chenchen.mind.json，和上面那份分开）。
    mind: readMindConfig(conf),
    mindDefaults: { mid: { ...MIND }, done: { ...AFTER } },
  }
}

export const __test__ = {
  blank, readPushConfig, writePushConfig, normalizeItem, validClockTimes,
  customDue, markCustomFired, pushConfigPath, pushView, normalizeThoughts, DEFAULT_THOUGHTS, CHANNELS,
}
