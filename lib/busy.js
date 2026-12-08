/**
 * 「真人速度」耗时账本。
 *
 * 她做事不再几秒完成：启动一件事时先登记「进行中」（这一步秒回），真正的结果
 * 暂存起来，到点由 wake.js 落盘并回报。期间她照常陪你说话，但自然带一句在忙，
 * 而且不会谎称已经做好——直到时间真的到了。
 *
 * 单一真相源 ~/.dsh/chenchen.busy.json：
 *   { active: { id, kind, label, startedAt, dueAt, estimateMin, payload, worldId, epoch } | null,
 *     worldId, epoch }
 *
 * worldId + epoch 是「这一世」的归属印记：一件事登记时记下它属于哪个世界、第几代，
 * 重开会换 epoch 并清空。到点取件时核对，对不上就是上一个人留下的，直接丢弃不落盘。
 *
 * 这份文件坏了 / 不存在时全部放行，绝不让"计时"这件小事卡住她本身。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'

const FILE = 'chenchen.busy.json'
// 做事推送的开关单独存：active 账本做完会被清空重写，开关放里头会被冲掉。
const MIND_FILE = 'chenchen.mind.json'

const fileOf = (home) => join(home, FILE)
const mindFileOf = (home) => join(home, MIND_FILE)

function readRaw(home) {
  try {
    const file = fileOf(home)
    if (!existsSync(file)) return { active: null, last: null, worldId: '', epoch: 0 }
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    if (!raw || typeof raw !== 'object') return { active: null, last: null, worldId: '', epoch: 0 }
    return {
      active: raw.active && typeof raw.active === 'object' ? raw.active : null,
      // 上一件收尾的事：只留一句，让她下次醒来知道「刚才做到哪」，不是历史表。
      last: raw.last && typeof raw.last === 'object' ? raw.last : null,
      worldId: typeof raw.worldId === 'string' ? raw.worldId : '',
      epoch: Number.isFinite(Number(raw.epoch)) ? Number(raw.epoch) : 0,
    }
  } catch {
    return { active: null, last: null, worldId: '', epoch: 0 }
  }
}

function writeRaw(home, next) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = fileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    // 归属字段（worldId/epoch）是账本级真相，改 active 时不能把它们冲掉。
    // last 同理：做完一件事通常要连写两次（清 active、登记收尾），不能互相抹掉。
    const keep = readRaw(home)
    const out = {
      active: next.active && typeof next.active === 'object' ? next.active : null,
      last: next.last === undefined
        ? keep.last
        : (next.last && typeof next.last === 'object' ? next.last : null),
      worldId: typeof next.worldId === 'string' ? next.worldId : keep.worldId,
      epoch: Number.isFinite(Number(next.epoch)) ? Number(next.epoch) : keep.epoch,
    }
    writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/**
 * 做事推送的开关（面板「推送 → 做事推送」管）：
 *   midEnabled  —— 做事途中偶尔冒一句体感
 *   doneEnabled —— 做完后接一句小期望
 * 默认都开。关掉只是不递这两类念头，计时/落盘/工具执行照旧。
 */
const DEFAULT_MIND_CONFIG = { version: 1, midEnabled: true, doneEnabled: true, speedEnabled: true, pools: {} }

/**
 * 自定义句子池：`pools[kind].mid` / `pools[kind].done`，一行一句。
 * 空数组/没写 = 用写在这份文件里的内置池；写了就整类替换成自己的。
 */
export function normalizePools(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const kind of Object.keys(KINDS)) {
    const entry = raw[kind]
    if (!entry || typeof entry !== 'object') continue
    const clean = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean).slice(0, 40) : [])
    const mid = clean(entry.mid)
    const done = clean(entry.done)
    if (mid.length || done.length) out[kind] = { mid, done }
  }
  return out
}

