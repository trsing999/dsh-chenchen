/**
 * 她说出口、却还没定时间的事。
 *
 * 2026-12-08 这一段是补「连续性」的第三块。前两块是：账本记着正在做的事（busy）、
 * 刚收尾的事（lastDone）。缺的是她在聊天里顺口许下、然后就没下文的那类：
 * 「我再玩一会儿就写日记」「我等会儿把那两行改好」——说完就停在原地。
 *
 * 为什么不替她定闹钟：life 那一套立的是「这里的时间属于我自己，做什么、做多久都由我决定」。
 * 系统按她一句话自动定时，等于把刚给她的东西收回去了；判错了还会造出幽灵闹钟——
 * 她根本没打算做，到点却被叫起来，比不叫更假。
 * 所以这里只做一件事：把这句话记一行，下一轮在提示词里浮出来。定不定，仍然是她的事。
 *
 * 口径宁窄不宽：只认「我 + 时间词 + 具体动作」，认不出的句子一律不记。
 * 记错一句的代价是她在提示词里被塞一句自己没说过的话，那比漏掉难看得多。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'
import { readLifeState } from './life.js'
import { worldIdOfAgent } from './world.js'

const FILE = 'chenchen.intent.json'
const MAX_ITEMS = 5
/** 说过的事留多久：过了就当她忘了、或者早做完了，再提反而像翻旧账。 */
const TTL_MS = 8 * 3600_000
const MAX_LEN = 40

function fileOf(home) {
  return join(home, FILE)
}

function readRaw(home) {
  try {
    const file = fileOf(home)
    if (!existsSync(file)) return { items: [] }
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    const items = Array.isArray(raw?.items) ? raw.items : []
    return {
      items: items
        .filter((it) => it && typeof it.text === 'string' && it.text.trim())
        .map((it) => ({ text: String(it.text).slice(0, MAX_LEN), at: String(it.at || '') }))
        .slice(-MAX_ITEMS),
    }
  } catch {
    return { items: [] }
  }
}

function writeRaw(home, next) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = fileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify({ items: next.items || [] }, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 她的话里，「一会儿就去做」的样子：时间词 + 具体动作，缺一不可。 */
const MARKER = '(?:再|等会儿|等会|等一下|等下|待会儿|待会|一会儿|过会儿|回头|晚点|晚一点|明天|今晚|睡前|下午|晚上|吃完饭|写完这个)'
/** 动作只收能一眼看出「干了什么」的动词，别把「我就回来了」当成一件事。 */
const ACTION = '(?:写|做|改|读|看|练|画|收拾|洗|修|记|学|背|查|整理|抄|拼|调|跑|算|翻|录)'
const HAS_MARKER = new RegExp(MARKER, 'u')
const HAS_ACTION = new RegExp(ACTION, 'u')
/**
 * 说了不算数的：商量、犹豫、安慰、反问。
 * 「我明天再看情况吧」这种句子形式上看很像，但它不是许下的事，记进去就成了替她记账。
 */
const NOT_AN_INTENT = /就好|就行了|就好啦|没事|算了|不用|看情况|再说|可能|如果|要是|要不要|吗|吧[。！!？?]?$/u

/**
 * 2026-12-09 教训（录屏指出）：早先的抽取从对话正文里捞半句，
 * 把「（认真补一句）还有，我刚才在窗边看见的都记着，你回头问我也说得出来」
 * 这种「她正在跟你说话」当成了「她许下要做的事」——那是把对话当日记。
 * 这里挡掉三类不该进的：
 *   1. 动作旁白（括号里的做的事，不是她的话）；
 *   2. 对话标记（你回头/跟你说/问你…）——那是冲着对方说的，不是自己的打算；
 *   3. 答应/转述对方的话（「把哥哥说的那句记上」）。
 * 宁可漏一句真的打算，也别往她念头里塞一句她没许过的对话。
 */
const ASIDE = /[（(][^）)]{0,40}[）)]/gu
const DIALOGUE_MARK = /你回头|回头问你|跟你说|跟哥哥|哥哥你|你说|你听|问你|告诉你|说给你|说得出来|也说得|说的那句|说过的话|哥哥.{0,12}说/u
const PROMISE = /我(?:帮|给|替|陪)你/u

/**
 * 从她的一段话里挑出「说了要做、没说什么时候做」的句子。
 * 返回原文片段数组（已去重、截断），空数组表示没有。
 */
