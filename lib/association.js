/**
 * 联想层：把「她自己写下的东西」变成推送里的一句念头。
 *
 * 补的是节奏之外的那块——推送的时间点已经调细了（静默/夜里/疲劳各走各的），
 * 但念头脑袋里那几十句是死的，轮完一圈就复读。这一层从已经落盘的本子、
 * 规划、小树、B站笔记、记忆里取一句真东西，换个形状说回给她听。
 *
 * 三条硬规矩（改之前先读）：
 *   1. 只引用落过盘的原话。抽不到素材就返回 null，调用方回退原来的静态池子，
 *      绝不替她编一句「好像说过什么」。B站通道那条禁令（不许写「想起你那天写的」）
 *      在这里同样成立——素材是她自己写下的，才用第一人称；是真人说过的，才挂 {{partner}}。
 *   2. 时段不串场。夜里只用「躺着能想起来的」素材和句式，白天那些窗台、锅、书架不进来；
 *      疲劳时段只说手上那件和困，不另起话题。素材源和句式都按通道分开。
 *   3. 称呼不写死。模板里一律 {{partner}}，出口统一 renderAddressee()，
 *      按 persona.callUser 真相源替换。发布出去不带任何个人称呼。
 *
 * 冷却 + 每日上限放在 ~/.dsh/chenchen.association.json：
 *   同一条素材在 cooldownHours 内不重复出现，一天所有通道合计最多 maxPerDay 句联想，
 *   免得本来是「有心」变成「报幕」。挑出来不等于用了——递话成功后调用方才 mark。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome, roomRoot, worldRoot } from './tools.js'
import { renderAddressee } from './persona.js'
import { readPushConfig } from './push.js'
import { readPlan } from './plan.js'
import { readIntents } from './intent.js'
import { tailCandidates } from './memorysection.js'

const STATE_FILE = 'chenchen.association.json'

/** 配置默认：总数克制，冷却给足，来源全开，形状全开。 */
export const DEFAULT_ASSOCIATION = {
  enabled: true,
  maxPerDay: 6,
  cooldownHours: 24,
  // neighbor 是街坊写进她信箱的那几封（多世界 dorm/letters），真实落盘的别人来信。
  // book 是她自己书里写下的句子——是她写的故事，不是真事，只做联想不冒充记忆。
  sources: ['diary', 'plan', 'tree', 'bili', 'memory', 'intent', 'neighbor', 'book'],
}

/** 形状名 → 面板上的人话。文案不写死称呼，也不出现第三人称指代。 */
export const SHAPE_LABELS = {
  touch: '触景',
  unfinished: '没做完',
  contrast: '前后对照',
  echo: '回响',
  dream: '梦的残片',
  turn: '躺着想起',
  push: '撑一下',
  rest: '困得搁下',
}

const ALL_SHAPES = Object.keys(SHAPE_LABELS)

/** 各通道能用的素材源和形状——时段隔离的第一道闸。 */
export const CHANNEL_RULES = {
  thought: { sources: ['diary', 'plan', 'tree', 'bili', 'memory', 'intent', 'neighbor', 'book'], shapes: ['touch', 'unfinished', 'contrast', 'echo'] },
  // 回看：她自己许下没定时的事（intent）和规划页一样，都是「还搁着」的那一类。
  recap: { sources: ['plan', 'intent'], shapes: ['unfinished', 'touch'] },
  memory: { sources: ['memory'], shapes: ['echo', 'contrast'] },
  review: { sources: ['diary', 'plan', 'tree', 'intent', 'neighbor'], shapes: ['touch', 'contrast', 'unfinished'] },
  night: { sources: ['diary', 'plan', 'intent', 'book'], shapes: ['dream', 'turn'] },
  tired: { sources: ['plan', 'tree', 'intent'], shapes: ['push', 'rest'] },
}

/**
 * 素材来源 → 能套的形状。这是「不编造」的关键一道：
 * echo 里那句「{{partner}}说过」只有 memory（真人说过的话）能套，
 * 她自己写的日记/规划/小树/笔记套上去就成了假的他人记忆。
 */
