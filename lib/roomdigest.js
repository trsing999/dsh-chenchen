/**
 * 「她屋里写过这些」——把房间里的本子摘要挂进 system prompt。
 *
 * 为什么要在 prompt 里：她会写本子（98 篇、9 天），但写完从来不翻。让她「想起来去查」
 * 是不可能的，工具解决不了；只有放在眼前、每轮都在，才算真记得。
 *
 * 三条硬规矩（来自任务单）：
 *   1. 只读 front-matter + 正文前 50 字，不读全文；
 *   2. 一个会话只算一次，之后走缓存——这是省钱的关键，别每轮扫盘；
 *   3. 排序不是「最近写的」：weight×2 + 新鲜度×1.5 + min(seen,5)×1，
 *      三个月前答应的事照样排得进来。
 *      seen 是「她自己翻开过几次」（read 工具加的），不是你在面板上点开几次——
 *      后者记在 viewed 里，不进分数。否则排序排的是你的好奇心，不是她的记性。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/
const SKIP = new Set(['_上一代', 'venv', 'node_modules', '.git', '__pycache__', '.versions', '.trash'])

/** 类型 → 缺省 weight。写的时候不填就按这张表定死，之后可以在面板里改。 */
export const WEIGHT_OF_TYPE = { 约定: 5, 账: 4, 心情: 3, 梦: 3, 事: 2, 别的: 1 }

const MAX_ITEMS = 8
const MAX_CHARS = 600
const SNIPPET = 50

function parseHead(text) {
  const m = HEAD.exec(text)
  const meta = {}
  let body = text
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const at = line.indexOf(':')
      if (at < 0) continue
      const key = line.slice(0, at).trim()
      if (!key) continue
      meta[key] = line.slice(at + 1).trim()
    }
    body = text.slice(m[0].length)
  }
  return { meta, body }
}

/** 正文前 50 字：去掉标题行和 markdown 记号，压成一行。 */
function snippetOf(body) {
  return body
    .replace(/^\s*#+\s*/gu, '')
    .replace(/[*_`>#-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, SNIPPET)
}

function dayOf(ms) {
  const d = new Date(ms)
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function daysBetween(day, now) {
  const at = Date.parse(`${day}T00:00:00`)
  if (!Number.isFinite(at)) return 999
  const today = Date.parse(`${dayOf(now)}T00:00:00`)
  return Math.max(0, Math.round((today - at) / 86400000))
}

/** 扫一遍房间，算出每篇的分数。不建索引、不写缓存文件。 */
export function collectRoom(room, now = Date.now()) {
  const out = []
  if (!existsSync(room)) return out
  const walk = (dir) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue
        walk(path)
        continue
      }
      if (!entry.name.endsWith('.md')) continue
      let text = ''
      let mtime = now
      try {
        text = readFileSync(path, 'utf8')
        mtime = statSync(path).mtimeMs
      } catch {
        continue
      }
      const { meta, body } = parseHead(text)
      const type = meta.type && WEIGHT_OF_TYPE[meta.type] != null ? meta.type : meta.type || '未标'
      const date = /^\d{4}-\d{2}-\d{2}$/.test(meta.date || '') ? meta.date : dayOf(mtime)
      const weight = Number(meta.weight) > 0 ? Math.min(5, Math.max(1, Math.round(Number(meta.weight)))) : WEIGHT_OF_TYPE[type] || 1
      // seen 只算她自己翻开的（read 工具加的）；你看过几次在 viewed 里，不进分数。
      const seen = Math.max(0, Math.round(Number(meta.seen) || 0))
      const viewed = Math.max(0, Math.round(Number(meta.viewed) || 0))
      const snippet = snippetOf(body)
      if (!snippet) continue
      const age = daysBetween(date, now)
      const freshness = 1 / (1 + age / 30)
      const score = weight * 2 + freshness * 1.5 + Math.min(seen, 5)
      out.push({
        name: relative(room, path).split('\\').join('/'),
        type,
        date,
        weight,
        seen,
        viewed,
        age,
        score,
        snippet,
        hasHead: Boolean(meta.type || meta.date),
      })
    }
  }
  walk(room)
  return out
}

/**
 * 渲染成 prompt 里的一段。空房间返回空串——一条都没有就整段不输出，
 * 不写「暂无记录」这种废话。
 */
export function buildDigest(room, now = Date.now()) {
  const items = collectRoom(room, now)
  if (!items.length) return { text: '', items: [] }
  items.sort((a, b) => b.score - a.score || (a.date < b.date ? 1 : -1))
  const lines = ['【你屋里写过这些】']
  let used = lines[0].length
  const picked = []
  for (const item of items) {
    if (picked.length >= MAX_ITEMS) break
    // 类型那一列对齐到两个汉字宽（一个字补一个全角空格），后面再接两个空格
    const pad = item.type.length >= 2 ? item.type : item.type + '　'
    const line = `${pad}  ${item.date}  ${item.snippet}`
    if (used + line.length + 1 > MAX_CHARS) break
    lines.push(line)
    used += line.length + 1
    picked.push(item)
  }
  return { text: lines.join('\n'), items: picked }
}

/* ------------------------------------------------------------------ prompt section */

/**
 * 挂 section：一个 agent 只算一次（会话级快照），之后每轮都拿同一段字符串。
 * 半途刷新会让前缀缓存全失效，也跟她刚说过的话对不上。
 */
export function installRoomDigest(ctx, conf, isHer) {
  const room = conf && conf.room ? conf.room : null
  if (!room || typeof ctx?.on !== 'function') return () => {}
  const placed = new WeakSet()

  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    // 只挂给她自己的会话：这套本子是她的屋子，别人的会话不该看到
    if (typeof isHer === 'function') {
      let mine = false
      try {
        mine = Boolean(isHer(agent))
      } catch {
        mine = false
      }
      if (!mine) return
    }
    const prompt = agent.ctx && agent.ctx.systemPrompt
    if (!prompt || typeof prompt.section !== 'function') return
    placed.add(agent)
    let snapshot = ''
    try {
      snapshot = buildDigest(room).text
    } catch (error) {
      console.log(`[dsh-chenchen] 本子摘要没算出来：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (!snapshot) return
    try {
      const order = typeof prompt.getSectionOrder === 'function' ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({ name: 'chenchen-room-digest', order: order + 3, interpolate: false, text: () => snapshot })
      console.log(`[dsh-chenchen] 本子摘要已挂上（${snapshot.split('\n').length - 1} 条 / ${snapshot.length} 字）`)
    } catch (error) {
      console.log(`[dsh-chenchen] 本子摘要没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const offs = []
  try {
    offs.push(ctx.on('agent/created', ({ agent }) => place(agent)))
    offs.push(ctx.on('agent/pre-step', (payload, next) => {
      try {
        place(payload && payload.agent)
      } catch {
        /* 补挂失败不影响这一步 */
      }
      return typeof next === 'function' ? next() : undefined
    }))
  } catch {
    /* 没有这层事件就只能靠面板 */
  }
  const dispose = () => {
    for (const off of offs.splice(0).reverse()) {
      try {
        if (typeof off === 'function') off()
      } catch {
        /* 已经没了 */
      }
    }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: room digest')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}