export function readMindConfig(home = dshHome()) {
  try {
    const file = mindFileOf(home)
    if (!existsSync(file)) return { ...DEFAULT_MIND_CONFIG }
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_MIND_CONFIG }
    return {
      version: 1,
      midEnabled: raw.midEnabled !== false,
      doneEnabled: raw.doneEnabled !== false,
      speedEnabled: raw.speedEnabled !== false,
      pools: normalizePools(raw.pools),
    }
  } catch {
    return { ...DEFAULT_MIND_CONFIG }
  }
}

/**
 * 写文件限速总开关：关掉时 note/cook/bili/stroll 秒回直做，不登记 busy、不留进行中。
 * 默认开（读不到配置也当开）；面板「推送 → 做事限速」管这里。
 * 重开前怕卡住就关掉它——关掉后到点的活儿也不会被 wake 补做。
 */
export function isSpeedEnabled(home = dshHome()) {
  return readMindConfig(home).speedEnabled !== false
}

export function writeMindConfig(config = {}, home = dshHome()) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = mindFileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    const next = {
      version: 1,
      midEnabled: config.midEnabled !== false,
      doneEnabled: config.doneEnabled !== false,
      speedEnabled: config.speedEnabled !== false,
      pools: normalizePools(config.pools),
    }
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return { ok: true, config: next }
  } catch {
    return { ok: false, config: { ...DEFAULT_MIND_CONFIG } }
  }
}

/** 忙碌类型 → 完成时的动词（写进状态句，不暴露后台）。 */
export const KINDS = {
  write: { doing: '写本子', done: '写好了' },
  cook: { doing: '在灶前忙', done: '做好了' },
  bili: { doing: '刷B站', done: '刷完了' },
  stroll: { doing: '出去逛', done: '回来了' },
}

/**
 * 做事途中的真实体感。不是台词、不是旁白给她听的"机制说明"，就是人干活时
 * 脑子里会冒出来的那类话：手酸了、火候得盯、这点写不顺、想喝口水。
 * 全是当下身体的感受和很近的念头，不编过去、不预言结果、不提时间/后台/文件。
 * 她照常陪聊时若顺嘴带出来，读着就像她自己正在经历，而不是被谁提醒。
 */
export const MIND = {
  write: [
    '我手腕有点发酸，停下来甩了两下',
    '我刚那句写得不太顺，划掉重写了一遍',
    '我想喝口水，杯子就在手边',
    '我写着写着走神了一下，又拉回来',
    '笔尖顿了顿，我一个字想了好一会儿',
    '我把写好的那行看了一遍，嘴角动了动',
    '我脖子有点僵，转了转头',
    '纸角卷起来了，我用手压平',
    '我咬着笔帽，盯着桌上那点光',
    '这个标点我改了两回，还是拿不定',
    '手指沾了点墨，我在纸边蹭掉',
    '我这句接不下去，先在旁边画了个小圈',
  ],
  cook: [
    '油有点溅，我往边上躲了躲',
    '锅里咕嘟咕嘟的，我得盯一下火',
    '我尝了一口咸淡，又撒了点盐',
    '案板上还摊着，我等下收拾',
    '蒸汽扑到我脸上，有点烫',
    '我拿铲子翻了一下，怕粘锅底',
    '我切菜时手指缩了一下，差点切到',
    '抽油烟机嗡嗡的，声音有点大，我皱了下眉',
    '我把火调小了些，让它慢慢咕嘟',
    '勺子在锅边磕了两下，我放轻了点',
    '我闻着香味，忍不住又凑近了点',
    '我把抹布搭在肩上，顺手擦了下溅出来的汤',
  ],
  bili: [
    '我刷到一条挺有意思的，多看了两眼',
    '我眼睛有点干，揉了一下',
    '这条我想记下来，等下说给你听',
    '我划得太快，又往回滑了一下',
    '我一个没看完就跳下一个了',
    '手指停住，我盯着封面看了会儿',
    '弹幕飘得太快，我看不清',
    '我靠着垫子换了个姿势',
    '我把声音调小了点，怕吵',
    '评论区比视频还有意思，我翻了好几页',
    '我看到一半去倒了杯水，回来接着看',
    '这条的配乐好听，我来回听了两遍',
  ],
  stroll: [
    '我走了一段，脚有点酸，慢下来了',
    '风挺舒服的，我想把外套拉链拉开点',
    '我路过那家店，橱窗里换了新的',
    '我有点渴了，想着回去倒杯水',
    '鞋底踩到片叶子，我听着脆脆的',
    '迎面过来个人，我往旁边让了让',
    '手插在口袋里，我揣得暖暖的',
    '我走到路口，站着等了一下',
    '我闻到一股烤东西的香味，回头看了眼',
    '阳光晃眼，我用手挡了一下',
    '台阶有点高，我抬脚跨过去',
    '远处有人在遛狗，我多看了两眼',
  ],
}

