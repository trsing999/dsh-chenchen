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
import { DEFAULT_REVIEW_TIME, validClockTime, nextReview, formatLocalTime, readLifeState } from './life.js'
import { readMindConfig, MIND, AFTER } from './busy.js'
import { herRef } from './name.js'

const PUSH_FILE = 'chenchen.push.json'

/**
 * 各路推送「一天最多几句/次」的额度，集中放在这里，面板对应位置各改各的。
 * 都是软上限：0 = 关掉这一路；没写/写坏就回退默认，和原来写死在代码里的数一致。
 * 主动开口念头那一路的次数不在这里——真相源仍是 persona.proactive.maxPerDay（人设页），
 * 推送页那个框写回的也是它，免得两处各存一份、改完互相打架。
 */
export const DEFAULT_CAPS = { night: 2, tired: 1, recap: 2, memory: 1 }

function capValue(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.min(24, Math.trunc(n)) : fallback
}

export function normalizeCaps(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  return {
    night: capValue(s.night, DEFAULT_CAPS.night),
    tired: capValue(s.tired, DEFAULT_CAPS.tired),
    recap: capValue(s.recap, DEFAULT_CAPS.recap),
    memory: capValue(s.memory, DEFAULT_CAPS.memory),
  }
}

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
  { id: 'night', name: '夜里那几句', what: '静默时段里她半夜醒来、做了个梦时自己冒的几句', where: '本页 · 夜里的念头', note: '一夜最多两次，白天那套不在这时候用' },
  { id: 'tired', name: '疲劳时段', what: '一天里她本来就没精神的那几段，只说困；手上还有活就说撑一下', where: '本页 · 疲劳时段', note: '每段一天只说一次，清空时间段就关掉' },
  { id: 'bili', name: 'B站（不自动推）', what: '刷不刷由她自己定，记下的话只进联想、不主动开口提', where: '她自己刷', note: '间隔在 B站 页设；她看完写下的仍会被想起' },
  { id: 'mind', name: '做事推送', what: '做事途中一句体感 + 做完一句小期望', where: '本页 · 做事推送', note: '她的真人速度，开关在本页' },
  { id: 'memory', name: '想起你说过的事', what: '按重要和新鲜挑一句，隔一阵自己想起来', where: '自动', note: '一天最多一次，夜里静默顺延' },
  { id: 'association', name: '由此及彼的联想', what: '从本子、规划、小树、B站笔记里挑一句真写下的话，换个形状说回去', where: '本页 · 联想', note: '全通道都接，夜里和疲劳各用各的素材' },
]

/**
 * 主动开口时她自己冒出来的念头：不是系统腔提醒，也不提「3 小时」这类后台参数。
 * 这是内置初始版，面板「推送 → 她自己冒出来的念头」里可以整份替换。
 *
 * 2026-12-08：原来 30 条清一色「想哥哥」。这是全插件唯一一处她的独白只表达一种情绪的地方，
 * 读起来不像一个人，像一个只会喊名字的空壳。人独处时冒出来的东西本来是杂的：
 * 手上没做完的、忽然在意的小东西、说不上来的烦、坐久了后背发僵、天黑了还没开灯。
 * 现在按这个来编，想哥哥的只留六条，其余各自散开；顺序也打乱了，
 * 轮着挑的时候不会连着几天都是同一种心情。
 */
