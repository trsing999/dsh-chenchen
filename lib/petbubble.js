/**
 * 她说的话 → 桌宠头顶的气泡。
 *
 * 2026-12-05 补回：以前这功能是有的，后来重开/停 world 一路下来没了。
 * dsh-pet 自己只把 assistant/message 用在「锁屏通知」，并没有往桌宠头顶挂；
 * 这里补上那一段——她每说完一句，屏幕上那只她就把这句话说出来。
 *
 * 规矩：
 *   1. 只认琛琛自己的会话（worldId 对得上、非 subagent、非委派），助手窗/别的世界的会话不碰；
 *   2. 只取 `data.message.content[]` 里最后一段 text —— 工具调用、思考块不是"她说的话"；
 *   3. 去掉括号里的动作备注（（低头）（笑了）那是旁白，不是台词）；
 *   4. 气泡有长度上限，长了掐短；同一句 60 秒内不重复挂，免得刷新/回放时刷屏；
 *   5. 任何一步出错都只记日志，绝不把宿主会话拖下水。
 */

import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'
import { say as petSay } from './pet.js'
import { worldIdOfAgent } from './world.js'

const MAX_BUBBLE = 120
const DEDUP_MS = 60_000

function log(conf, message) {
  try {
    appendFileSync(join(dshHome(), 'chenchen.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 写不了就算了 */
  }
}

function visibleText(content) {
  if (!Array.isArray(content)) return ''
  for (let i = content.length - 1; i >= 0; i -= 1) {
    const block = content[i]
    if (block && block.type === 'text' && typeof block.text === 'string') {
      const text = block.text.trim()
      if (text) return text
    }
  }
  return ''
}

/**
 * 括号里是旁白，还是她在说话？
 *
 * 以前一律删，结果「（其实我也有点怕）」这种真台词也被抹掉；一律留，气泡里又会冒出
 * 「（低头）」。按「看起来像不像一句话」分：带主语、带标点、像回话的留着，
 * 短促的动作短语才当旁白删。
 */
const STAGE_HINT = /^(笑|微笑|苦笑|轻笑|大笑|低头|抬头|点头|摇头|叹气|叹息|皱眉|眨眼|闭眼|沉默|顿|愣了|想了想|歪头|挠头|伸手|缩手|转身|坐下|站起|起身|走过去|凑近|后退|抱住|拍拍|戳|敲|哼|伸懒腰|打哈欠|打了个哈欠|抿嘴|咬唇|撇嘴|鼓起脸|脸红)/u
const SPEECH_WORD = /[我你他她]/u
const SENTENCE_PUNCT = /[，。！？；：、…,.!?;:]/u
const SPEECH_START = /^(不|没|别|好|要|想|是|有|会|能|怎么|为什么|那|这|对|嗯|啊|哦|行|可以|可是|但是|因为|所以)/u

export function stripStageDirections(raw) {
  return String(raw || '').replace(/[（(]([^）)]{0,120})[）)]/gu, (whole, inner) => {
    const body = String(inner).trim()
    if (!body) return ''
    if (SPEECH_WORD.test(body)) return whole      // 「（其实我也有点怕）」是台词
    if (SENTENCE_PUNCT.test(body)) return whole   // 带标点的是一句话
    if (SPEECH_START.test(body)) return whole     // 「（别走）」更像话
    // 只认「明确的动作词」和纯英文提示，不按长度一刀切——
    // 「（手好凉）」只有三个字，照样是她在说话。
    if (STAGE_HINT.test(body)) return ''          // 「（笑）」「（低头）」
    if (/^[a-zA-Z][a-zA-Z ]{0,20}$/u.test(body)) return ''
    return whole
  })
}

/** 台词：去掉括号动作备注、压平空白、掐短。返回 '' 表示这句不该挂。 */
export function bubbleText(raw) {
  let text = stripStageDirections(raw)
    .replace(/\s+/gu, ' ')
    .trim()
  // 整句都被括号包着（比如纯动作）→ 不挂
  if (!text) return ''
  if (text.length > MAX_BUBBLE) text = `${text.slice(0, MAX_BUBBLE)}…`
  return text
}

/** 一条 assistant/message 里取她说的最后一句。 */
export function textFromEvent(event) {
  if (!event || event.type !== 'assistant/message') return ''
  return visibleText(event.data && event.data.message && event.data.message.content)
}

function isHerSession(session, conf) {
  try {
    const header = session && session.header
    if (header && (header.origin === 'subagent' || (header.delegationDepth ?? 0) > 0)) return false
    // worldIdOfAgent 认的是 agent.session.header；这里传进来的直接是 session，包一层。
    return worldIdOfAgent({ session }) === conf.world
  } catch {
    return false
  }
}

/**
 * 挂到会话事件上。返回 dispose。
 */
export function installPetBubble(ctx, conf) {
  const offs = []
  const last = new Map() // 去重：同一句 60 秒内不重复挂

  try {
    offs.push(ctx.on('session/event', (session, event) => {
      if (!event || event.type !== 'assistant/message') return
      if (!isHerSession(session, conf)) return
      const text = bubbleText(textFromEvent(event))
      if (!text) return
      const now = Date.now()
      const prev = last.get(text)
      if (prev && now - prev < DEDUP_MS) return
      last.set(text, now)
      if (last.size > 200) {
        for (const [k, v] of last) if (now - v > DEDUP_MS) last.delete(k)
      }
      // 气泡宽度有限，长句等一等再发反而更像说话；这里不 await，别堵住事件流。
      const duration = Math.min(18000, Math.max(5000, text.length * 220))
      petSay(conf, text, duration)
        .then((r) => { if (!r.ok) log(conf, `桌宠气泡没挂上：${r.text}`) })
        .catch((error) => log(conf, `桌宠气泡出错：${error instanceof Error ? error.message : String(error)}`))
    }))
  } catch (error) {
    log(conf, `桌宠气泡事件订阅失败：${error instanceof Error ? error.message : String(error)}`)
  }

  return () => {
    for (const off of offs.splice(0).reverse()) {
      try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
    }
    last.clear()
  }
}