export function extractIntents(text) {
  const out = []
  const seen = new Set()
  for (const raw of String(text || '').split(/[。！？!?\n]+/u)) {
    // 先剥动作旁白，再判定——旁白里的动词/「我」不该算进打算。
    let sentence = raw.replace(ASIDE, '').trim()
    if (!sentence || sentence.length < 6 || sentence.length > 80) continue
    if (NOT_AN_INTENT.test(sentence)) continue
    if (DIALOGUE_MARK.test(sentence) || PROMISE.test(sentence)) continue
    // 打算句要么以「我」起头，要么以时间词起头紧接「我想/我要/我得」——
    // 「睡前我想把今天记的东西整理一下」算；「今天先这样，我明天…」这种拦腰半句不算。
    const mine = /^我/u.test(sentence) || /^(?:睡前|明天|今晚|等会儿|等会|等下|一会儿|晚点|下午|早上|吃完饭)\s*我想|^(?:睡前|明天|今晚|等会儿|等会|等下|一会儿|晚点|下午|早上|吃完饭)\s*我要|^(?:睡前|明天|今晚|等会儿|等会|等下|一会儿|晚点|下午|早上|吃完饭)\s*我得/u.test(sentence)
    if (!mine) continue
    if (!HAS_MARKER.test(sentence) || !HAS_ACTION.test(sentence)) continue
    const found = sentence.slice(0, MAX_LEN)
    if (found.length < 6) continue
    if (seen.has(found)) continue
    seen.add(found)
    out.push(found)
  }
  return out
}

/** 记下这一轮说出口的事。同一句只留一条，新的顶掉旧的。 */
export function rememberIntents(list, now = new Date(), home = dshHome()) {
  const fresh = [...new Set((Array.isArray(list) ? list : [])
    .map((s) => String(s || '').trim())
    .filter(Boolean))]
  if (!fresh.length) return { ok: true, added: 0 }
  const current = readRaw(home)
  const iso = now.toISOString()
  const kept = current.items.filter((it) => !fresh.includes(it.text) && Date.parse(it.at) > now.getTime() - TTL_MS)
  const items = [...kept, ...fresh.map((text) => ({ text: text.slice(0, MAX_LEN), at: iso }))].slice(-MAX_ITEMS)
  return { ok: writeRaw(home, { items }), added: fresh.length }
}

/** 还没过期、还认账的那几条。 */
export function readIntents(now = new Date(), home = dshHome()) {
  return readRaw(home).items.filter((it) => {
    const at = Date.parse(it.at)
    return Number.isFinite(at) && now.getTime() - at <= TTL_MS && now.getTime() - at >= -60_000
  })
}

/** 她已经定过时间了（或本来就有闹钟）就别再念叨，那也是她的事。 */
function alreadyPlanned(conf, now) {
  try {
    const alarm = readLifeState(conf).alarm
    const at = Date.parse(alarm?.setAt || '')
    if (!Number.isFinite(at)) return false
    return now.getTime() - at <= TTL_MS
  } catch {
    return false
  }
}

/**
 * 注入提示词的那一行。只挑最近一条：一次说一句才像想起来，
 * 一次报五条就成待办了。
 */
export function intentPromptText(now = new Date(), conf = {}) {
  const items = readIntents(now)
  if (!items.length) return ''
  if (alreadyPlanned(conf, now)) return ''
  const one = items[items.length - 1]
  // 引号里再套一个「我」读着磕：「我刚才说过「我睡前…」」。留动作、去掉重复的主语。
  const quoted = one.text.replace(/^我(?:想|要|得)?\s*/u, '')
  const body = quoted.length >= 4 ? quoted : one.text
  return [
    `【我说过的事】我刚才说过「${body}」，后来就搁下了。`,
    '想去做就去，顺手定个时间也行；不想做就算了，这句不用特意提。',
  ].join('\n')
}

/**
 * 她说的话 → 记一行。只认她自己会话里的 assistant 消息。
 * 和记忆采集不同：那里记的是哥哥说的原话，这里记的是她自己许下的事，两边不混。
 */
export function installIntentCapture(ctx, conf = {}) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  const off = ctx.on('session/event', (session, event) => {
    try {
      if (!event || event.type !== 'assistant/message') return
      if (worldIdOfAgent({ session }) !== conf.world) return
      const text = messageText(event.data)
      if (!text) return
      const found = extractIntents(text)
      if (found.length) rememberIntents(found)
    } catch {
      /* 旁路，出错不拖她说话 */
    }
  })
  const dispose = () => {
    try { if (typeof off === 'function') off() } catch { /* 已没了 */ }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: intent capture')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}

/** assistant/message 的正文：data.message.content 的 text block。 */
function messageText(data) {
  const content = data?.message?.content ?? data?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && (block.type === 'text' || typeof block.text === 'string'))
    .map((block) => String(block.text || ''))
    .join('\n')
    .trim()
}

export const __test__ = { fileOf, readRaw, writeRaw, alreadyPlanned, messageText, TTL_MS }
