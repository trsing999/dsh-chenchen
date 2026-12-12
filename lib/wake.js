/**
 * 到点唤醒层（world 第四步的后半：timer + 递话）。
 *
 * 生活线的三工具、文案、life.json 读写在 life.js；这里只做一件事：
 * 每隔一会儿看一眼 life.json，有到点的 alarm / review 就往她的 home 会话递一句【我的时间】。
 *
 * 和 world 怎么共存（关键）：
 *   world 递话前会先把 alarm 从 life.json 删掉再写回（send() 里 delete state.alarm）。
 *   这里照同样的协议：读到到点的 alarm，先抢着把它清掉并原子写回，再递话。
 *   谁先写回谁递，另一个读到时 alarm 已经没了，自然跳过——两边都开也不会响两遍。
 *   两边都关的话，world 还在跑，她照旧被叫；这个开关由 takeover.wake 控制，默认关。
 *
 * 不动的部分：会话创建 / 改名 / 工作区（home.js）、提前停下、额度提醒、重启重连。
 * 那些跟 DSH 会话生命周期绑着，属于底座。这里只借现成的 ctx.get('agents') 找她、agent.steer 递话。
 */

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome, worldRoot, inQuietHours, loadConfig, toolSpecs } from './tools.js'
import { companionName, homeTitle } from './name.js'
import { readPersona, renderAddressee } from './persona.js'
import { readLifeState, writeLifeState, wakeText, reviewText, greetingText, customText, readAlarmMessages, formatLocalTime, nextReview, DEFAULT_REVIEW_TIME, ALARM_MARK } from './life.js'
import { readPushConfig, writePushConfig, customDue, customLateMin, markCustomFired } from './push.js'
import { readPlan, planDue, markPlanFired, unmarkPlanFired, recapDue, markRecapFired, markFirstFiredAt } from './plan.js'
import { worldIdOfAgent } from './world.js'
import { peekBusy, takeDue, KINDS, mindTick, markMind, afterText, seedOf, readMindConfig, markDone } from './busy.js'
import { recallDue, markRecall } from './memoryrecall.js'
import { associationFor, reshape, markAssociation } from './association.js'
import { bellText, pendingLetters, markBell } from './mailbell.js'

/** 到点取件：先 peek 拿到当前这件，再原子确认取走。 */
function takeDueAt(now) {
  try {
    const active = peekBusy(now)
    return active ? takeDue(active, now) : null
  } catch {
    return null
  }
}

const DEFAULT_TICK_MS = 30_000
const DEFAULT_WAKE_TIME = '08:00'
/** 自定义推送过点超过这么久就不补了：开机时不能把早上八点的话当成现在说的。 */
const MAX_LATE_MIN = 240

/** 唤醒诊断也落到 chenchen.log，和插件加载痕迹同一个文件。 */
function note(message) {
  try {
    appendFileSync(join(dshHome(), 'chenchen.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 日志缺席不连坐 */
  }
}

/** 自己构造一条 user 消息——和 createUserMessage 同形，避开运行时解析不到的 dsh-llm 包。
 *  `ownThought` 标在 source 上：她自己冒出来的念头也得当 user 递（宿主只收这个角色），
 *  但记忆那边不能把它当成「谁说的话」，所以留个可判的记号。 */
function lifeMessage(text, ownThought = false) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'chenchen-wake', ...(ownThought ? { ownThought: true } : {}) },
  })
}

