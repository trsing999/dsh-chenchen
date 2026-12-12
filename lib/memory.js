/**
 * 轻量记忆：只把主人说出口的东西落到盘上；回不回她的上下文由 memorysection.js 决定。
 *
 * 2026-12-07 定下的边界：
 *   - 不回填旧会话（主人要重开）；
 *   - 只听 session/event 里「真的有人在说话」的那两种来源：'user'（宿主直投）与
 *     'chenchen-wake'（面板/QQ/定时唤醒把话递进来，她收到的原话都走这条）；
 *     工具回显、系统注入（runtime-context / time-context / mood 快照 / life 播报）一概不记；
 *   - 取词一律读 data.content（宿主是 event.data.content），不是 data.message.content；
 *   - 偏好 / 约定 / 称呼 / 他交代的事，用确定性规则挑，不让模型自由发挥；
 *     规则宁可窄（漏掉一句，下次他说还会再记）也不放宽（把「今天累死了」加工成「他不爱说话」）；
 *   - 后台机制、脚本名、参数、插件名一律不落盘；
 *   - 写进 ~/.dsh/soulmate/memory/，格式与 soulmate 兼容，网络页直接读得到。
 *
 * 写入是「补一条」而不是「重建」：重开清掉的是文件，不是历史判断。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { dshHome } from './tools.js'
import { worldIdOfAgent } from './world.js'

const DEBOUNCE_MS = 2500
// 一批（2.5 秒攒的）最多落这么多行。原来是 8 —— 她连着说几句、或者粘一段东西进来，
// 第 9 行起就被 slice 掉了，而且掉得很安静，谁都不知道少记了什么。现在放到 60：
// 真超出这个量（一次灌一篇文章）也只丢尾巴，前面照样补上。
const MAX_LINES = 60
// 单行最多留这么长；超出截断，不让一条长消息把整篇日记撑爆。
const MAX_LEN = 400

/** 记忆库根目录：和 soulmate 同一处，但这里不调用它的任何代码。 */
export function memoryRoot() {
  return join(dshHome(), 'soulmate', 'memory')
}

/** 去重指纹留在这儿，重开时跟设定一起清。 */
export function memoryStatePath() {
  return join(dshHome(), 'chenchen.memory.json')
}

function hash(text) {
  let h = 2166136261
  const s = String(text || '')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

/** session/event 的 content 是一串 block，只取 text。 */
export function plainText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && (block.type === 'text' || typeof block.text === 'string'))
    .map((block) => String(block.text || ''))
    .join('\n')
    .trim()
}

const NOISE = /(dsh-chenchen|chenchen\.log|node_modules|sessionController|soulmate|nextDueAt|proactive|plan_next|body2d|后台|脚本|插件|定时器|提示词|工具柜|面板|钱包计费|调试|报错|堆栈)/iu

/**
 * 她真正听到的话只从这两种来源来。
 * 'user' 是宿主直投；'chenchen-wake' 是面板说话、QQ 转达、她自己醒过来时递进来的那一句。
 * 其余 kind（runtime-context / time-context / skill-catalog / dsh-world-mood / dsh-world-life）
 * 都是系统快照或模板播报，记进她账本只会把「原话」冲成噪声。
 */
export const CHAT_KINDS = new Set(['user', 'chenchen-wake'])

/**
 * 但她自己冒出来的念头、到点提醒也走 `chenchen-wake` —— 那些是「我在想」，
 * 不是「谁在说」。现在的念头靠 source.ownThought 认（正文不再挂机器头），
 * 这个正文头只留给旧版本递来的消息兜底：early 的体感句带过【我的时间】，
 * 不能让它们隔了一版就被记成主人说的原话。新消息两边判据都在 installMemoryCapture 里。
 */
export const SELF_THOUGHT_MARK = '【我的时间】'

export function isSelfThought(text) {
  return String(text || '').trimStart().startsWith(SELF_THOUGHT_MARK)
}

/** 事件里的正文：宿主给的是 data.content，老版本/assistant 侧可能包在 data.message 里。 */
export function eventText(data) {
  if (!data || typeof data !== 'object') return ''
  return plainText(data.content) || plainText(data.message?.content)
}

/** 后台、系统、纯指令都不记；只留像人说的话。 */
export function isNoise(text) {
  const s = String(text || '').trim()
  if (!s || s.length > MAX_LEN * 4) return true
  if (NOISE.test(s)) return true
  if (/^[\s\S]*\{[\s\S]*\}$/u.test(s) && s.includes('"')) return true
  return false
}

