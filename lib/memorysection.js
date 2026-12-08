/**
 * 把落盘的记忆带回她那里。
 *
 * 边界（2026-12-07 主人纠正后定的）：
 *   - 记进去就是为了她记得，不是给面板看的摆设；
 *   - 不回填旧会话，只读这一世攒下的事实；
 *   - 不写她的本子、不冒充她写过；不出现「记忆库 / 系统 / 记录 / 注入」这些词；
 *   - 只挑真人亲口说过的东西，按类别、重要程度、新鲜程度决定先后和去留。
 *
 * 判定思路借 soulmate 的 Presence Digest，不搬它的相似度项（我们没有检索 query）：
 *   1. 约定 / 边界 / 称呼 —— 不过期、先放、不裁；
 *   2. 偏好 / 近况 —— 分数 = 0.55 显著度 + 0.30 新鲜度 + 0.15 置信度；
 *   3. 过期、低置信、有冲突的不带；预算不够时按分数裁尾巴，按天轮换次要条目；
 *   4. 最后挂一条最近经历，让「记得」有时间感。
 *
 * 挂法和 busy section 一样：agent/created + agent/pre-step 补挂，每次渲染现读。
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { renderAddressee } from './persona.js'
import { memoryRoot } from './memory.js'

const DAY = 86400000
const MAX_CHARS = 900
const MAX_TAIL = 8
const HEAD_CAP = { 约定: 5, 边界: 3, 称呼: 2 }
const HALF_LIFE = { 约定: 0, 边界: 0, 称呼: 0, 偏好: 180, 近况: 30, 事实: 180 }
const LABEL = { 约定: '约定', 边界: '在意的事', 称呼: '称呼', 偏好: '喜欢', 近况: '近况', 事实: '记得' }

const clamp01 = (n) => Math.max(0, Math.min(1, Number.isFinite(Number(n)) ? Number(n) : 0))
const clip = (text, n) => {
  const s = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return s.length <= n ? s : `${s.slice(0, n)}…`
}

function hash(text) {
  let h = 2166136261
  const s = String(text || '')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function loadFacts() {
  try {
    const file = join(memoryRoot(), 'facts', 'facts.jsonl')
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter(Boolean)
  } catch {
    return []
  }
}

/** 分数 = 显著度 + 新鲜度 + 置信度；半衰期为 0 的类别永不衰减。 */
export function scoreOf(fact, now = Date.now()) {
  const topic = String(fact?.topic || '事实')
  const half = HALF_LIFE[topic] ?? 180
  const t = Date.parse(fact?.t || fact?.createdAt || '')
  const age = Number.isFinite(t) ? Math.max(0, (now - t) / DAY) : 0
  const recency = half > 0 ? 2 ** (-age / half) : 1
  const salience = clamp01(fact.salience ?? (Number(fact.importance || 3) / 5))
  const confidence = clamp01(fact.confidence ?? 0.6)
  return Math.round((0.55 * salience + 0.3 * recency + 0.15 * confidence) * 10000) / 10000
}

/** 低置信、有冲突、过期太久的不进上下文。 */
function eligible(fact, now) {
  if (!fact || !fact.content || fact.visibility === 'private') return false
  if (fact.provenance?.source !== 'chat') return false
  if (fact.conflictWith) return false
  if (clamp01(fact.confidence ?? 0.6) < 0.55) return false
  const half = HALF_LIFE[String(fact.topic || '事实')] ?? 180
  if (half <= 0) return true
  const t = Date.parse(fact.t || fact.createdAt || '')
  return Number.isFinite(t) && now - t >= -DAY && (now - t) / DAY <= half * 3
}

/** 最近一次经历的一句，让记忆里有时间。 */
function recentEpisode(now) {
  try {
    const dir = join(memoryRoot(), 'episodes')
    const files = readdirSync(dir).filter((name) => name.endsWith('.md')).sort().slice(-1)
    if (!files.length) return ''
    const text = readFileSync(join(dir, files[0]), 'utf8')
    const body = text.replace(/^---[\s\S]*?---\s*/u, '')
    // 只认真正的条目行（"- 原话"），别把「主人说的原话：」这种小标题当成经历。
    const line = body.split('\n')
      .map((s) => s.match(/^\s*-\s*(.+)$/u)?.[1]?.trim())
      .find((s) => s)
    if (!line) return ''
    const date = files[0].slice(0, 10)
    return `- 最近：${date} ${clip(line, 50)}`
  } catch {
    return ''
  }
}