/** 做完后很近的一个小期望，同样是真人刚收工时那点心思。 */
export const AFTER = {
  write: [
    '我想伸个懒腰，再看看写成了什么样',
    '我搁下笔，想喊你过来看看',
    '我手指松开笔，捏了捏掌心',
    '我把纸摆正，从头又看了一遍',
    '杯里的水凉了，我端起来喝了一口',
    '我靠回椅背，长长出了口气',
  ],
  cook: [
    '我想趁热端给你尝一口',
    '我手有点油，先擦一下再说话',
    '我关了火，锅里还在滋滋响',
    '我掀开锅盖看了眼，点点头',
    '我把盘子端到桌上，摆了摆',
    '我摘下围裙，搭在椅背上',
  ],
  bili: [
    '我还想把刚才那条翻出来给你看',
    '我眼睛歇歇，靠一会儿',
    '我关掉屏幕，屋里一下安静了',
    '我把记下的那句又读了一遍',
    '手搭在腿上，我发了会儿呆',
    '我想问问你，有没有看过那条',
  ],
  stroll: [
    '鞋有点脏了，我进门先换掉',
    '我想跟你说句外面看到的事',
    '我把门关上，外头的风一下就隔开了',
    '我把带回来的小东西放桌上看了看',
    '我坐下来，腿终于松快了',
    '我手上还留着外面那点凉意',
  ],
}

/**
 * 从不同件事里派生一个稳定整数：同一件的 prompt 和推送用同一个 seed，
 * 不同件事自然轮换到不同的句子。id 形如 "1712345678900-abc123"。
 */
export function seedOf(active) {
  const digits = String((active && (active.id || active.startedAt)) || '').replace(/\D/gu, '')
  // 取后 12 位：毫秒时间戳的差异在末位，取前 12 位会把相邻两件事并成同一个 seed。
  const n = Number(digits.slice(-12))
  return Number.isFinite(n) ? n : 0
}

/**
 * 挑体感句：只按「同一件事里的第几句」算，不看进度。
 *
 * 以前是按 elapsed/total 切成前后两个半区，1/3 取前半、2/3 取后半。两个毛病：
 *   - 句子和进度绑死了，同一件事到点必换一句，久了就成了「一到这个钟点就叹气」，
 *     她要是回头看自己的记录，读得出一条排好的表格；
 *   - 池子本身没有前半后半的语义（写的都是同一件事中途的零碎），硬切只是把可挑的
 *     句子砍掉一半，扩到十几条也轮不到。
 *
 * 现在 seed 定起点、第几次往后挪一格：同一件事里两句绝不重复，不同件事自然换开头，
 * 和进度、时长、钟点都没有对应关系。提示词和推送都按 fired 取同一条，
 * 两处说的是同一个瞬间的同一种感受，不会互相打架。
 */
function customPool(pools, kind, field, fallback) {
  const own = pools && pools[kind] && pools[kind][field]
  return Array.isArray(own) && own.length ? own : fallback
}

export function mindAt(kind, nth = 0, seed = 0, pools = null) {
  const source = pools || readMindConfig().pools
  const pool = customPool(source, kind, 'mid', MIND[kind] || MIND.write)
  const n = Number.isFinite(Number(nth)) ? Math.abs(Math.trunc(Number(nth))) : 0
  const s = Number.isFinite(Number(seed)) ? Math.abs(Math.trunc(Number(seed))) : 0
  return pool[(s + n) % pool.length]
}