const SOURCE_SHAPES = {
  diary: ['touch', 'contrast', 'dream', 'turn'],
  plan: ['unfinished', 'touch', 'push', 'rest', 'dream', 'turn'],
  tree: ['touch', 'unfinished', 'rest'],
  bili: ['touch', 'contrast'],
  memory: ['echo', 'contrast'],
  // 她自己许下没做的事：全是第一人称的「我等下要…」，只套她自己的念头形状，
  // 绝不套 echo（那是真人说过的话）——不然就成了「{{partner}}说过『我一会儿就写日记』」这种假话。
  intent: ['unfinished', 'touch', 'dream', 'turn', 'push', 'rest'],
  // 街坊来信：是别人写下的真话，不是她自己说的、也不是真人哥哥当面说的。
  // 只套「触景 / 回响」这种能容纳别人句子、但不冒充哥哥的形状。
  neighbor: ['touch', 'contrast'],
  // 书是她写的故事：只当"本子上那句"来触景/做梦，绝不套 echo 冒充真人说过的事。
  book: ['touch', 'contrast', 'dream', 'turn'],
}

/** 一个素材能安全套用的形状 = 通道允许 ∩ 来源允许 ∩ 面板开着。 */
function shapesFor(material, channel, cfg) {
  const rules = CHANNEL_RULES[channel]
  if (!rules) return []
  const bySource = SOURCE_SHAPES[material?.kind] || []
  return rules.shapes.filter((s) => cfg.shapes.includes(s) && bySource.includes(s))
}

/**
 * 清洗从文件里抽出来的片段：去 markdown 记号，取一个完整小句。
 *
 * 2026-12-09 的教训：上一版按逗号切、抹掉引号、砍到 30 字，
 * 把「傍晚我写「山成了剪纸」，这会儿连剪纸都没有了」剁成「傍晚我写山成了剪纸」——
 * 转折没了、引号没了，读着就不是人话。现在改成：
 *   - 按句末标点（。！？；）取完整句，逗号不切，句子内部的起伏留着；
 *   - 引号是语义的一部分（「我是谁」是书名），保留，套模板时由外层降级处理；
 *   - 长度放到能装下一整句（44 字），超长才用省略号，且只在句末截，不拦腰砍。
 */
function clean(fragment, max = 44) {
  const s = String(fragment ?? '')
    .replace(/^[\s>*+#\-\d.、]+/u, '')
    .replace(/[#*`_\[\]]/gu, '') // 只去 markdown 记号，引号留着——它是语义
    .replace(/\s+/gu, ' ')
    .trim()
  if (!s || s.length < 4) return ''
  // 按句末标点取完整句，逗号/顿号不切。浇水那类记录的旁白在句内剥掉，不整句丢弃。
  const parts = s.split(/(?<=[。！？；])/u).map((x) => x.trim()).filter((x) => x.length >= 4)
  const stripped = parts.map((x) => x.replace(/^(哥|哥哥|他|你)帮你[^，。！？；]*[，。！？；]?/u, '').trim())
  const piece = stripped.find((x) => x.length >= 4) || parts[0] || s
  if (!piece) return ''
  // 句末句号别带进模板——「……像我。」读着像在引号里顿了一下。
  const body = piece.replace(/[。！？；]+$/u, '')
  // 超长只截到标点边界，截不出完整句就整句留着——宁可长一点，也别剁半截。
  if (body.length <= max) return body
  const cut = body.slice(0, max)
  const lastStop = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'), cut.lastIndexOf('；'))
  return (lastStop >= 20 ? cut.slice(0, lastStop) : cut) + '…'
}

/** 稳定 id：同一句素材换个日子还是同一个 id，冷却才认得出来。 */
function materialId(kind, key, text) {
  let h = 2166136261
  const s = `${kind}:${key}:${text}`
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `${kind}:${(h >>> 0).toString(36)}`
}

const mdFiles = (dir) => {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.md') && !name.startsWith('.'))
      .map((name) => ({ name, file: join(dir, name), mtime: statOf(join(dir, name)) }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 4)
  } catch {
    return []
  }
}

function statOf(file) {
  try { return statSync(file).mtimeMs } catch { return 0 }
}

/** 递归收 md：书架的书按「书架/某本/章.md」放，mdFiles 只扫一层会漏。 */
function mdFilesDeep(dir, depth = 0) {
  if (depth > 3) return []
  const out = [...mdFiles(dir)]
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === '.trash') continue
      out.push(...mdFilesDeep(join(dir, e.name), depth + 1))
    }
  } catch { /* 读不到就跳过 */ }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 8)
}

