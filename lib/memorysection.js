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
    // 原话照引：这一行是他说过的话，改人称会改掉他的语气。
    return `- 最近（${date.slice(5)}）：{{partner}}说过「${clip(line, 50)}」`
  } catch {
    return ''
  }
}

/**
 * 把她的话换成第三人称：我→他、你→我。
 * 只给「偏好/称呼/约定」这类形状固定的句子用——认不出的句子不硬掰。
 * 「我们」先护住，免得「我们说好十点睡」被拆成「他们」；
 * 两个代词都先换占位符再落地，否则先后手一错，「你等我说完」会变成「我等我说完」。
 */
export function toThirdPerson(content) {
  return String(content || '')
    .replace(/我们/gu, '\u0000')
    .replace(/我的/gu, '\u0001')
    .replace(/你的/gu, '\u0002')
    .replace(/我/gu, '\u0003')
    .replace(/你/gu, '\u0004')
    .replace(/\u0000/gu, '我们')
    .replace(/\u0001/gu, '他的')
    .replace(/\u0002/gu, '我的')
    .replace(/\u0003/gu, '他')
    .replace(/\u0004/gu, '我')
}

/**
 * 一条事实 → 她自己说得出口的一句话。
 *
 * 2026-12-08 修的一处真错：facts 全是从哥哥的话里抠的（content 原样带着他的第一人称
 * 「我」），直接铺成 `- 喜欢：我喜欢有窗的屋子`——她读到的「我」就是她自己，
 * 哥哥的偏好被记成了她的偏好。这跟「她的念头被记成他说的话」是同一类错，只是方向反过来。
 *
 * 所以按 topic 分两路：
 *   偏好/称呼/约定 —— 换成第三人称，她顺口就能说「你说过你喜欢……」
 *   近况/事实/边界 —— 原话加引号、谁说的写在前面，一个字不改（形状认不出就不硬掰）
 */
export function saidLine(fact) {
  const topic = String(fact?.topic || '事实')
  // 老数据里有的 content 自带「约定：」这种标签（text 字段沿下来的），先剥掉再成句，
  // 否则会拼成「他让我约定：每天都回来」。
  const raw = clip(String(fact?.content || ''), 90)
    .replace(/^(?:约定|边界|称呼|偏好|近况|事实)[：:]\s*/u, '')
    .replace(/[。，、；\s]+$/u, '')
  if (!raw) return ''
  if (topic === '偏好') return `{{partner}}说过${toThirdPerson(raw)}`
  if (topic === '称呼') {
    const name = raw.replace(/^(?:你可以)?叫我|^我叫/u, '').trim()
    if (name && name.length <= 12) return `{{partner}}让我叫他${name}`
    return `{{partner}}说过「${raw}」`
  }
  if (topic === '约定') {
    // 他交代下来的（「你别老熬夜了」「记得吃饭」）：主语是「他让我」，不能留前头那个「你」，
    // 否则换完人称成了「他让我我别老熬夜了」。
    const told = raw.match(/^你(?:要)?((?:别|不要|不许|不准|记得|早点).*)$/u)
    if (told) return `{{partner}}让我${toThirdPerson(told[1])}`
    if (/^(?:记得|早点)/u.test(raw)) return `{{partner}}让我${toThirdPerson(raw)}`
    const third = toThirdPerson(raw)
    // 已经有主语（我们/他/我）就不再套「他让我」：她答应他的事，说的是「我答应你早点回」，
    // 本来就是她自己的话，套上去会变成「他让我我答应他」。
    if (/^我们|^他|^我/u.test(third)) return third
    if (/^说好了/u.test(third)) return `{{partner}}${third}`
    return `{{partner}}让我${third}`
  }
  return `{{partner}}说过「${raw}」`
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
    const line = (fact) => {
      const key = String(fact?.content || '').trim()
      if (!key || said.has(key)) return ''
      said.add(key)
      const one = saidLine({ topic: fact.topic, content: key })
      return one ? `- ${one}。` : ''
    }

    const head = []
    for (const [topic, cap] of Object.entries(HEAD_CAP)) {
      const group = facts.filter((f) => String(f.topic) === topic)
        .sort((a, b) => Date.parse(b.t || '') - Date.parse(a.t || ''))
        .slice(0, cap)
      for (const fact of group) {
        const one = line(fact)
        if (one) head.push(one)
      }
    }

    const tail = tailCandidates(now).slice(0, MAX_TAIL)
      .map(({ fact }) => line(fact))
      .filter(Boolean)
    if (episode) tail.push(episode)

    const lines = head.concat(tail)
    const budget = Math.max(120, Math.floor(Number(limit) || MAX_CHARS))
    while (lines.length > head.length && lines.join('\n').length > budget) lines.pop()
    if (!lines.length) return ''
    // 最后一行的用处：这些是「记得的事」，不是「要汇报的事」。她要是把这一页当成待办，
    // 每轮都往出报一遍，比不记得更假。
    return renderAddressee(
      `你记得的几件事：\n${lines.join('\n')}\n说到相关的事，顺口带一句就行；不相关就当没想起来。`,
      conf,
    )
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