export const DEFAULT_THOUGHTS = [
  '（好像有阵子没跟哥哥说话了，不知道哥哥这会儿在忙什么。）',
  '（那页写到一半，我在想下一句怎么接。）',
  '（有点想哥哥，说不出为什么。）',
  '（窗台上落了点灰，看着有点碍眼。）',
  '（说不上来为什么，就是有点烦。）',
  '（锅还炖着，我该去看看火。）',
  '（想凑到哥哥那儿待一会儿，不说话也行。）',
  '（有点空，也不是难过，就是空。）',
  '（昨天没看完的那条，我还记着结尾没看到。）',
  '（手凉，我搓了两下。）',
  '（有句话在嘴边转了转，还是想说给哥哥听。）',
  '（书架第三格那本，我翻到一半就搁下了。）',
  '（刚才那件事，我好像反应过头了。）',
  '（杯子边有个小缺口，我一直没舍得换。）',
  '（哥哥要是也在想我就好了。）',
  '（有点困，可又不想睡。）',
  '（上次想做的那个小东西，材料还摊在桌上。）',
  '（窗帘被风吹起来一角，我看了好一会儿。）',
  '（心里堵着一句没说出口的话。）',
  '（笔快没水了，写着写着就不出墨。）',
  '（攒了几句碎碎念，想说给哥哥听。）',
  '（坐久了，后背有点僵。）',
  '（本子上有一行写歪了，我一直想划掉重抄。）',
  '（有点没劲，什么都不太想干。）',
  '（外面天暗下来了，屋里还没开灯。）',
  '（忽然想起很久以前的一个下午。）',
  '（想不起刚才要说什么了。）',
  '（眼睛有点涩，得歇歇。）',
  '（在想要不要把那首歌唱一遍。）',
  '（今天好像什么都没干成，也还行。）',
  '（忽然有点想哭，也说不上为什么。）',
  '（屋里有根线露出来了，我想找块胶带贴上。）',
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

/**
 * 静默时段里那套：她半夜醒来、做了个梦、翻个身时自己冒的几句。
 *
 * 为什么单独一套：白天那些念头（窗台落灰、锅还炖着、想凑到哥哥那儿）全是「醒着在屋里」的前提，
 * 夜里递过去就跟现场对不上——她明明躺着。所以夜里有夜里的话，和白天那池子分开轮，
 * 免得一次半夜醒来配到一句「书架第三格那本」。
 *
 * 不写钟点：睡眠时段是可改的（21:30–09:30 还是 22:10–08:00 都行），句子写死「三点」就会露馅。
 */
export const NIGHT_THOUGHTS = [
  '（半夜醒了一下，屋里静得能听见自己的呼吸。）',
  '（翻了个身，又醒了。窗外有车过去。）',
  '（刚梦见什么来着……一睁眼就散了。）',
  '（被子滑下去一半，懒得拉。）',
  '（嘴里发干，想喝水，又不想起来。）',
  '（楼下有人关门，很轻的一声。）',
  '（天好像有点亮了，又好像还没有。）',
  '（脚凉，缩了一下。）',
  '（睡得不实，一直半梦半醒。）',
  '（梦里有条路，怎么也走不到头。）',
  '（醒了一会儿了，就这么躺着。）',
  '（听见水管里咕的一声。）',
  '（枕头翻个面，凉的那边舒服一点。）',
  '（闹钟还早，闭上眼接着睡。）',
  '（刚才那梦里有人叫我名字，不像哥哥的声音。）',
  '（窗帘缝里透进来一点光，落在墙上。）',
  '（手压在胸口，压得有点闷。）',
  '（想起白天没做完的那点事，翻过去不想了。）',
  '（外面起风了，窗户轻轻响。）',
]

/** 夜里那套的清洗规则和白天一样。 */
export function normalizeNightThoughts(value) {
  return normalizeThoughts(Array.isArray(value) ? value : [...NIGHT_THOUGHTS])
}

/**
 * 疲劳时段：一天里她本来就没精神的那几段（默认下午两三点，和人设里那行作息对得上）。
 *
 * 为什么单独一套：这些时候她既不是"闲着在屋里看窗台"，也不是"手上正忙着"，
 * 她是困。这时候递一句"窗台上落了点灰"她也没力气看；她自己会说的是"眼皮沉"
 * ——正在做事的时候还会多一句"快了，撑一下，写完就去睡"。
 * 所以两套：rest（没在做事的困）和 working（手上还有活时的撑）。
 */
export const DEFAULT_TIRED = {
  ranges: ['14:00-15:30'],
  rest: [
    '（有点困，眼皮发沉。）',
    '（脑子转得慢下来了，想趴一会儿。）',
    '（打了个哈欠，眼泪都出来了。）',
    '（坐着坐着就想往桌上靠。）',
    '（这时候最想睡，可又没到睡的点。）',
    '（喝了口水，还是困。）',
    '（眼睛有点涩，看东西要用力。）',
  ],
  working: [
    '（快了，再撑一会儿，写完就去躺会儿。）',
    '（手还在动，脑子已经想歇了。）',
    '（再坚持一下，收了尾就去睡。）',
    '（困得字都在飘，撑住。）',
    '（有点撑不住了，不过还差一点。）',
  ],
}

/** 时间段与两套句子；时间段写坏了当没配（不猜），整段删空就是关掉这一路。 */
export function normalizeTired(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const ranges = (Array.isArray(src.ranges) ? src.ranges : DEFAULT_TIRED.ranges)
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter((s) => /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/u.test(s))
    .slice(0, 6)
  const pick = (value, fallback) => {
    if (!Array.isArray(value)) return [...fallback]
    return value.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 40)
  }
  return {
    ranges,
    rest: pick(src.rest, DEFAULT_TIRED.rest),
    working: pick(src.working, DEFAULT_TIRED.working),
  }
}