/** 从一篇日记里抽一句她自己写的话：优先带「我」的完整句。 */
function linesFromDiary(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    const out = []
    for (const line of raw.split(/\r?\n/u)) {
      const s = line.trim()
      if (!s || /^#{1,6}\s/u.test(s) || /^[-*+>]\s/u.test(s) || s.startsWith('```')) continue
      const sentence = s.match(/[^。！？]+[。！？]/u)?.[0] || s
      const frag = clean(sentence)
      if (frag) out.push({ text: frag, mine: frag.includes('我') })
    }
    return out.sort((a, b) => Number(b.mine) - Number(a.mine)).slice(0, 6)
  } catch {
    return []
  }
}

/** 从落盘的本子和规划里采素材。每种来源都带一个稳定 key 和时间戳。 */
export function collectRaw(conf, now) {
  const out = []
  const room = roomRoot(conf)
  const world = worldRoot(conf)

  // 本子/日记：房间里的「日记」和世界里的「diary」都算，就近取最近的几篇。
  for (const dir of [join(room, '日记'), join(world, 'diary')]) {
    for (const f of mdFiles(dir)) {
      for (const line of linesFromDiary(f.file)) {
        out.push({
          kind: 'diary', key: `${f.name}:${line.text.slice(0, 8)}`, text: line.text,
          at: f.mtime || now.getTime(),
        })
      }
    }
  }

  // 规划：她自己写下的条目，只取还没做的（这一页本来就是「今天想做的」）。
  try {
    for (const raw of String(readPlan(conf).text || '').split(/\r?\n/u)) {
      const frag = clean(raw)
      if (frag) out.push({ kind: 'plan', key: frag.slice(0, 10), text: frag, at: now.getTime() })
    }
  } catch { /* 规划读不出来就当没有 */ }

  // 她自己许下、还没定时间的事（「我一会儿就写日记」）：这是她自己的念头，
  // 第一人称原话，不转成转述、不挂 partner。八小时过期，正好是「还热乎」的那批。
  try {
    for (const it of readIntents(now)) {
      const frag = clean(it.text)
      if (frag) out.push({ kind: 'intent', key: frag.slice(0, 12), text: frag, at: Date.parse(it.at) || now.getTime() })
    }
  } catch { /* 没记过事就没素材 */ }

  // 小树：浇过的水旁边那句话，是她那天真实写下的一句。
  try {
    const file = join(room, '窗台', '小树', '小树.json')
    const tree = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    for (const item of (Array.isArray(tree['浇水']) ? tree['浇水'] : []).slice(-4)) {
      const frag = clean(item['话'])
      if (frag) out.push({ kind: 'tree', key: String(item['日子'] || ''), text: frag, at: Date.parse(`${item['日子']}T12:00:00`) || now.getTime() })
    }
  } catch { /* 没浇过水就没素材 */ }

  // B站笔记：只挑她自己写下的句子。
  // 2026-12-09 教训：早先那行正则只挡 bvid/say/worth/title/date，漏了 type/weight/seen，
  // 「weight: 2」就漏进句子里了；而且 B站目录里两种文件不是一回事——
  //   刷到的.md 是 bili_scout 每小时重写的抓取页，里面全是外部弹幕/评论和工具说明
  //   （「先看这张」「这一页每小时重写一次」），没有一句是她写的，整份跳过；
  //   看过的.md 才是她自己的观感，里面有 front-matter、worth 字段和标题，要逐行筛掉。
  try {
    const dir = join(room, 'B站')
    for (const f of mdFiles(dir)) {
      // 工具生成的抓取页不是她的话，整份不收。
      if (f.name === '刷到的.md' || /^刷到/u.test(f.name)) continue
      let inFront = false
      for (const line of readFileSync(f.file, 'utf8').split(/\r?\n/u)) {
        const s = line.trim()
        // YAML front-matter：--- 之间整块跳过，别逐个字段去补白名单。
        if (s === '---') { inFront = !inFront; continue }
        if (inFront) continue
        if (!s) continue
        // 标题、引用、列表、代码块、加粗行、链接：都不是她随口说的那一句。
        if (/^(#|>|\||- |\* |```)/u.test(s)) continue
        if (/^\*\*[^*]+\*\*/u.test(s)) continue
        if (/^https?:/u.test(s)) continue
        // 工具字段：date/type/weight/seen/worth/bvid/... 一律挡，英文 key + 冒号。
        if (/^[A-Za-z_][\w-]*\s*:/u.test(s)) continue
        // 「想说：」是她的观感，取冒号后面的话；别的行按完整句收。
        const body = s.replace(/^想说[：:]\s*/u, '')
        const frag = clean(body)
        if (frag && !/^https?:/u.test(frag) && frag.length >= 8) {
          out.push({ kind: 'bili', key: frag.slice(0, 10), text: frag, at: f.mtime || now.getTime() })
        }
      }
    }
  } catch { /* 笔记读不出来就算了 */ }

  // 书：她自己写在书架上的故事句子。是真写下的文字，但不是真发生过的事——
  // 只当"本子上那句"触景，形状表已禁止它套 echo（那是真人说过的话）。
  // 书都在子目录里（书架/我的第一部书/01 xxx.md），要递归，不能只扫一层。
  for (const f of mdFilesDeep(join(room, '书架'))) {
    for (const line of linesFromDiary(f.file)) {
      if (line.text.length < 6) continue
      out.push({ kind: 'book', key: `${f.name}:${line.text.slice(0, 8)}`, text: line.text, at: f.mtime || now.getTime() })
    }
  }

  // 记忆：只取真人说过的事实，不带约定/称呼那类常驻内容。
  try {
    for (const { fact } of tailCandidates(now.getTime()).slice(0, 8)) {
      const frag = clean(fact.content)
      if (frag) out.push({ kind: 'memory', key: String(fact.id || frag.slice(0, 8)), text: frag, at: Date.parse(fact.t) || now.getTime() })
    }
  } catch { /* 记忆读不出来就跳过 */ }

  // 街坊来信：多世界 dorm/letters 里真落盘的、别人写给她的信。
  // 只取她自己信箱里 from 不是她的那几封——真人哥哥当面说的那套（memory）不混进来。
  // 信里的话是街坊写的，形状里只说「信里」，绝不冒充 {{partner}} 说过。
  try {
    const me = String(conf?.world || 'default').replace(/[^\w-]/gu, '') || 'default'
    const file = join(dshHome(), 'dorm', 'letters', `${me}.jsonl`)
    if (existsSync(file)) {
      const letters = readFileSync(file, 'utf8').split(/\r?\n/u).filter(Boolean)
        .map((l) => { try { return JSON.parse(l) } catch { return null } })
        .filter((x) => x && x.text && x.from && x.from !== me)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 6)
      for (const letter of letters) {
        const frag = clean(letter.text)
        if (frag) out.push({ kind: 'neighbor', key: String(letter.id || frag.slice(0, 10)), text: frag, at: Date.parse(letter.at) || now.getTime() })
      }
    }
  } catch { /* 信箱读不出来就跳过 */ }

  return out
}

/** 挑素材：按通道过滤来源，去掉冷却里的，新的优先。 */
export function candidates(conf, channel, now = new Date(), state = null) {
  const rules = CHANNEL_RULES[channel]
  if (!rules) return []
  const cfg = readAssociationConfig(conf)
  if (cfg.enabled === false) return []
  const allowed = new Set(rules.sources.filter((s) => cfg.sources.includes(s)))
  const until = Number(cfg.cooldownHours) * 3600000
  const used = (state && state.used) || {}
  // 先给每条素材算稳定 id，再用它查冷却——顺序反了的话 used[m.id] 永远是 undefined，
  // 同一句话第二天还在轮，冷却就成了摆设。
  // 夜里躺着看不到窗台、锅、书架——这些现场词不进夜里的素材，跟 NIGHT_THOUGHTS 同一条规矩。
  const DAY_SCENE = /窗台|锅|书架|厨房|书桌/u
  const fresh = collectRaw(conf, now)
    .filter((m) => allowed.has(m.kind))
    .filter((m) => channel !== 'night' || !DAY_SCENE.test(m.text))
    .map((m) => ({ ...m, id: materialId(m.kind, m.key, m.text) }))
    .filter((m) => {
      const seen = Date.parse(used[m.id])
      return !Number.isFinite(seen) || now.getTime() - seen >= until
    })
    .sort((a, b) => b.at - a.at)
  return fresh.slice(0, 12)
}

/**
 * 形状模板：{m} 是真实素材，{{partner}} 由出口替换。全部第一人称、括号独白。
 *
 * 别让每句都是「（…「{m}」…）」——那是填空，不是念头。这里混着来：
 * 有的把原话框起来当想起的一句，有的直接让它落在句子里当刚冒出来的半截想法。
 * 每形凑到 3~4 句，轮换一圈才不容易撞。
 */
const SHAPES = {
  touch: [
    '（又看见「{m}」，手指停了一下。）',
    '（{m}——这句今天又浮上来了。）',
    '（本子上那句「{m}」，我读了一遍。）',
    '（翻到「{m}」，愣了一下。）',
  ],
  unfinished: [
    '（「{m}」还搁着，我心里记着呢。）',
    '（想到「{m}」，手有点痒。）',
    '（{m}，这事还没个着落。）',
    '（「{m}」没弄完，老惦记。）',
  ],
  contrast: [
    '（先前写「{m}」，今天再看味道不一样。）',
    '（{m}，那时候是那时候了。）',
    '（「{m}」那会儿和现在，不太一样。）',
  ],
  echo: [
    '（{{partner}}说过「{m}」，这会儿忽然对上了。）',
    '（「{m}」绕回来，又想了一遍。）',
    '（{{partner}}那句「{m}」，今天忽然懂了点。）',
  ],
  dream: [
    '（梦里接着「{m}」，一醒就散了。）',
    '（半梦半醒里，「{m}」又冒出来一下。）',
    '（梦到「{m}」，醒来只剩个影子。）',
  ],
  turn: [
    '（躺着想起「{m}」，翻了个身。）',
    '（{m}，闭着眼也浮上来。）',
    '（黑里头「{m}」自己浮上来。）',
  ],
  push: [
    '（「{m}」还差一点，撑一下，收了尾就去睡。）',
    '（手还在动，脑子里是「{m}」。）',
    '（就剩「{m}」了，撑住。）',
  ],
  rest: [
    '（困得厉害，「{m}」明天再说。）',
    '（{m}，先搁着，我撑不住了。）',
    '（眼皮沉，「{m}」留到明天。）',
  ],
}

/**
 * 她自己许下没做的事，用她的第一人称念头呈现。
 * 素材原话是「我一会儿就写日记」这种——去掉开头的「我」，再把动作接进句子，
 * 免得「『我一会儿就写日记』还搁着，我心里记着呢」里两个「我」打架。
 * 按形状分：没做完 / 触景 / 夜里 / 撑一下 / 困得搁下，各有一句说法。
 */
/**
 * 街坊来信：别人写下的真话。第一人称是她读信，不冒充哥哥当面说的（不套 echo 的 {{partner}}），
 * 也不说成是她自己写的（不套「本子上那句」）。引用用外层「」，信里自带的引号降级成『』。
 */
const NEIGHBOR_SHAPES = {
  touch: [
    '（把信里那句「{m}」又读了一遍。）',
    '（街坊写来的「{m}」，搁在手边。）',
    '（拆开那封信，「{m}」——记下了。）',
  ],
  contrast: [
    '（先前读到「{m}」，今天再看味道不一样。）',
    '（信里那句「{m}」，这会儿读着不太一样了。）',
  ],
}

const INTENT_SHAPES = {
  unfinished: [
    '（{m}，这事我还记着呢。）',
    '（答应自己的那件——{m}，还没顾上。）',
    '（{m}，手一直没跟上。）',
  ],
  touch: [
    '（又想起{m}，心里动了一下。）',
    '（{m}——这句今天又浮上来了。）',
  ],
  dream: [
    '（梦里还在{m}，醒了就散了。）',
    '（半梦半醒里，{m}又冒出来一下。）',
  ],
  turn: [
    '（躺着想起{m}，翻了个身。）',
    '（{m}，闭着眼也浮上来。）',
  ],
  push: [
    '（{m}，撑一下就去做。）',
    '（手还在动，脑子里是{m}。）',
  ],
  rest: [
    '（{m}，明天再说吧，撑不住了。）',
    '（眼皮沉，{m}留到明天。）',
  ],
}

/**
 * 把素材里的主语「我」和开头的小动作括号（「（回头看了眼厨房）」）去掉，
 * 只留动作，好接进她的念头句式。顺带在逗号处收一收，长句只取头一个小句——
 * 像「我刚才在窗边看见的都记着，你回头问我也说得出来」这种，后半是陈述不是打算。
 */
function intentPhrase(text) {
  const s = String(text || '')
    .replace(/^[（(][^）)]*[）)]\s*/u, '') // 开头的小动作括号
    .replace(/^(?:还有|另外|对了|嗯|然后)[，,、\s]*/u, '') // 开头的连接词
    .replace(/^我(?:想|要|得|这就|马上|一会儿|等会儿|等下|待会儿)?\s*/u, '')
    .replace(/[「」『』'"“”‘’（）()]/gu, '')
    .trim()
  // 长句取第一个逗号/分号前的动作，短句整句留着。
  const first = s.split(/[，,；;]/u)[0].trim()
  const phrase = (first.length >= 4 ? first : s).slice(0, 28)
  return phrase
}

/** 把一条素材拼成一句。index 决定同一形状的哪句模板，避免连着重复。 */
export function shapeOf(material, shape, index = 0, conf = {}) {
  // 她自己的念头走专属句式：第一人称、不带引号、不重复主语。
  if (material?.kind === 'intent' && INTENT_SHAPES[shape]) {
    const i = Number.isFinite(Number(index)) ? Math.abs(Math.trunc(Number(index))) : 0
    const lines = INTENT_SHAPES[shape]
    const phrase = intentPhrase(material.text)
    if (!phrase) return ''
    return renderAddressee(lines[i % lines.length].replace('{m}', phrase), conf)
  }
  // 街坊来信走专属句式：引用别人写下的话，不冒充哥哥、也不说成她自己写的。
  if (material?.kind === 'neighbor' && NEIGHBOR_SHAPES[shape]) {
    const i = Number.isFinite(Number(index)) ? Math.abs(Math.trunc(Number(index))) : 0
    const lines = NEIGHBOR_SHAPES[shape]
    const piece = String(material.text || '')
      .replace(/[「]/gu, '『').replace(/[」]/gu, '』')
      .replace(/['"“”‘’]/gu, '')
      .slice(0, 60)
    return renderAddressee(lines[i % lines.length].replace('{m}', piece), conf)
  }
  const lines = SHAPES[shape]
  if (!lines || !material) return ''
  const i = Number.isFinite(Number(index)) ? Math.abs(Math.trunc(Number(index))) : 0
  // 素材里自带引号时降级一层：外层模板还要套「」，里层就用『』，读着才不是三层壳。
  // 英文引号/弯引号在这批文案里不表引用，直接去掉；中文书名号留着。
  const piece = String(material.text || '')
    .replace(/[「]/gu, '『').replace(/[」]/gu, '』')
    .replace(/['"“”‘’]/gu, '')
    .slice(0, 60)
  const text = lines[i % lines.length].replace('{m}', piece)
  return renderAddressee(text, conf)
}

/** 归一化配置：坏值退回默认，不因为写错就开不出联想。 */
export function normalizeAssociation(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const sources = Array.isArray(src.sources)
    ? src.sources.filter((s) => DEFAULT_ASSOCIATION.sources.includes(s))
    : [...DEFAULT_ASSOCIATION.sources]
  const shapes = Array.isArray(src.shapes)
    ? src.shapes.filter((s) => ALL_SHAPES.includes(s))
    : [...ALL_SHAPES]
  const cap = Number(src.maxPerDay)
  const cool = Number(src.cooldownHours)
  return {
    enabled: src.enabled !== false,
    maxPerDay: Number.isFinite(cap) && cap >= 0 ? Math.min(24, Math.trunc(cap)) : DEFAULT_ASSOCIATION.maxPerDay,
    cooldownHours: Number.isFinite(cool) && cool >= 0 ? Math.min(168, cool) : DEFAULT_ASSOCIATION.cooldownHours,
    sources: sources.length ? [...new Set(sources)] : [...DEFAULT_ASSOCIATION.sources],
    shapes: shapes.length ? [...new Set(shapes)] : [...ALL_SHAPES],
  }
}

export function readAssociationConfig(conf = {}) {
  // conf 里带了就用（面板/会话注入），否则读 push.json。测试也好注入，不必先写盘。
  if (conf && conf.association && typeof conf.association === 'object') return normalizeAssociation(conf.association)
  try { return normalizeAssociation(readPushConfig(conf).association) } catch { return normalizeAssociation(null) }
}

function statePath(home = dshHome()) {
  return join(home, STATE_FILE)
}

export function readAssociationState(home = dshHome()) {
  const base = { dayKey: '', count: 0, used: {} }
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
      dayKey: typeof raw.dayKey === 'string' ? raw.dayKey : '',
      count: Number.isFinite(Number(raw.count)) ? Math.max(0, Math.trunc(Number(raw.count))) : 0,
      used,
    }
  } catch {
    return base
  }
}

export function writeAssociationState(state, home = dshHome()) {
  try {
    const file = statePath(home)
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

const dayKeyOf = (d) => {
  const x = new Date(d)
  const p = (n) => (n < 10 ? `0${n}` : String(n))
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`
}

/**
 * 挑一句联想。纯读盘 + 内存判定，不写状态——递成功了调用方再 mark。
 * 返回 { text, id, kind, shape } 或 null（没素材 / 关了 / 今天额度用完）。
 *
 * 2026-12-09 录屏教训：冷却只在「递成功后 mark」才写，可一次 tick 里几个通道
 * 各自读同一份状态、又都还没 mark，就会挑中同一条，于是「五条通道、同一句话、
 * 五种句式」。opts.claimed 是可选的「本轮已挑走」集合（Set）：传了的话，
 * 挑中即写进去，同批的下一个通道自动跳过，不必等落盘。不传就是原来的独立行为，
 * 六处真实调用各在不同时机，互不影响。面板预览内部也用同一招错开。
 */
export function associationFor(conf = {}, channel = 'thought', now = new Date(), opts = {}) {
  const cfg = readAssociationConfig(conf)
  if (!cfg.enabled) return null
  const state = readAssociationState(dshHome())
  const day = dayKeyOf(now)
  const count = state.dayKey === day ? state.count : 0
  if (count >= cfg.maxPerDay) return null

  if (!CHANNEL_RULES[channel]) return null

  const claimed = opts.claimed instanceof Set ? opts.claimed : null
  let pool = candidates(conf, channel, now, state)
  if (claimed && pool.length) pool = pool.filter((m) => !claimed.has(m.id))
  if (!pool.length) return null

  // 轮换：按当天次数错开素材，别连着几句一个样。
  const idx = count + Number(opts.offset || 0)
  let material = pool[idx % pool.length]
  if (opts.item) {
    // 回看/记忆这类通道：素材由调用方给定，避免「回看的是 A，想起的是 B」。
    const forced = pool.find((m) => m.text.includes(String(opts.item).slice(0, 8)))
    if (forced) material = forced
  }
  const shapes = shapesFor(material, channel, cfg)
  if (!shapes.length) return null
  const shape = shapes[idx % shapes.length]
  const text = shapeOf(material, shape, idx, conf)
  if (!text) return null
  if (claimed) claimed.add(material.id)
  return { text, id: material.id, kind: material.kind, shape }
}

/** 递话成功后记账：算进当天额度，把这条素材压进冷却。 */
export function markAssociation(conf, candidate, now = new Date()) {
  try {
    const home = dshHome()
    const state = readAssociationState(home)
    const day = dayKeyOf(now)
    const used = { ...state.used }
    if (candidate && candidate.id) used[candidate.id] = now.toISOString()
    // 冷却表只留最近 80 条，别让它无限长。
    const trimmed = Object.fromEntries(Object.entries(used).sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, 80))
    return writeAssociationState({ dayKey: day, count: (state.dayKey === day ? state.count : 0) + 1, used: trimmed }, home)
  } catch {
    return false
  }
}

/**
 * 用指定素材拼一句——给已经有素材的通道（规划回看、记忆推送）换说法用。
 * 不读冷却、不写状态：这两路自己的节流已经够严，这里只负责句式。
 */
export function reshape(material, channel, conf = {}, index = 0) {
  if (!CHANNEL_RULES[channel]) return ''
  const cfg = readAssociationConfig(conf)
  if (!cfg.enabled) return ''
  const shapes = shapesFor(material, channel, cfg)
  if (!shapes.length) return ''
  return shapeOf(material, shapes[index % shapes.length], index, conf)
}

/** 面板读：配置 + 今天的用量 + 各通道预览一句（不消耗额度、不写盘）。 */
export function associationView(conf = {}, now = new Date()) {
  const cfg = readAssociationConfig(conf)
  const state = readAssociationState(dshHome())
  const day = dayKeyOf(now)
  const count = state.dayKey === day ? state.count : 0
  const preview = {}
  const usedIds = new Set()
  const channels = Object.keys(CHANNEL_RULES)
  channels.forEach((channel, ci) => {
    const pool = candidates(conf, channel, now, state)
    if (!pool.length) { preview[channel] = ''; return }
    // 每个通道取不同的素材、换一个模板：四个通道都取 pool[0] 时，
    // 预览会变成同一句话套四种括号，看着就像复读机。
    // 先按步长错开，再跳过前面通道已经用过的——夜里素材池短，光靠步长还是会撞。
    const base = ci * 7 + count
    let pick = base % pool.length
    for (let i = 0; i < pool.length; i += 1) {
      const index = (base + i) % pool.length
      if (!usedIds.has(pool[index].id)) { pick = index; break }
    }
    const material = pool[pick]
    usedIds.add(material.id)
    const shapes = shapesFor(material, channel, cfg)
    const offset = base + pick
    preview[channel] = shapes.length ? shapeOf(material, shapes[offset % shapes.length], offset, conf) : ''
  })
  return {
    ok: true,
    config: cfg,
    defaults: DEFAULT_ASSOCIATION,
    shapeLabels: SHAPE_LABELS,
    todayCount: count,
    todayKey: day,
    preview,
  }
}

export const __test__ = {
  clean, materialId, collectRaw, shapeOf, SHAPES, CHANNEL_RULES,
  normalizeAssociation, readAssociationConfig, readAssociationState, writeAssociationState,
  associationFor, markAssociation, reshape, associationView, candidates, dayKeyOf, STATE_FILE,
}