/** 拿她的 home agent：world 把 homeSessionId 写在 life.json，ctx.get('agents') 是宿主本体的服务。 */
export function findHomeAgent(ctx, conf, state) {
  if (!ctx || typeof ctx.get !== 'function') return undefined
  let agents
  try {
    agents = ctx.get('agents')
  } catch {
    return undefined
  }
  if (!agents) return undefined

  const id = state && state.homeSessionId
  if (id) {
    let agent
    try {
      agent = typeof agents.get === 'function' ? agents.get(id) : agents[id]
    } catch {
      agent = undefined
    }
    if (agent) {
      // 只给她的世界的会话递话，别把闹钟递进助手窗。
      try {
        if (worldIdOfAgent(agent) && worldIdOfAgent(agent) !== conf.world) return undefined
      } catch {
        /* worldId 认不出来就不拦，避免漏递 */
      }
      return agent
    }
  }

  // life.json 被重开清过、或会话换过 id 时，homeSessionId 会指空。
  // 从宿主还活着的会话里认出这世界的家：cwd 落在 worlds/<世界>/room 的才算。
  // 宁可递不到，也不能递错到助手窗——所以这一路要求 worldId 明确吻合。
  const wantWorld = conf.world || 'default'
  let list = []
  try {
    list = typeof agents.values === 'function' ? [...agents.values()]
      : Array.isArray(agents) ? agents
        : (agents && typeof agents === 'object' ? Object.values(agents) : [])
  } catch {
    return undefined
  }
  const mine = list.filter((a) => {
    try {
      return Boolean(a) && worldIdOfAgent(a) === wantWorld
    } catch {
      return false
    }
  })
  if (!mine.length) return undefined
  const title = homeTitle(conf)
  const home = mine.find((a) => {
    const t = a?.session?.header?.title || a?.session?.title || ''
    return t === title || t === '家'
  })
  return home || mine[0]
}

/**
 * 往会话递一句：running 就 steer（下一轮接），否则 followup（排到下轮开头）。
 * ownThought=true 表示这是「她自己冒出来的念头/体感」而非哥哥说的话：
 * 这条身份写在 source.ownThought 上，记忆层和主动开口那边都按它判，不用贴在正文里。
 *
 * 【我的时间】是 world 的"时间约定"标记（闹钟/回顾/到家第一句/自定义推送），
 * 那些文案由 life.js 自带这个头、且以 ownThought=false 递入，正文标记是记忆层
 * 认出"不是哥哥说的话"的唯一凭据，所以照原样保留。
 * 念头/体感/联想这类以 ownThought=true 递入的，再挂一个【我的时间】就成了
 * 「【我的时间】（蒸汽扑到我脸上，有点烫。）」这种不像人说的话——去掉。
 */
export async function deliverToAgent(ctx, agent, text, ownThought = false) {
  // 所有推送的唯一收口：把素材里的 {{partner}} 按实际称呼渲染，
  // 默认念头/体感/回看就不再写死「哥哥」，换称呼也不会露出旧名字。
  const body = renderAddressee(text)
  const message = lifeMessage(body, ownThought)
  if (typeof agent.steer === 'function' && agent.status === 'running') agent.steer(message)
  else if (typeof agent.followup === 'function') agent.followup(message)
  else if (typeof agent.steer === 'function') agent.steer(message)
  else return { ok: false, how: 'agent 没有 steer / followup' }
  let flushed = false
  try {
    if (ctx.sessions && typeof ctx.sessions.flush === 'function') {
      await ctx.sessions.flush(agent.session)
      flushed = true
    }
  } catch {
    /* flush 失败不撤销递话，下一轮还是会读到 */
  }
  return { ok: true, how: flushed ? 'steer + flush' : 'steer', id: message.id }
}

/**
 * 一次检查。返回 { delivered, what }。纯逻辑对 state 做判断，写回用 life.js 的原子写。
 * 导出给测试用；真实定时器每 tick 调一次。
 */