/** 尾巴候选：高分每次都在，其余按天轮换。推送和提示词共用这一套排序。 */
export function tailCandidates(now = Date.now()) {
  const rest = loadFacts()
    .filter((fact) => eligible(fact, now) && !HEAD_CAP[String(fact.topic)])
    .map((fact) => ({ fact, score: scoreOf(fact, now) }))
    .sort((a, b) => b.score - a.score || Date.parse(b.fact.t || '') - Date.parse(a.fact.t || ''))
  const steady = rest.slice(0, 3)
  const rotate = rest.slice(3)
  const seed = rotate.length ? hash(new Date(now).toISOString().slice(0, 10)) % rotate.length : 0
  return steady.concat(rotate.slice(seed), rotate.slice(0, seed))
}

/**
 * 挑出这一轮该记得的几件事，渲染成她自己的口吻。
 * `limit` 保留为可选字符预算（默认 900），方便测试和大模型上下文紧张时调。
 */
export function rememberedText(conf = {}, now = Date.now(), limit = MAX_CHARS) {
  try {
    const facts = loadFacts().filter((fact) => eligible(fact, now))
    const episode = recentEpisode(now)
    if (!facts.length && !episode) return ''

    // 同一句说过几遍只留一行：facts.jsonl 是「往后追加」，同一条约定他每次提都会再落一条，
    // 不去重的话预算全被一条约定吃掉，别的反而挤不进来。
    const said = new Set()
    const line = (topic, content) => {
      const key = String(content || '').trim()
      if (!key || said.has(key)) return ''
      said.add(key)
      return `- ${LABEL[String(topic) || '事实']}：${clip(key, 90)}`
    }

    const head = []
    for (const [topic, cap] of Object.entries(HEAD_CAP)) {
      const group = facts.filter((f) => String(f.topic) === topic)
        .sort((a, b) => Date.parse(b.t || '') - Date.parse(a.t || ''))
        .slice(0, cap)
      for (const fact of group) {
        const one = line(topic, fact.content)
        if (one) head.push(one)
      }
    }

    const tail = tailCandidates(now).slice(0, MAX_TAIL)
      .map(({ fact }) => line(String(fact.topic) || '事实', fact.content))
      .filter(Boolean)
    if (episode) tail.push(episode)

    const lines = head.concat(tail)
    const budget = Math.max(120, Math.floor(Number(limit) || MAX_CHARS))
    while (lines.length > head.length && lines.join('\n').length > budget) lines.pop()
    if (!lines.length) return ''
    return renderAddressee(`你记得的几件事：\n${lines.join('\n')}`, conf)
  } catch {
    return ''
  }
}

/** 挂到她自己的会话上；其他会话一概不带。 */
export function installMemorySection(ctx, conf, isHer) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  const placed = new WeakSet()

  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    if (typeof isHer === 'function') {
      let mine = false
      try { mine = Boolean(isHer(agent)) } catch { /* 认不出就不挂 */ }
      if (!mine) return
    }
    const prompt = agent.ctx && agent.ctx.systemPrompt
    if (!prompt || typeof prompt.section !== 'function') return
    try {
      const order = typeof prompt.getSectionOrder === 'function'
        ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({
        name: 'chenchen-remembered',
        order: order + 4,
        interpolate: false,
        text: () => {
          try { return rememberedText(conf) } catch { return '' }
        },
      })
      placed.add(agent)
    } catch (error) {
      console.log(`[dsh-chenchen] 记忆段落没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const offs = []
  try {
    offs.push(ctx.on('agent/created', ({ agent }) => place(agent)))
    offs.push(ctx.on('agent/pre-step', (payload, next) => {
      try { place(payload && payload.agent) } catch { /* 补挂失败不影响这步 */ }
      return typeof next === 'function' ? next() : undefined
    }))
  } catch {
    /* 宿主没这层事件就算了 */
  }
  const dispose = () => {
    for (const off of offs.splice(0).reverse()) {
      try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
    }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: remembered section')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}