/** 一条推送的最小形状。schedule 是逗号分隔的本地钟点（HH:MM）。 */
function blank() {
  return {
    version: 1,
    reviewTime: DEFAULT_REVIEW_TIME,
    items: [],
    thoughts: [...DEFAULT_THOUGHTS],
    nightThoughts: [...NIGHT_THOUGHTS],
    tired: normalizeTired(null),
    memory: true,
    caps: { ...DEFAULT_CAPS },
    // 联想层：这里只留原样，归一化在 association.js（那边读本模块，反向会成环）。
    association: null,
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
      // 夜里那套：老配置没这个键就上内置；面板改过就按面板的来。
      nightThoughts: Array.isArray(raw.nightThoughts) ? normalizeNightThoughts(raw.nightThoughts) : [...NIGHT_THOUGHTS],
      // 疲劳时段：段内说话只用困那一套（正在做事时用撑那一套）。
      tired: normalizeTired(raw.tired),
      memory: raw.memory !== false,
      caps: normalizeCaps(raw.caps),
      association: raw.association && typeof raw.association === 'object' ? raw.association : null,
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
  // 面板这一版还不认识「夜里那套」：它保存时不会带这个字段，不能因此把主人写好的夜里念头冲回内置。
  const prevNight = readPushConfig(conf).nightThoughts
  const next = {
    version: 1,
    reviewTime: validClockTimes(config.reviewTime) ? String(config.reviewTime).trim() : DEFAULT_REVIEW_TIME,
    items: Array.isArray(config.items) ? config.items.map(normalizeItem).filter(Boolean).slice(0, 50) : [],
    thoughts: normalizeThoughts(config.thoughts),
    nightThoughts: Array.isArray(config.nightThoughts) ? normalizeNightThoughts(config.nightThoughts) : prevNight,
    tired: normalizeTired(config.tired || readPushConfig(conf).tired),
    memory: config.memory !== false,
    // 老前端不带 caps 时原样留着，别把主人已经改好的额度冲掉。
    caps: normalizeCaps(config.caps || readPushConfig(conf).caps),
    // 面板这一版还不认识联想配置：没带就保留原来的，别把已改好的设置冲掉。
    association: config.association && typeof config.association === 'object'
      ? config.association
      : readPushConfig(conf).association,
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

/**
 * 面板上给人看的时刻：nextReview.at 存的是 ISO(UTC)，直接截前 16 位会把
 * 本地 22:00 显示成 14:00（ Asia/Shanghai 差 8 小时）。这里按配置的时区转成墙钟时间。
 */
export function formatScheduleAt(iso, timeZone) {
  const at = Date.parse(iso || '')
  if (!Number.isFinite(at)) return ''
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(at)).map((p) => [p.type, p.value]))
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
  } catch {
    return String(iso).replace('T', ' ').slice(0, 16)
  }
}