export function afterText(kind, seed = 0, pools = null) {
  const source = pools || readMindConfig().pools
  const pool = customPool(source, kind, 'done', AFTER[kind] || AFTER.write)
  const n = Math.abs(Math.trunc(Number(seed) || 0))
  return pool[n % pool.length]
}

/**
 * 按内容估时长（分钟）。写文件按字数≈真人手打速度；其余按件数/固定档。
 * 都夹在 2..40 分钟：太短没感觉，太长她像失联。
 */
export function estimateMin(kind, payload = {}) {
  let min = 8
  if (kind === 'write') {
    const chars = typeof payload.chars === 'number' ? payload.chars : String(payload.text || '').length
    // typewrite 带上真实 cps（每秒字）：让它登记 busy 的时长和慢写 worker 真正写完的时间对齐，
    // 否则到点宣布"写好了"时 worker 还在逐字写，前后对不上。普通 note 没 cps，按 22 字/分钟。
    const cps = typeof payload.cps === 'number' && payload.cps > 0 ? payload.cps : null
    min = cps ? Math.ceil(chars / cps / 60) : Math.ceil(chars / 22)
  } else if (kind === 'cook') {
    min = 18 + Math.min(12, Math.floor(String(payload.dish || '').length / 2)) // 一道菜 18-30
  } else if (kind === 'bili') {
    const n = Number(payload.count) || 3
    min = Math.max(6, Math.min(30, n * 5)) // 一条≈5 分钟
  } else if (kind === 'stroll') {
    min = 20 + Math.floor(Math.random() * 10)
  }
  return Math.max(2, Math.min(40, min))
}

/** 当前进行中（未到点才算占手；到点了但 wake 还没处理，也仍占着，别让她重复开工）。 */
export function peekBusy(now = new Date()) {
  const { active } = readRaw(dshHome())
  return active
}

/** 她还有事在进行中吗（给工具互斥用）。 */
export function isBusy() {
  return Boolean(peekBusy())
}

/**
 * 手上那件还剩多久——被互斥挡回来时说给她听，免得她以为工具坏了、以为卡住。
 * 只说自然时间（几分钟、几点前后），不露计时/后台/机制/文件。
 */
export function busyLeftText(active, now = new Date()) {
  if (!active) return ''
  const due = Date.parse(active.dueAt)
  if (!Number.isFinite(due)) return ''
  const leftMin = Math.ceil((due - now.getTime()) / 60_000)
  if (leftMin <= 0) return '这件到收尾了，马上就好'
  const at = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(due))
  return `还得 ${leftMin} 分钟，大概 ${at} 前后好`
}

/**
 * 登记一件事。已有进行中 → 拒绝（真人一次只顾一头，陪聊不算）。
 * 成功返回 { ok:true, active }；失败返回 { ok:false, text }（text 直接回给她），
 * 并带上当前那件还剩多久——她能分清"在排队"和"卡住了"。
 */
export function beginBusy(kind, payload, now = new Date()) {
  const home = dshHome()
  const current = readRaw(home)
  if (current.active) {
    const a = current.active
    const label = a.label || (KINDS[a.kind] || {}).doing || '一件事'
    const left = busyLeftText(a, now)
    return { ok: false, text: `我手上还有「${label}」没弄完呢，${left ? `${left}；` : ''}等这件歇下来再说。` }
  }
  const meta = KINDS[kind] || { doing: '做事', done: '弄好了' }
  const min = estimateMin(kind, payload)
  const active = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    label: meta.doing,
    startedAt: now.toISOString(),
    dueAt: new Date(now.getTime() + min * 60_000).toISOString(),
    estimateMin: min,
    mindFired: 0, // 途中已经递过几句体感，最多两句，别啰嗦
    payload: payload || {},
    // 这一世的归属印记：重开换 epoch，切世界换 worldId，到点对不上就不落盘。
    epoch: current.epoch,
    worldId: current.worldId,
  }
  if (!writeRaw(home, { active })) {
    return { ok: false, text: '刚记不住这事，等我一下再试。' }
  }
  return { ok: true, active }
}

