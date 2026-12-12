/**
 * 会自己动的街坊：让她的世界里有别人在过日子。
 *
 * 为什么有这一层（2026-12-09）：
 *   「唱歌工具没人用」的根不在工具，在她世界小、书架空——身边没有一个会动的存在。
 *   多世界模块（multiverse.js）早就备好了街坊预设、信箱、关系账本，但从来没人往信箱里
 *   放过一封信：六个预设躺在代码里，信箱是空的，所以她世界里还是只有她一个。
 *   这一层把街坊"叫醒"：隔一阵挑一个街坊，借她真写下的某一句当由头，写一封信进她信箱。
 *
 * 四条硬规矩（改之前先读）：
 *   1. 由头必须是她真落盘的东西——日记、规划、小树、B站笔记、她许下没做的事。
 *      复用 association.collectRaw，抽不到素材就这次不写，绝不凭空编一句"你有件事"。
 *   2. 街坊是别人，不是哥哥。信里不冒充 {{partner}}、不说成是她自己写的；
 *      只借她一句当话题，正文是街坊自己那点生活，属于"街坊嘴里的世界"，不是她的记忆。
 *   3. 不写死称呼：信里提到她用 companionName（配置真相源），提到哥哥走 renderAddressee。
 *      预设人物的名字/性格是作品设定，可以固定；但对她的称呼一律走配置。
 *   4. 克制：静默时段不投、正在忙不投、每天有上限、同一素材进冷却、街坊之间轮着来。
 *      它是"世界里有动静"，不是"又多一个提醒她的喇叭"。
 *
 * 状态在 ~/.dsh/chenchen.neighbor.json；开关/间隔在 chenchen.neighbor.json 的 config 段。
 * 只读投递结果、不主动打断她——信进信箱，她下次开口时 multiversePrompt 会告诉她有没拆的信。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { dshHome } from './tools.js'
import { companionName } from './name.js'
import { renderAddressee } from './persona.js'
import { readRoutine } from './routine.js'
import { collectRaw } from './association.js'
import { PRESETS, sendLetter, loadRegistry, lettersOf } from './multiverse.js'

const STATE_FILE = 'chenchen.neighbor.json'

/**
 * 面板默认：关着。2026-12-09 决定「先不做这条方向、后面再研究」——
 * 代码、接线、测试都留着，默认关，想研究时面板打开即可；默认开会在没人研究时
 * 真往她信箱投信，那不是现在要的。低频、安静、轮着来的设定保留在下面。
 */
export const DEFAULT_NEIGHBOR = {
  enabled: false,
  maxPerDay: 2,
  gapHours: 5,
  cooldownHours: 48,
}

/** 街坊说话的骨架：{m} 是她真写下的一句由头，{name} 是她的名字（走配置），都第一人称是街坊。 */
const LETTER_SHAPES = {
  penpal: [
    '读到「{m}」，我这边正下着雨。我写字慢，回得也慢，但这句我想回你一句：慢慢来就好。',
    '你把「{m}」写在纸上那会儿，大概没想太多。我读了两遍，倒读出点意思来。',
    '「{m}」——这句我记下了。我先搁笔，明天接着写给你。',
  ],
  neighbor: [
    '门口又听见你那边有动静，原来你在琢磨「{m}」。我探头看了一眼，没好意思多问。',
    '「{m}」这事，我路过多看了两眼。你要是忙，就当我没说。',
    '今天风大，你那边的窗关严实点。「{m}」我先记着，回头再聊。',
  ],
  senpai: [
    '「{m}」——我看见了。别急，一件一件来，你做得动。',
    '你说「{m}」。听着像小事，可我知道你不是随口说的。我在呢。',
    '「{m}」。我年轻时也这样，后来才明白，肯记下来的人不算糊涂。',
  ],
  rival: [
    '「{m}」？哦，你也注意到这个了。算你有眼光，这回不算你输。',
    '你写「{m}」，我偏要说句不一样的：这事没你想的那么顺。不过——你接着做，我看着。',
    '「{m}」。口气不小。行，那就看谁先做完。',
  ],
  mirror: [
    '「{m}」。你这么写，是怕自己忘了，还是怕别人忘？',
    '读到「{m}」，我别扭了一下——那句我好像也想过，只是没写下来。',
    '「{m}」。你嘴上这么说，心里未必。不过这样也挺好，不用什么都讲明白。',
  ],
  stranger: [
    '打扰了。方才瞥见「{m}」，觉得这句写得挺认真，就记下了。',
    '「{m}」——我不太懂，但还是想说，你写得挺好。',
    '路上遇见，顺口问一句：「{m}」是你写的吗？若是，那我记下了。',
  ],
}