export async function checkDue(ctx, conf, now = new Date()) {
  const mindCfg = readMindConfig()

  // 真人速度：她手上有件事到点了——先把它做完、落盘，再回报一句。
  // 这是她自己的活儿，优先级最高，别被闹钟/推送挡住，也别被安静时段挡住——
  // 一件夜里开的工到点却销不了账，就会把 note/cook 的互斥锁死到天亮。
  // takeDue 原子取件，同一件只会被一个 tick 拿到（清不掉就不取），多实例也不会做两遍。
  // 先确认：有到点的活儿 + 她在线，才取件。没到点 / 不在线都不动它，继续走下面的常规推送。
  const busyPeek = peekBusy(now)

  // 做事途中的体感/念头：真人在忙的时候心里会一句句冒东西，手酸、走神、忽然想到什么。
  // 2026-12-10 改：**不再单独递一条消息触发整轮**。以前是「系统递话 → 她必须回一句」，
  // 她只能应付（她自己在思考里写过「其实我不该每轮都出话，但系统要输出」）。
  // 现在只把这句话记进账本，由 busyPromptText 带进她下一轮的 prompt——
  // 她看得到、是「我刚发生的事」，说不说由她自己定。
  if (mindCfg.midEnabled && busyPeek && Date.parse(busyPeek.dueAt) > now.getTime()) {
    const mind = mindTick(busyPeek, now)
    if (mind) {
      markMind(mind.text)
      note(`忙天体感已记：${mind.text}`)
    }
  }

  const busyDue = busyPeek && Date.parse(busyPeek.dueAt) <= now.getTime()
  // 到点的活儿：先确认她在线，才取件（takeDue 会清状态，绝不能先清了再发现没人接）。
  const busyAgent = busyDue ? findHomeAgent(ctx, conf, readLifeState(conf)) : undefined
  if (busyDue && !busyAgent) return { delivered: false, why: '她的会话没在线，手上那件先留着' }
  const busyNow = busyAgent ? takeDueAt(now) : null
  if (busyNow) {
    const meta = KINDS[busyNow.kind] || { done: '弄好了' }
    const payload = busyNow.payload || {}
    let result
    try {
      const spec = toolSpecs(conf).find((s) => s.name === payload.tool)
      if (!spec) throw new Error(`找不到 ${payload.tool}`)
      result = await spec.execute({ ...(payload.args || {}), __commit: true })
    } catch (error) {
      result = { ok: false, text: error instanceof Error ? error.message : String(error) }
    }
    const rawText = String((result && result.text) || '')
    let text = result && result.ok && rawText
      ? (rawText.startsWith(meta.done) ? rawText : `${meta.done}。${rawText}`)
      : `${meta.done}，不过刚出了点岔子：${rawText.slice(0, 120) || '没成'}`
    // 真人刚收工，会顺带想着接下来那点小事。只在真做成时接一句，失败不添。
    if (result && result.ok && mindCfg.doneEnabled) {
      const after = afterText(busyNow.kind, seedOf(busyNow), mindCfg.pools)
      if (after) text = `${text}（${after}。）`
    }
    const sent = await deliverToAgent(ctx, busyAgent, text, true)
    if (!sent.ok) return { delivered: false, why: sent.how }
    // 收尾这一笔记在账本上：下次醒来（提示词那一段）能看到「前一件刚收尾」，
    // 接着往下做才有处接。递失败了不记，免得她以为做完了却没说过。
    try { markDone(busyNow, text, now) } catch { /* 记不上不影响这次交付 */ }
    return { delivered: true, what: `忙完(${meta.done})`, text }
  }

  // 安静时段（默认 22:10-08:00）一到，系统推送往后再挪：重连第一句、每日回顾、
  // 她自己定的闹钟、自定义推送都不在夜里响。状态不清除、不写 lastDay，醒了自然补上。
  // 上面"她手上的活儿"不算系统推送，已经先处理完，不受这里拦。
  // 「主动开口」那一路也在这段时间里，但它不是系统推送——夜里换了一套（半夜醒、做梦），
  // 由 proactive.js 那边自己管节流，不走这里。
  const quiet = readPersona(dshHome()).proactive?.quietHours
  if (inQuietHours(quiet, now)) return { delivered: false, why: '安静时段' }

  const state = readLifeState(conf)
  const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const wakeTime = conf.wakeTime || DEFAULT_WAKE_TIME
  const messages = readAlarmMessages(conf.alarmFile)
  const values = {
    companion: companionName(conf), partner: readPersona(dshHome()).callUser || '哥哥',
    homeTitle: conf.homeTitle || homeTitle(conf),
    fallbackWakeTime: wakeTime, timeZone,
  }

  // 优先级和 world 一致：重连第一句 > 每日回顾 > 她自己定的闹钟。一次只递一件。
  const greeting = state.greeting
  const review = state.review
  const alarm = state.alarm
  const atOf = (x) => (x && Date.parse(x.at) <= now.getTime())
  const schedule = readPushConfig(conf).reviewTime || DEFAULT_REVIEW_TIME

  let kind, job, text, stillMine, clear, putBack
  // 联想记账要等递话成功：这几个分支先记下候选，最后统一的地方再落盘。
  let sentAssoc = null
  if (atOf(greeting)) {
    kind = '重连第一句'
    job = greeting
    text = greetingText(greeting.kind, timeZone, wakeTime, messages, values)
    stillMine = (s) => Boolean(s && s.greeting && s.greeting.at === greeting.at && s.greeting.kind === greeting.kind)
    clear = (s) => { delete s.greeting }
    putBack = (s) => { s.greeting = greeting }
  } else if (atOf(review)) {
    kind = '每日回顾'
    job = review
    const worldDir = worldRoot(conf)
    const day = review.day
    const files = {
      diaryDir: join(worldDir, 'diary'),
      selfFile: join(worldDir, 'room', '我是谁.md'),
      conversations: existsSync(join(worldDir, 'conversations', `${day}.jsonl`)) ? join(worldDir, 'conversations', `${day}.jsonl`) : '',
      activity: existsSync(join(worldDir, 'activity', `${day}.jsonl`)) ? join(worldDir, 'activity', `${day}.jsonl`) : '',
      snapshot: existsSync(join(worldDir, 'room', '.versions', `${day}-我是谁.md`)) ? join(worldDir, 'room', '.versions', `${day}-我是谁.md`) : '',
    }
    text = reviewText(review, now, files, timeZone, wakeTime, messages, values)
    // 联想层：回顾这一路不换掉正文（那是逐字一致的回顾指令），把联想句垫在正文前当引子。
    sentAssoc = associationFor(conf, 'review', now)
    if (sentAssoc) text = `${ALARM_MARK}${sentAssoc.text}\n${text.slice(ALARM_MARK.length)}`
    stillMine = (s) => Boolean(s && s.review && s.review.at === review.at && s.review.day === review.day)
    // 回顾递出去后把下一次排上，和 world 一样——不然那天以后再也不回顾。
    clear = (s) => { s.review = nextReview(now, timeZone, schedule) }
    putBack = (s) => { s.review = review }
  } else if (atOf(alarm)) {
    kind = '闹钟'
    job = alarm
    text = wakeText(alarm, now, timeZone, wakeTime, messages, values)
    // 抢占协议：world 递话前也会先清 alarm。谁先把"清掉后的状态"写回，谁就拿到这次递话权。
    // 每次写回前都重新读一次、确认还是我们认得的那个（at+note+setAt 三元组），
    // 否则就是 world（或她自己）刚改过——放弃本轮，绝不拿旧状态覆盖过去。
    stillMine = (s) => Boolean(s && s.alarm && s.alarm.at === alarm.at && s.alarm.note === alarm.note && s.alarm.setAt === alarm.setAt)
    clear = (s) => { delete s.alarm }
    putBack = (s) => { s.alarm = alarm }
  } else if (planDue(conf, now, timeZone, formatLocalTime)) {
    // 规划提醒：哥哥在面板写的「今天想做的」，到点用她自己的念头提一句。
    kind = '规划提醒'
    const agent = findHomeAgent(ctx, conf, state)
    if (!agent) return { delivered: false, why: '她的会话没在线，等下次' }
    if (!planDue(conf, now, timeZone, formatLocalTime)) return { delivered: false, why: '规划被别处改过了，让那边递' }
    text = readPlan(conf).remind
    if (!markPlanFired(conf, now, timeZone, formatLocalTime)) return { delivered: false, why: '规划状态写不回去，本轮不递' }
    const result = await deliverToAgent(ctx, agent, text, true)
    if (!result.ok) {
      unmarkPlanFired(conf)
      return { delivered: false, why: result.how }
    }
    markFirstFiredAt(now) // 给隔一阵的回看算间隔用
    return { delivered: true, what: kind, text, at: formatLocalTime(now, timeZone) }
  } else if (recapDue(conf, now, timeZone, formatLocalTime)) {
    // 规划回看：她嘴上说要写、转头就过了——隔一阵用她自己的念头把那件事再想起一次。
    // 念头只从她写下的条目派生，不重复首次那句、不暴露后台。优先级排在首次提醒之后。
    kind = '规划回看'
    const agent = findHomeAgent(ctx, conf, state)
    if (!agent) return { delivered: false, why: '她的会话没在线，回看留着' }
    const recap = recapDue(conf, now, timeZone, formatLocalTime)
    if (!recap) return { delivered: false, why: '回看被别处改过了，让那边递' }
    if (!markRecapFired(conf, now, timeZone, formatLocalTime)) return { delivered: false, why: '回看状态写不回去，本轮不递' }
    // 联想层：回看本来就从规划条目派生，这里给同一条换个说法。素材仍是那条 item，不另起一句。
    const assoc = associationFor(conf, 'recap', now, { item: recap.item })
    const recapText = assoc ? assoc.text : recap.text
    const result = await deliverToAgent(ctx, agent, recapText, true)
    if (!result.ok) return { delivered: false, why: result.how }
    if (assoc) markAssociation(conf, assoc, now)
    return { delivered: true, what: kind, text: recapText, at: formatLocalTime(now, timeZone) }
  } else {
    // 自定义推送：不在 life.json 里，在 ~/.dsh/chenchen.push.json，同一天只推一次。
    const cfg = readPushConfig(conf)
    // 今天所有到点的条目一起看：几条同时到点就并成一句，别让她一口气收到三四条。
    const dueNow = cfg.items.filter((it) => customDue(it, now, timeZone, formatLocalTime))
    // 过点太久的不补——DSH 关一整天再开机，不能把早上的话当成现在说的。
    const lateOf = (it) => customLateMin(it, now, timeZone, formatLocalTime)
    const stale = dueNow.filter((it) => lateOf(it) > MAX_LATE_MIN)
    const fired = dueNow.filter((it) => lateOf(it) <= MAX_LATE_MIN)
    if (stale.length) markCustomFired(conf, stale.map((it) => it.id), now, timeZone, formatLocalTime)
    if (!fired.length) {
      // 来信门铃：信箱里有没报过的新信时，平实报一句，不用主人去叫她看。
      // 报过就记账（<world>/state/mailbell.json），同一封绝不报第二遍。
      // 排在问候/回顾/闹钟/规划/自定义之后、记忆推送之前：不抢正事，
      // 但比"想起你说过的事"这种软提醒更该先说。
      const bell = bellText(conf)
      if (bell) {
        const bellAgent = findHomeAgent(ctx, conf, state)
        if (!bellAgent) return { delivered: false, why: '她的会话没在线，新信等下次报' }
        const incoming = pendingLetters(conf)
        const sentBell = await deliverToAgent(ctx, bellAgent, bell, true)
        if (!sentBell.ok) return { delivered: false, why: sentBell.how }
        if (!markBell(conf, incoming.map((x) => x.id))) {
          note(`来信门铃记账失败：${conf.world || 'default'}`)
        }
        return { delivered: true, what: '来信', text: bell, at: formatLocalTime(now, timeZone) }
      }
      // 记忆推送：没有别的安排时才轮到它，一天最多一次。
      // 约定/称呼/边界不在这儿——那些常驻提示词里，不会漏。
      const recall = recallDue(conf, now, timeZone, formatLocalTime)
      if (!recall) {
        return {
          delivered: false,
          why: greeting || review || alarm || stale.length
            ? (stale.length ? '过点太久，不补了' : '还没到点')
            : '没有到点的安排',
        }
      }
      kind = '想起你说过的事'
      const recallAgent = findHomeAgent(ctx, conf, state)
      if (!recallAgent) return { delivered: false, why: '她的会话没在线，等下次想起来' }
      if (!markRecall(recall.id, now, timeZone, formatLocalTime)) return { delivered: false, why: '记忆状态写不回去，本轮不递' }
      // 联想层：用同一条记忆素材换个说法。素材是真人说过的话，才套得起「{{partner}}说过」。
      const assoc = associationFor(conf, 'memory', now, { item: recall.content })
      const recallText = assoc ? assoc.text : recall.text
      const sentRecall = await deliverToAgent(ctx, recallAgent, recallText, true)
      if (!sentRecall.ok) return { delivered: false, why: sentRecall.how }
      if (assoc) markAssociation(conf, assoc, now)
      return { delivered: true, what: kind, text: recallText, at: formatLocalTime(now, timeZone) }
    }
    kind = '系统推送'
    job = fired[0]
    const ids = fired.map((it) => it.id)
    // 并成一句再渲染：只带一个【我的时间】和一条结尾提醒，不是几段拼起来的公告。
    const merged = fired
      .map((it) => String(it.message || it.text || '').trim())
      .filter(Boolean)
      .join('\n\n')
    text = customText({ ...fired[0], messageKey: '', message: merged, text: merged }, now, timeZone, wakeTime, messages, values)
    // 自定义项没有和 world 共享状态，但写回前也再读一次，防着面板那边刚好改过。
    const stillCustom = () => {
      const fresh = readPushConfig(conf).items
      return fired.every((it) => {
        const now2 = fresh.find((x) => x.id === it.id)
        return Boolean(now2 && now2.lastDay === it.lastDay && customDue(now2, now, timeZone, formatLocalTime))
      })
    }
    const agent = findHomeAgent(ctx, conf, state)
    if (!agent) return { delivered: false, why: '她的会话没在线，等下次' }
    if (!stillCustom()) return { delivered: false, why: '推送被别处改过了，让那边递' }
    if (!markCustomFired(conf, ids, now, timeZone, formatLocalTime)) return { delivered: false, why: '推送状态写不回去，本轮不递' }
    const result = await deliverToAgent(ctx, agent, text)
    if (!result.ok) {
      // 递不出去就把 lastDay 撤回，下一轮再试。
      const back = readPushConfig(conf)
      for (const it of back.items) {
        if (!ids.includes(it.id)) continue
        const was = fired.find((f) => f.id === it.id)
        it.lastDay = was ? was.lastDay : it.lastDay
      }
      writePushConfig(conf, back)
      return { delivered: false, why: result.how }
    }
    return { delivered: true, what: kind, text, at: formatLocalTime(now, timeZone) }
  }

  const agent = findHomeAgent(ctx, conf, state)
  if (!agent) return { delivered: false, why: '她的会话没在线，等下次' }

  // 写回前最后读一次：这一步拿到递话权。清了写回失败就别递，免得"叫了但状态没记"。
  const claim = readLifeState(conf)
  if (!stillMine(claim)) return { delivered: false, why: '安排被别处改过了，让那边递' }
  clear(claim)
  if (!writeLifeState(conf, claim)) return { delivered: false, why: '生活状态写不回去，本轮不递' }

  const result = await deliverToAgent(ctx, agent, text)
  if (!result.ok) {
    // 递不出去就把安排放回去，下轮再试（闹钟的 setAt / 回顾的 day 都保留）。
    const back = readLifeState(conf)
    putBack(back)
    writeLifeState(conf, back)
    return { delivered: false, why: result.how }
  }
  if (sentAssoc) markAssociation(conf, sentAssoc, now)
  return { delivered: true, what: kind, text, at: formatLocalTime(new Date(job.at), timeZone) }
}