/**
 * 只挑说出口的显式信息。宁可漏，不要编：
 *   偏好 → "我喜欢/我不喜欢/我讨厌/我最..."
 *   约定 → "我们说好/你答应/以后别/别忘了"
 *   称呼 → "叫我X/我叫X"
 */
const RULES = [
  {
    kind: 'semantic',
    topic: '偏好',
    re: /(我(?:最|挺|很|超)?(?:喜欢|爱|讨厌|不喜欢|不想|偏爱|害怕|想要|希望)[^。！？\n]{1,60})/u,
  },
  {
    kind: 'promise',
    topic: '约定',
    re: /((?:我们说好|你答应|说好了|别忘了|以后(?:不要|别|要)|每次都)[^。！？\n]{1,60})/u,
  },
  {
    kind: 'semantic',
    topic: '称呼',
    re: /((?:叫我|我叫|你可以叫我)[^。！？\n]{1,20})/u,
  },
  {
    // 他交代下来的事：「你别老熬夜了」「记得吃饭」「你要早点睡」。
    // 原来这类一句都进不来——三条规则只认「我喜欢 / 我们说好 / 叫我」，
    // 而人真正会反复提的往往是这些叮嘱。开头必须是个明确的祈使头，
    // 「别人都这样」「你要求太高」这类不许命中，宁可漏。
    kind: 'promise',
    topic: '约定',
    re: /((?:你(?:别|不要|不许|不准|记得)|你要(?:记得|早点)|早点(?:睡|休息|吃饭)|记得(?:吃|睡|休息|喝|回|给|带))[^。！？\n]{0,40})/u,
  },
]