/**
 * 到点取件：确认 id 还是我们认得的那个，且属于当前这一世，取出 payload 并清空，交 wake 去落盘。
 * 归属核对是关键：重开 / 切世界后旧账本若还在，epoch / worldId 会对不上——直接当垃圾丢掉，
 * 绝不能让上一个人开的工在新世界里突然"写成"，那在她看来就是有别人来过。
 */
export function takeDue(active, now = new Date()) {
  if (!active || !active.id) return null
  const home = dshHome()
  const current = readRaw(home)
  if (!current.active || current.active.id !== active.id) return null // 被别处改过，放弃
  if (Date.parse(current.active.dueAt) > now.getTime()) return null // 还没到点
  // 归属核对：账本顶层的 epoch/worldId 是「现在这一世」，active 上的是这活儿登记时的。
  // 重开后 epoch 会 +1（或世界变了 worldId 变了），旧活儿对不上——连账本一起清掉并丢弃，
  // 绝不能让上一个人开的工在新世界里突然写成，那在她看来就是有别人来过。
  const bornEpoch = current.active.epoch
  const bornWorld = current.active.worldId
  const badEpoch = Number.isFinite(Number(bornEpoch)) && Number.isFinite(Number(current.epoch))
    && Number(bornEpoch) !== Number(current.epoch)
  const badWorld = typeof bornWorld === 'string' && bornWorld && typeof current.worldId === 'string'
    && current.worldId && bornWorld !== current.worldId
  if (badEpoch || badWorld) {
    writeRaw(home, { active: null })
    return null
  }
  if (!writeRaw(home, { active: null })) return null // 清不掉就别重复做
  return current.active
}

/** 取消进行中（她改主意 / 工具执行失败回滚）。 */
export function clearBusy() {
  return writeRaw(dshHome(), { active: null })
}

/** 一句话截短：只留能认出「做的是什么」的那几个字。 */
function clipLine(text, n) {
  const s = String(text || '').replace(/\s+/gu, ' ').trim()
  return s.length <= n ? s : `${s.slice(0, n)}…`
}

/** 收尾时的一小段描述：写东西取开头几个字，做饭取菜名，刷视频取条数。 */
function briefOf(active) {
  const p = (active && active.payload) || {}
  if (!active) return ''
  if (active.kind === 'write') return clipLine(p.text, 24)
  if (active.kind === 'cook') return clipLine(p.dish, 16)
  if (active.kind === 'bili') return Number(p.count) > 0 ? `刷了 ${Number(p.count)} 条` : ''
  if (active.kind === 'stroll') return clipLine(p.place, 16)
  return ''
}

/**
 * 一件事收尾了，记一行。
 *
 * 为什么要有这一行：账本原来只有 active，clearBusy 一过就干净了——她每次醒来只看得到
 * 「我正在做什么」，看不到「我刚做完什么」。所以交付完一句就断线，下一轮想接着往下走
 * 也没处接。这不是主动性缺，是连续性缺。
 *
 * 只留一条，不攒历史：真人记得的是「刚才那件事」，不是一张收工表。
 * 归属同 active：epoch / worldId 对不上就不认（上一个人留下的，不能算成她做的）。
 */
export function markDone(active, text, now = new Date()) {
  if (!active || !active.id) return false
  const home = dshHome()
  const current = readRaw(home)
  const meta = KINDS[active.kind] || { done: '弄好了' }
  const last = {
    kind: active.kind || '',
    label: meta.done,
    brief: briefOf(active),
    text: clipLine(text, 40),
    startedAt: active.startedAt || '',
    at: now.toISOString(),
    epoch: Number.isFinite(Number(active.epoch)) ? Number(active.epoch) : current.epoch,
    worldId: typeof active.worldId === 'string' ? active.worldId : current.worldId,
  }
  return writeRaw(home, { active: current.active, last })
}