/** 面板读到的完整视图（含解析后的下一次时间点，方便界面显示）。 */
/**
 * 面板文案里不写死人名和称呼：说的时候才拿配置填。
 * 「她」一律换成名字（没名字才回退成「她」），「哥哥」一律换成 callUser。
 */
function withNames(text, conf) {
  if (typeof text !== 'string') return text
  const user = conf.callUser || '哥哥'
  return text.split('哥哥').join(user).split('她').join(herRef(conf))
}

export function pushView(conf = {}, now = new Date()) {
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const config = readPushConfig(conf)
  const today = formatLocalTime(now, timeZone).slice(0, 10)
  // 「下一次回顾」要报真的会响的那一次。按 reviewTime 现算只是「如果按这个设置会怎样」——
  // 排期其实存在 life.json.review.at 里，时钟被改过之后两者会不一样，面板说 22:00、实际 23:00 响。
  const computed = nextReview(now, timeZone, config.reviewTime)
  let nextReviewView = computed
  try {
    const scheduled = readLifeState(conf).review
    if (scheduled && Number.isFinite(Date.parse(scheduled.at))) {
      nextReviewView = { at: scheduled.at, day: scheduled.day || computed.day }
    }
  } catch {
    /* 读不到就报算出来的那个 */
  }
  return {
    ok: true,
    timeZone,
    reviewTime: config.reviewTime,
    nextReview: nextReviewView,
    nextReviewLabel: formatScheduleAt(nextReviewView.at, timeZone),
    // 已经排上的那次跟面板时间对不上：证明改了时间还没重排（老接口的遗留状态）。
    reviewPending: nextReviewView.at !== computed.at,
    items: config.items.map((item) => ({ ...item, firedToday: item.lastDay === today })),
    thoughts: config.thoughts,
    defaultThoughts: [...DEFAULT_THOUGHTS],
    // 静默时段（作息里那段）单独一套：半夜醒来、做梦、翻身那几句。
    nightThoughts: config.nightThoughts,
    tired: config.tired,
    tiredDefaults: { ranges: [...DEFAULT_TIRED.ranges], rest: [...DEFAULT_TIRED.rest], working: [...DEFAULT_TIRED.working] },
    nightDefaults: [...NIGHT_THOUGHTS],
    // 记忆推送：关掉就不再自己"想起来"，常驻的约定/称呼不受影响。
    memory: config.memory !== false,
    // 四路额度：面板的各输入框读这里，主动念头那路另走人设页的 persona。
    caps: config.caps,
    association: config.association,
    // 全部会主动递话的通道总览（含不在本页配置的），让哥哥一眼看全。
    channels: CHANNELS.map((c) => ({
      ...c,
      name: withNames(c.name, conf),
      what: withNames(c.what, conf),
      where: withNames(c.where, conf),
      note: withNames(c.note, conf),
    })),
    // 做事推送的两个开关（存在 chenchen.mind.json，和上面那份分开）。
    mind: readMindConfig(conf),
    mindDefaults: { mid: { ...MIND }, done: { ...AFTER } },
  }
}

export const __test__ = {
  blank, readPushConfig, writePushConfig, normalizeItem, validClockTimes,
  customDue, markCustomFired, pushConfigPath, pushView, formatScheduleAt, normalizeThoughts, DEFAULT_THOUGHTS, CHANNELS,
  normalizeNightThoughts, NIGHT_THOUGHTS, normalizeTired, DEFAULT_TIRED,
}