export function extractFacts(lines, now = Date.now()) {
  const out = []
  const seen = new Set()
  const iso = new Date(now).toISOString()
  for (const raw of lines) {
    if (isNoise(raw)) continue
    for (const rule of RULES) {
      // 「不要在群里叫我全名」是约定，不是称呼；别从否定句里抠身份。
      if (rule.topic === '称呼' && /(?:不要|别|不许|没)/u.test(raw)) continue
      const m = String(raw).match(rule.re)
      if (!m) continue
      const content = m[1].trim().slice(0, 120)
      // 「你别」「记得」这种只有祈使头的残句不算一件事——至少得说清干吗。
      if (content.replace(/\s/gu, '').length < 3) continue
      const key = `${rule.topic}|${content}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        id: `cc-${hash(key)}`,
        kind: rule.kind,
        topic: rule.topic,
        content,
        text: `${rule.topic}：${content}`,
        t: iso,
        importance: rule.kind === 'promise' ? 4 : 3,
        salience: rule.kind === 'promise' ? 0.72 : 0.58,
        confidence: 0.8,
        provenance: { source: 'chat', at: iso },
        createdAt: iso,
        updatedAt: iso,
      })
    }
  }
  return out
}

/** 追加时的批次时间：HH:MM。同一天读起来才分得清上午下午。 */
function hhmm(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

const safeName = (id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'session'

function dayOf(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function readState(path = memoryStatePath()) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    return {
      ...value,
      seen: Array.isArray(value.seen) ? value.seen : [],
      writes: Number(value.writes) || 0,
    }
  } catch {
    return { seen: [], writes: 0 }
  }
}

export function writeState(state, path = memoryStatePath()) {
  try {
    writeFileSync(path, JSON.stringify(state, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 落盘。返回 { ok, episode, facts, skipped }，纯函数部分由测试覆盖。
 * root/statePath 可注入，沙盘测试不碰真机。
 */
export function writeMemory({ sessionId, lines, now = Date.now(), root = memoryRoot(), statePath = memoryStatePath() } = {}) {
  const id = String(sessionId || '').trim()
  if (!id) return { ok: false, reason: 'no-session' }
  const clean = (Array.isArray(lines) ? lines : [])
    .map((line) => String(line || '').trim())
    .filter((line) => line && !isNoise(line) && !isSelfThought(line))
    .slice(0, MAX_LINES)
  if (!clean.length) return { ok: false, reason: 'empty' }

  const fp = hash(`${id}|${clean.join('\n')}`)
  const state = readState(statePath)
  if (state.seen.includes(fp)) return { ok: true, skipped: true, episode: null, facts: [] }

  const iso = new Date(now).toISOString()
  const date = dayOf(now)
  const facts = extractFacts(clean, now).map((fact) => ({
    ...fact,
    provenance: { ...fact.provenance, sessionId: id },
  }))
  const title = `${date} · 聊过一阵`
  const body = clean.map((line) => `- ${line.replace(/\n/g, ' ').slice(0, MAX_LEN)}`).join('\n')
  const episode = [
    '---',
    'kind: session',
    `sessionId: ${id}`,
    `title: ${title}`,
    `date: ${date}`,
    'visibility: syncable',
    `updatedAt: ${iso}`,
    'source: chat',
    '---',
    '',
    `# ${title}`,
    '',
    '主人说的原话：',
    '',
    `### ${hhmm(now)}`,
    '',
    body,
    '',
  ].join('\n')

  try {
    const epDir = join(root, 'episodes')
    const factDir = join(root, 'facts')
    mkdirSync(epDir, { recursive: true })
    mkdirSync(factDir, { recursive: true })
    const epFile = join(epDir, `${date}-${safeName(id)}.md`)
    // 同一天同一个会话是「往后补」，不是「整篇重写」——重写会把前几次说的话冲掉。
    // 但补的时候得带批次时间，否则上午和下午连成一片，读不出哪句是什么时候说的。
    const before = existsSync(epFile) ? readFileSync(epFile, 'utf8') : ''
    if (before) {
      // 头部 updatedAt 只在首次创建时写，不跟着走就永远停在这一天的第一句
      const touched = before.replace(/^updatedAt: .*$/mu, `updatedAt: ${iso}`)
      if (touched !== before) writeFileSync(epFile, touched, 'utf8')
      const head = `### ${hhmm(now)}`
      // 同一分钟里连着两次 flush 就不再补一个标题，免得一屏全是时间
      appendFileSync(epFile, before.includes(head) ? `${body}\n` : `\n${head}\n\n${body}\n`, 'utf8')
    } else {
      writeFileSync(epFile, episode, 'utf8')
    }
    if (facts.length) {
      const jsonl = facts.map((fact) => JSON.stringify(fact)).join('\n') + '\n'
      appendFileSync(join(factDir, 'facts.jsonl'), jsonl, 'utf8')
    }
    // 两个窗口各跑一个插件实例时，写回前重读一次，把别处刚记的 seen 并进来；
    // 否则后写的会覆盖先写的，那条指纹丢了，下次同一句还会再记一遍。
    const fresh = readState(statePath)
    const next = {
      ...fresh,
      seen: [...new Set([...fresh.seen, ...state.seen, fp])].slice(-400),
      writes: fresh.writes + 1,
      lastAt: iso,
    }
    writeFileSync(statePath, JSON.stringify(next, null, 2), 'utf8')
    return { ok: true, episode: epFile, facts, skipped: false }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 会话属于她的世界才记；助手窗、临时会话一律不碰。 */
export function isHerSession(session) {
  try {
    return worldIdOfAgent({ session }) === 'default'
  } catch {
    return false
  }
}

/**
 * 订阅宿主事件。每个会话攒 2.5 秒一起写，避免一句话落一个文件。
 * 任何异常都吞掉——记忆是旁路，绝不拖住她说话。
 */
export function installMemoryCapture(ctx) {
  if (typeof ctx?.on !== 'function') return { dispose() {} }
  const pending = new Map()
  const timers = new Map()

  const flush = (sessionId) => {
    const lines = pending.get(sessionId) || []
    pending.delete(sessionId)
    timers.delete(sessionId)
    if (!lines.length) return
    try {
      writeMemory({ sessionId, lines })
    } catch {
      /* 旁路失败不连坐 */
    }
  }

  const off = ctx.on('session/event', (session, event) => {
    try {
      if (!isHerSession(session)) return
      if (!event || event.type !== 'user/message') return
      const kind = String(event.data?.source?.kind || '')
      if (!CHAT_KINDS.has(kind)) return
      const text = eventText(event.data)
      if (!text || isNoise(text)) return
      // 同一个 kind 里混着两类：哥哥说的话、她自己冒出来的念头。
      // 只记前者——后者记成「主人说的原话」就是替她编了一句没人说过的话。
      // 两条路都判：source 上的记号（新消息），和正文的【我的时间】头（旧消息/丢字段时）。
      if (event.data?.source?.ownThought === true || isSelfThought(text)) return
      const id = String(session?.id || '').trim()
      if (!id) return
      const lines = pending.get(id) || []
      if (lines.includes(text)) return
      lines.push(text)
      pending.set(id, lines)
      clearTimeout(timers.get(id))
      timers.set(id, setTimeout(() => flush(id), DEBOUNCE_MS))
    } catch {
      /* 同上 */
    }
  })

  const dispose = () => {
    try { if (typeof off === 'function') off() } catch { /* 已没了 */ }
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    pending.clear()
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: memory capture')
    else ctx.on?.('dispose', dispose)
  } catch {
    /* 进程退出自然没 */
  }
  return { dispose }
}