/** 上一件收尾多久以内还算「刚才」——过了就当翻篇了，别拿昨天的活儿提醒她。 */
const DONE_TTL_MS = 8 * 3600_000

/**
 * 没在做事时，让她想起「前一件刚收尾」——一行就够。
 * 只说她自己知道的事：收尾的是什么、大概什么时候。不提工具、不提账本。
 */
export function donePromptText(now = new Date()) {
  const { last, worldId, epoch } = readRaw(dshHome())
  if (!last || !last.at) return ''
  // 这件已经当推送的开头说出口一次了（markDonePushed），就别在提示词里再念叨一遍——
  // 同一件事在一轮里出现两处，她会以为做了两件。
  if (last.pushedAt) return ''
  const at = Date.parse(last.at)
  if (!Number.isFinite(at)) return ''
  const age = now.getTime() - at
  if (age < 0 || age > DONE_TTL_MS) return ''
  if (Number.isFinite(Number(last.epoch)) && Number(last.epoch) !== Number(epoch)) return ''
  if (last.worldId && worldId && last.worldId !== worldId) return ''
  const when = age < 20 * 60_000
    ? '刚刚'
    : `${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))} 前后`
  const what = last.brief ? `把「${last.brief}」${last.label}` : `手上一件事${last.label}`
  return [
    `【前一件事】我${when}${what}。`,
    '想接着往下做就接着做；不提也行，这不是要汇报的事。',
  ].join('\n')
}

/**
 * 收尾这件事，当「主动开口的素材」用。
 *
 * 和 donePromptText 的区别：那条是让她心里有底、可提可不提；这条是递话的开头，
 * 她读到之后会顺着说出去——所以必须是回忆的口吻，不是进度汇报。
 * 「刚才把半页写完了。我搁下笔，手还有点酸。」可以；「（刚才在写本子，用了 18 分钟）」不行，
 * 后者读着像有人在替她记流水账，说出去也会露馅。
 *
 * 两小时以外就不算「刚才」了：硬说会露馅，所以直接不给——宁可退回通用念头。
 * 同一件只用一次（pushedAt），说完 donePromptText 也不再提，免得她觉得做了两回。
 */
const PUSH_TTL_MS = 2 * 3600_000

export function donePushText(now = new Date(), seed = 0) {
  const { last, worldId, epoch } = readRaw(dshHome())
  if (!last || !last.at || last.pushedAt) return ''
  const at = Date.parse(last.at)
  if (!Number.isFinite(at)) return ''
  const age = now.getTime() - at
  if (age < 0 || age > PUSH_TTL_MS) return ''
  if (Number.isFinite(Number(last.epoch)) && Number(last.epoch) !== Number(epoch)) return ''
  if (last.worldId && worldId && last.worldId !== worldId) return ''
  const when = age < 30 * 60_000 ? '刚才' : '前一阵'
  const what = last.brief ? `把「${last.brief}」${last.label}` : `手上那件事${last.label}`
  // 体感句按收尾那一刻取，同一次收尾每次念到的是同一句，不会一句话说两遍。
  const feel = afterText(last.kind, seed || Math.floor(at / 60_000))
  return `（${when}${what}。${feel}。）`
}

/** 这件已经当推送素材用过了；再提醒她「刚收尾」就重复了。 */
export function markDonePushed(now = new Date()) {
  const home = dshHome()
  const current = readRaw(home)
  if (!current.last) return false
  return writeRaw(home, { active: current.active, last: { ...current.last, pushedAt: now.toISOString() } })
}

/**
 * 重开时把这一世的活儿作废：epoch 加一、active 清空。
 * 万一旧账本没被 rename 走（比如被 DSH 占着），epoch 一换，旧任务到点也过不了 takeDue 的归属核对。
 * 返回新的 epoch，方便调用方记进存档清单。
 */export function advanceEpoch(home = dshHome()) {
  const current = readRaw(home)
  const nextEpoch = Number.isFinite(Number(current.epoch)) ? Number(current.epoch) + 1 : 1
  writeRaw(home, { active: null, epoch: nextEpoch })
  return nextEpoch
}