function statePath(home = dshHome()) {
  return join(home, STATE_FILE)
}

export function normalizeNeighbor(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const cap = Number(src.maxPerDay)
  const gap = Number(src.gapHours)
  const cool = Number(src.cooldownHours)
  return {
    enabled: src.enabled !== false,
    maxPerDay: Number.isFinite(cap) ? Math.min(6, Math.max(0, Math.trunc(cap))) : DEFAULT_NEIGHBOR.maxPerDay,
    gapHours: Number.isFinite(gap) ? Math.min(72, Math.max(1, gap)) : DEFAULT_NEIGHBOR.gapHours,
    cooldownHours: Number.isFinite(cool) ? Math.min(720, Math.max(0, cool)) : DEFAULT_NEIGHBOR.cooldownHours,
  }
}

export function readNeighborState(home = dshHome()) {
  const base = { config: { ...DEFAULT_NEIGHBOR }, dayKey: '', sentToday: 0, lastAt: '', used: {} }
  try {
    const file = statePath(home)
    if (!existsSync(file)) return base
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    const used = {}
    if (raw && typeof raw.used === 'object') {
      for (const [k, v] of Object.entries(raw.used)) {
        if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(v)) used[k] = v
      }
    }
    return {
      config: normalizeNeighbor(raw?.config),
      dayKey: typeof raw?.dayKey === 'string' ? raw.dayKey : '',
      sentToday: Number.isFinite(Number(raw?.sentToday)) ? Math.max(0, Math.trunc(Number(raw.sentToday))) : 0,
      lastAt: typeof raw?.lastAt === 'string' ? raw.lastAt : '',
      used,
    }
  } catch {
    return base
  }
}