/**
 * 挂定时器。默认关（由 index.js 按 takeover.wake 决定是否调用）。
 * 用 setInterval 而不是 setTimeout 排队：多实例 / 重启都能从 life.json 恢复，不依赖内存里的队列。
 */
/**
 * 回顾排期缺失时补一条。
 *
 * 以前只有 world 底座在启动时补；它没跑（或 life.json 被清过）时，life.json 里没有 review，
 * 到点唤醒就算再把配置读一百遍也没东西可递——表现就是「面板写 22:00，今天却没回顾」。
 * 这里按 chenchen 面板的 reviewTime 补上，和 world 共用同一份 life.json，不会多响一遍。
 */
function ensureReviewScheduled(conf) {
  try {
    const state = readLifeState(conf)
    if (Number.isFinite(Date.parse(state && state.review ? state.review.at : ''))) return false
    const timeZone = conf.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const schedule = readPushConfig(conf).reviewTime || DEFAULT_REVIEW_TIME
    return writeLifeState(conf, { ...(state || {}), review: nextReview(new Date(), timeZone, schedule) })
  } catch {
    return false
  }
}

export function installWake(ctx, conf, options = {}) {
  ensureReviewScheduled(conf)
  const tickMs = Number.isFinite(options.tickMs) ? options.tickMs : DEFAULT_TICK_MS
  let busy = false
  let lastWhy = ''
  let lastWhyAt = 0
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      // 起床时间从面板改完不想等重启：只把 wakeTime 换成最新落盘值，其余 conf 保持插件加载时的口径。
      const freshWake = loadConfig().wakeTime
      const result = await checkDue(ctx, { ...conf, wakeTime: freshWake || conf.wakeTime }, new Date())
      if (result && result.delivered) {
        note(`到点叫醒：递了${result.what}（${result.text ? String(result.text).slice(0, 24) : ''}…）`)
      } else if (result && result.why && !/没有到点的安排|还没到点|安静时段/.test(result.why)) {
        // 真有安排却没递出去才记，且同一原因一分钟内只记一次，免得刷屏。
        const t = Date.now()
        if (result.why !== lastWhy || t - lastWhyAt > 60_000) {
          note(`到点叫醒没递出：${result.why}`)
          lastWhy = result.why
          lastWhyAt = t
        }
      }
    } catch (error) {
      try {
        ctx.logger?.error?.(`[dsh-chenchen] 到点唤醒出错：${error instanceof Error ? error.message : String(error)}`)
      } catch {
        /* 日志缺席不连坐 */
      }
    } finally {
      busy = false
    }
  }
  const timer = setInterval(tick, tickMs)
  timer.unref?.()
  // 启动 5 秒后先看一眼：重启时若有到点没递的闹钟，不用等满一个 tick。
  const first = setTimeout(tick, 5000)
  first.unref?.()
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    clearInterval(timer)
    clearTimeout(first)
  }
  // cordis 的 effect 会【立即执行】传进去的回调，并把回调返回值当清理函数。
  // 所以这里必须传 () => dispose（返回清理函数），绝不能直接传 dispose——
  // 直接传等于挂上定时器的瞬间就把 timer 清掉，定时器永远不会跑。
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: wake')
  } catch {
    /* 收集不到就算了 */
  }
  note(`到点唤醒定时器已挂上（每 ${Math.round(tickMs / 1000)} 秒一次，启动 5 秒后先查一遍）`)
  return dispose
}

export const __test__ = { lifeMessage, findHomeAgent, deliverToAgent, checkDue, ensureReviewScheduled }