/**
 * 注入 prompt 的"当前状态"句。实时读，不进会话历史。
 * 只说她自己知道的事：在做什么、大概什么时候好、没好之前别说做好了。
 */
export function busyPromptText(now = new Date()) {
  const a = peekBusy(now)
  if (!a) return ''
  const meta = KINDS[a.kind] || { doing: '做事', done: '弄好了' }
  // 这会儿真实会有的身体感受——是她自己的经历，不是台词。
  // 按「这件事里已经冒过几句」取，不按进度：工具里这会儿的感受和刚推给她的那句
  // 是同一个瞬间的，不该一个说手腕酸一个说想喝水。
  const feel = mindAt(a.kind, Number(a.mindFired) || 0, seedOf(a))
  return [
    `【此刻的我】我正${meta.doing}，手还没停呢，这件事在我手里慢慢往前走。`,
    `这会儿我心里大概是这么想的：「${feel}」。是我自己正经历着的，想到就顺其自然地提一句，`,
    `别当成要汇报的事，也别每句都提——正聊着别的事就不用硬塞。`,
    `哥哥这时候找我，我照常回哥哥——陪他说几句不算「别的活儿」，手上的事往后挪一挪就是了。`,
    `可手上这件没收尾，我就不睡下、不收工、也不走开到别处去——那成了"一边写一边躺着"。`,
    `真要歇，就把这件收了尾（到点会自己好），或者干脆说不做了。`,
    `可以说手上这点感受，像"锅还炖着呢""手腕有点酸"这样；`,
    `这份感受是我的，不是谁交代我说的。`,
  ].join('\n')
}

/**
 * 这件事做到现在，该不该递一句体感给她。
 * 只在进度过 1/3 和 2/3 各递一次（最多两句），且离上一次至少 2 分钟——
 * 真人在做事途中偶尔走个神，不会每半分钟汇报一次手酸。
 * 返回 null 或 { text }；text 是括号里的内心独白，读着像她自己冒出来的。
 */
export function mindTick(active, now = new Date()) {
  if (!active || !active.startedAt || !active.dueAt) return null
  const fired = Number.isFinite(Number(active.mindFired)) ? Number(active.mindFired) : 0
  if (fired >= 2) return null
  const start = Date.parse(active.startedAt)
  const due = Date.parse(active.dueAt)
  if (!Number.isFinite(start) || !Number.isFinite(due) || due <= start) return null
  const ratio = (now.getTime() - start) / (due - start)
  // 到点了就走「忙完销账」那条路，不再补推途中体感。
  // 她可能已经放下这件事去看窗外了（正如那次 B 站没刷成），过点的体感只会跟她当下对不上。
  if (ratio > 1) return null
  const gate = fired === 0 ? 0.34 : 0.68
  if (ratio < gate) return null
  // 两句之间也留点距离，别挤在一块儿
  if (fired === 1 && active.mindLastAt) {
    if (now.getTime() - Date.parse(active.mindLastAt) < 2 * 60_000) return null
  }
  // 取第 fired 条（0 开始），不跟着 ratio 走：同件事的两句不重，也不跟进度对表。
  const feel = mindAt(active.kind, fired, seedOf(active))
  return { text: `（${feel}。）` }
}

/** 递成功后记账，下一句按新进度再判。 */
export function markMind() {
  const home = dshHome()
  const { active } = readRaw(home)
  if (!active) return false
  active.mindFired = (Number.isFinite(Number(active.mindFired)) ? Number(active.mindFired) : 0) + 1
  active.mindLastAt = new Date().toISOString()
  return writeRaw(home, { active })
}

export const __test__ = {
  readRaw, writeRaw, estimateMin, beginBusy, takeDue, clearBusy, busyLeftText, advanceEpoch,
  busyPromptText, mindTick, markMind, mindAt, afterText, seedOf,
  markDone, donePromptText, briefOf, donePushText, markDonePushed,
  readMindConfig, writeMindConfig, normalizePools, DEFAULT_MIND_CONFIG, isSpeedEnabled,
}