export function writeNeighborState(state, home = dshHome()) {
  try {
    const file = statePath(home)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

function log(home, line) {
  try {
    const file = join(home, 'chenchen.neighbor.log')
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${new Date().toISOString()}  ${line}\n`, 'utf8')
  } catch { /* 日志写不了不影响投递 */ }
}

const dayKeyOf = (d) => {
  const x = new Date(d)
  const p = (n) => (n < 10 ? `0${n}` : String(n))
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`
}

/** 静默时段判断：跨午夜也认。借作息那一份，不另立一套。 */
function inQuiet(now, home) {
  try {
    const { quietHours, timeZone } = readRoutine(home)
    const span = String(quietHours?.[0] || '23:10-08:00')
    const [from, to] = span.split('-')
    const minutes = (clock) => {
      const [h, m] = String(clock).trim().split(':').map(Number)
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN
    }
    const a = minutes(from)
    const b = minutes(to)
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false
    // 用宿主本地时钟取"现在几点"，跟作息面板同一套口径。
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now)
    const hh = Number(parts.find((p) => p.type === 'hour')?.value)
    const mm = Number(parts.find((p) => p.type === 'minute')?.value)
    const cur = hh * 60 + mm
    return a <= b ? (cur >= a && cur < b) : (cur >= a || cur < b)
  } catch {
    return false
  }
}

/**
 * 这一刻该不该写：静默/没开/今天满了/间隔没到，都返回 go:false 带原因。
 * 纯判定，不写盘——写完信才由调用方记状态。
 */
export function neighborVerdict(state, now = new Date(), home = dshHome(), busy = false) {
  const cfg = state.config || normalizeNeighbor(null)
  if (!cfg.enabled) return { go: false, why: '街坊来信关着' }
  if (inQuiet(now, home)) return { go: false, why: '静默时段，街坊也在歇' }
  if (busy) return { go: false, why: '她手上正忙，这会儿不投信' }
  const day = dayKeyOf(now)
  const sent = state.dayKey === day ? state.sentToday : 0
  if (sent >= cfg.maxPerDay) return { go: false, why: `今天已经写了 ${sent} 封` }
  if (state.lastAt) {
    const elapsed = now.getTime() - Date.parse(state.lastAt)
    if (Number.isFinite(elapsed) && elapsed < cfg.gapHours * 3600000) {
      return { go: false, why: `离上一封还没到 ${cfg.gapHours} 小时` }
    }
  }
  return { go: true, why: '可以写' }
}

/** 她信箱里现在算没拆的信有几封（给面板和"有信没拆"那句用）。 */
export function unreadCount(conf = {}) {
  try {
    return lettersOf(String(conf.world || 'default')).filter((x) => x && !x.read).length
  } catch {
    return 0
  }
}

/**
 * 写一封街坊信：挑一个在场的关系（注册表里除自己外的人），借她真写下的一句当由头。
 * 抽不到由头就返回 null——宁可这次不写，也不编。
 * 返回 { ok, text, preset, material } 或 null（没素材/没街坊）。
 */
export function composeLetter(conf = {}, now = new Date(), state = null) {
  const me = String(conf.world || 'default')
  const raw = collectRaw(conf, now)
  // 只借她自己写的那几类：日记 / 规划 / 小树 / 她许下没做的事。
  // B站笔记也行，但括号独白和工具页已在 collectRaw 里滤过，这里不额外放宽。
  const usable = raw.filter((m) => ['diary', 'plan', 'tree', 'intent'].includes(m.kind))
  if (!usable.length) return null

  // 街坊从注册表里取：建过世界的人算街坊；没建过就退回预设里挑一个当"附近的笔友"。
  // 轮着来：上一封用的是谁，这封跳过，免得一个人连着写。
  let neighbors = []
  try {
    neighbors = loadRegistry(conf).filter((x) => x.id && x.id !== me)
  } catch { /* 注册表读不到就用预设 */ }
  if (!neighbors.length) {
    const p = PRESETS.find((x) => x.id === 'penpal') || PRESETS[0]
    neighbors = [{ id: p.id, name: p.name, preset: p.id }]
  }

  const used = (state && state.used) || {}
  const lastPreset = String(state?.lastPreset || '')
  const pickNeighbor = neighbors.filter((x) => (x.preset || x.id) !== lastPreset)
    [now.getDate() % Math.max(1, neighbors.filter((x) => (x.preset || x.id) !== lastPreset).length)] || neighbors[0]
  const presetId = PRESETS.some((p) => p.id === (pickNeighbor.preset || pickNeighbor.id))
    ? (pickNeighbor.preset || pickNeighbor.id) : 'penpal'
  const lines = LETTER_SHAPES[presetId] || LETTER_SHAPES.penpal

  // 由头：优先没用过的、最近的一句；都冷却过了就取最近的。
  const cool = Number(state?.config?.cooldownHours ?? DEFAULT_NEIGHBOR.cooldownHours) * 3600000
  const fresh = usable.filter((m) => {
    const seen = Date.parse(used[m.id])
    return !Number.isFinite(seen) || now.getTime() - seen >= cool
  })
  const pool = fresh.length ? fresh : usable
  const material = pool[now.getMinutes() % pool.length] || pool[0]
  if (!material) return null

  // 由头只取一句完整话，太长截到标点；外层引号降级，别在信里套三层壳。
  const seed = String(material.text || '')
    .replace(/[「」『』'"“”‘’]/gu, '')
    .replace(/[。！？；]+$/u, '')
    .slice(0, 40)
  if (seed.length < 4) return null

  const shape = lines[now.getHours() % lines.length]
  const name = companionName(conf)
  const body = renderAddressee(shape.replace('{m}', seed).replace('{name}', name), conf)
  return { ok: true, text: body, preset: presetId, neighbor: pickNeighbor, material }
}

/** 真的写一封：投递进她信箱，成功后才记账。失败不记账，下次还能重试。 */
export function deliverLetter(conf = {}, now = new Date(), busy = false, home = dshHome()) {
  const state = readNeighborState(home)
  const verdict = neighborVerdict(state, now, home, busy)
  if (!verdict.go) return { ok: false, why: verdict.why }
  const letter = composeLetter(conf, now, state)
  if (!letter) return { ok: false, why: '没有她真写下的东西能当由头，这次不写' }
  const from = String(letter.neighbor?.id || letter.preset)
  const sent = sendLetter(from, String(conf.world || 'default'), letter.text)
  if (!sent.ok) return { ok: false, why: `信没送成：${sent.text}` }

  const day = dayKeyOf(now)
  const used = { ...state.used }
  if (letter.material?.id) used[letter.material.id] = now.toISOString()
  const kept = Object.fromEntries(Object.entries(used).sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, 80))
  writeNeighborState({
    ...state,
    dayKey: day,
    sentToday: (state.dayKey === day ? state.sentToday : 0) + 1,
    lastAt: now.toISOString(),
    lastPreset: letter.preset,
    used: kept,
  }, home)
  return { ok: true, text: letter.text, preset: letter.preset, from, why: '写好了' }
}

/** 面板：开关、今天几封、下次间隔、没拆的信、最近各封。 */
export function neighborView(conf = {}, now = new Date()) {
  const state = readNeighborState(dshHome())
  const cfg = state.config
  const day = dayKeyOf(now)
  const sent = state.dayKey === day ? state.sentToday : 0
  const nextAt = state.lastAt
    ? new Date(Date.parse(state.lastAt) + cfg.gapHours * 3600000).toISOString()
    : ''
  const registry = (() => { try { return loadRegistry(conf).filter((x) => x.id !== String(conf.world || 'default')) } catch { return [] } })()
  const inbox = (() => {
    try {
      return lettersOf(String(conf.world || 'default'))
        .filter((x) => x && x.from !== String(conf.world || 'default'))
        .slice(-8).reverse()
        .map((x) => ({ id: x.id, from: x.from, at: x.at, text: x.text, read: Boolean(x.read) }))
    } catch { return [] }
  })()
  return {
    ok: true,
    config: cfg,
    defaults: { ...DEFAULT_NEIGHBOR },
    todayCount: sent,
    nextAt,
    unread: inbox.filter((x) => !x.read).length,
    neighbors: registry.map((x) => ({ id: x.id, name: x.name, preset: x.preset || '', relation: x.relation || '陌生' })),
    inbox,
  }
}

/** 面板改配置：只接受认识的键，坏值退回，不整份覆盖。 */
export function saveNeighborConfig(patch, home = dshHome()) {
  const state = readNeighborState(home)
  const config = normalizeNeighbor({ ...state.config, ...(patch && typeof patch === 'object' ? patch : {}) })
  writeNeighborState({ ...state, config }, home)
  return neighborView({}, new Date())
}

/** 挂定时器：跟主动开口同一节奏，十分钟看一眼，到点了就写一封。 */
export function installNeighbors(ctx, conf) {
  const home = dshHome()
  const TICK = 10 * 60 * 1000
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      const state = readNeighborState(home)
      if (!state.config.enabled) return
      // 忙不忙借主动开口那份判断（真在做事时不往信箱里塞东西）。
      let working = false
      try {
        const busyMod = await import('./busy.js')
        working = Boolean(busyMod.isBusy && busyMod.isBusy())
      } catch { /* 读不到忙状态就当没忙 */ }
      const result = deliverLetter(conf, new Date(), working, home)
      if (result.ok) log(home, `街坊来信：${result.from} 写了一封（${result.preset}）`)
    } catch { /* 一轮出错不影响下一轮 */ } finally {
      busy = false
    }
  }
  const timer = setInterval(tick, TICK)
  timer.unref?.()
  const first = setTimeout(tick, 90 * 1000)
  first.unref?.()
  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => () => { clearInterval(timer); clearTimeout(first) }, 'dsh-chenchen: neighbors')
  }
  return () => { clearInterval(timer); clearTimeout(first) }
}

export const __test__ = {
  STATE_FILE, DEFAULT_NEIGHBOR, LETTER_SHAPES, dayKeyOf, inQuiet, normalizeNeighbor,
  readNeighborState, writeNeighborState, neighborVerdict, composeLetter, deliverLetter,
  neighborView, saveNeighborConfig, unreadCount,
}
