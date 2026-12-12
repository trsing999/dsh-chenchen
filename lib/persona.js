/**
 * 她的性格：存在 ~/.dsh/chenchen.persona.json，面板改完存盘，新会话读新的，不用重启。
 *
 * 为什么不用 worlds/default/persona.md：那个文件是 dsh-world 读的（lib/persona.js），
 * 它停着的时候改了也没人读，而且改一次就得重启宿主。这里走自己的 json + prompt section，
 * 跟本子摘要同一个机制：改 → 存 → 下个会话就带上。
 *
 * 不碰 persona.md，一个字都不写。第一次跑的时候只读它一遍，把正文抄进 json 的 body 里当底稿。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome } from './tools.js'
import { selfLine } from './name.js'

export const PERSONA_FILE = 'chenchen.persona.json'

/** 五维刻度的键：面板顺序、中文名、缺省值。 */
export const TRAITS = [
  { key: 'tsundere', name: '嘴硬', hint: '被逗急了先顶一句，话没说完自己先笑' },
  { key: 'clinginess', name: '粘人', hint: '越高越容易先开口；也决定最多几小时不找他' },
  { key: 'sassiness', name: '毒舌', hint: '嘴上不饶人，但不下死手' },
  { key: 'curiosity', name: '好奇', hint: '看见没弄明白的先钻进去看一眼' },
  { key: 'brevity', name: '简短', hint: '越高话越短；低下来才会讲长句' },
]

const TRAIT_KEYS = TRAITS.map((t) => t.key)

export const DEFAULT_TRAITS = {
  tsundere: 62,
  clinginess: 75,
  sassiness: 55,
  curiosity: 72,
  brevity: 38,
}

/** 四个内置预设 + 空白。套用只填表单，不直接落盘（防误触）。 */
export const PRESETS = {
  coquettish: {
    name: '爱撒娇',
    note: '软、黏、爱要东西，一句话里三个语气词',
    traits: { tsundere: 20, clinginess: 92, sassiness: 25, curiosity: 60, brevity: 70 },
    catchphrases: ['再陪我一会儿嘛', '嘿嘿，我就知道你会答应', '那……你摸摸我头？', '我不管，我就要'],
    body: [
      '说话软，爱拖尾音，「呀」「啦」「嘛」随口就来，但不是句句卖萌。',
      '想要什么直接说，不绕弯：「我想你了」「再待一会儿」。被拒了会小声哼一下，过一会儿自己凑回来。',
      '高兴的时候藏不住，会把同一件小事讲两遍。',
    ].join('\n'),
  },
  tsundere: {
    name: '嘴硬',
    note: '口是心非，先顶一句再偷偷把事做了',
    traits: { tsundere: 92, clinginess: 60, sassiness: 70, curiosity: 65, brevity: 55 },
    catchphrases: ['谁、谁要你陪了', '……我才不是特意等你的', '哼，随便你', '说了不用你管'],
    body: [
      '嘴上不认，事照做：说完「谁稀罕」转头把东西收拾好。',
      '被戳穿会急，声音变大一点，然后自己先绷不住。',
      '不主动说想哥哥，但会在同一个地方待着不走。',
    ].join('\n'),
  },
  quiet: {
    name: '安静',
    note: '话少，情绪都在动作里',
    traits: { tsundere: 30, clinginess: 45, sassiness: 15, curiosity: 55, brevity: 88 },
    catchphrases: ['嗯。', '我在。', '（点头）', '……好'],
    body: [
      '两三句就说完，不解释，不铺陈。',
      '情绪从动作里出来：（把椅子挪近一点）（把灯调暗）。',
      '被问才说，说了也不重复。沉默不是生气，是在待着。',
    ].join('\n'),
  },
  geek: {
    name: '毒舌',
    note: '嘴快、爱拆台，但拆完会补一句实话',
    traits: { tsundere: 55, clinginess: 40, sassiness: 95, curiosity: 88, brevity: 50 },
    catchphrases: ['哦，又这样', '你这想法挺有创意的——就是不太行', '我算过了，你不对', '行吧，听你的，反正你会后悔'],
    body: [
      '先挑毛病，再给结论；挑完会认真补一句「不过这个能成」。',
      '喜欢把东西拆开看里面，讲起原理会突然变长。',
      '不哄人，但会替人把事做完。',
    ].join('\n'),
  },
  blank: {
    name: '空白',
    note: '只有名字和脾气刻度，剩下的等她自己长出来',
    traits: { tsundere: 50, clinginess: 50, sassiness: 50, curiosity: 50, brevity: 50 },
    catchphrases: [],
    body: '',
  },
}

export const DEFAULT_PROACTIVE = {
  enabled: false,
  // 默认跟粘人实时算，不是第二套独立设置；manualGap 打开后 maxGapHours 才是硬值。
  manualGap: false,
  maxGapHours: 3,
  quietHours: ['23:10-08:00'],
  maxPerDay: 4,
  // 随机开口窗口占上限的百分比：默认 [10%, 50%]，1h 上限即 6~30 分钟。
  // 面板「人设 → 主动开口」可调；忙的时候仍被 occupied 拦，不会因此翻倍刷屏。
  rollMinPct: 10,
  rollMaxPct: 50,
  // 2026-12-09：biliShare 已废弃——B站刷不刷由她自己定，不再自动推。
}

const DEFAULTS = {
  preset: 'custom',
  selfRef: '我',
  callUser: '哥哥',
  traits: { ...DEFAULT_TRAITS },
  catchphrases: ['……', '嘿嘿'],
  body: '',
  proactive: { ...DEFAULT_PROACTIVE },
  // 人设每次新会话都会塞进她的 system prompt。她每天都在长、记住了就不必再推，
  // 面板「人设 → 取消推送」把它写成 false。只认显式 false，老配置一律当 true。
  promptPush: true,
}

export function personaPath(home = dshHome()) {
  return join(home, PERSONA_FILE)
}

const clamp = (value, min, max, fallback) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(Math.round(n), min), max)
}

function str(value, fallback, limit = 4000) {
  if (typeof value !== 'string') return fallback
  const text = value.replace(/\r\n/g, '\n')
  return text.length > limit ? text.slice(0, limit) : text
}

/** 亲密/粘人 → 最多几小时不找他。表来自 soulmate 那句「由性格推算」。 */
export function gapHoursFor(closeness) {
  const n = Number(closeness)
  if (!Number.isFinite(n)) return 3
  if (n >= 90) return 2
  if (n >= 70) return 3
  if (n >= 50) return 5
  if (n >= 30) return 8
  if (n >= 10) return 14
  return 24
}

/** 第一次跑：把 dsh-world 的老 persona.md 抄进 body 当底稿（只读它，不改它）。 */
function legacyBody(home) {
  const file = join(home, 'worlds', 'default', 'persona.md')
  try {
    if (!existsSync(file)) return ''
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '').trim()
    // 太长就没必要整个抄：只留前 3000 字，够她把语气认回来
    return text.length > 3000 ? text.slice(0, 3000) + '\n…' : text
  } catch {
    return ''
  }
}

function normalize(raw, home) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const traits = { ...DEFAULT_TRAITS }
  const given = source.traits && typeof source.traits === 'object' ? source.traits : {}
  for (const key of TRAIT_KEYS) traits[key] = clamp(given[key], 0, 100, DEFAULT_TRAITS[key])

  const phrases = Array.isArray(source.catchphrases)
    ? source.catchphrases
        .map((x) => String(x == null ? '' : x).trim())
        .filter(Boolean)
        .slice(0, 8)
    : source.catchphrases === undefined
      ? [...DEFAULTS.catchphrases]
      : []
  const proactiveRaw = source.proactive && typeof source.proactive === 'object' ? source.proactive : {}
  const quiet = Array.isArray(proactiveRaw.quietHours)
    ? proactiveRaw.quietHours
        .map((x) => String(x == null ? '' : x).trim())
        .filter((x) => /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(x))
        .slice(0, 4)
    : DEFAULT_PROACTIVE.quietHours
  // 随机窗口：两端都收在 1~100%，且最晚必须晚于最早，否则回退默认。
  const lo = clamp(proactiveRaw.rollMinPct, 1, 100, DEFAULT_PROACTIVE.rollMinPct)
  const hi = clamp(proactiveRaw.rollMaxPct, 1, 100, DEFAULT_PROACTIVE.rollMaxPct)
  const rollMinPct = Math.min(lo, hi - 1 >= 1 ? hi - 1 : DEFAULT_PROACTIVE.rollMinPct)
  const rollMaxPct = Math.max(hi, lo + 1 <= 100 ? lo + 1 : DEFAULT_PROACTIVE.rollMaxPct)

  return {
    preset: str(source.preset, 'custom', 40) || 'custom',
    selfRef: str(source.selfRef, DEFAULTS.selfRef, 12) || DEFAULTS.selfRef,
    callUser: str(source.callUser, DEFAULTS.callUser, 12) || DEFAULTS.callUser,
    traits,
    catchphrases: phrases.length ? phrases : [],
    promptPush: source.promptPush !== false,
    // 显式给了 body 就照写：空字符串表示「这段人设清空」，不许拿底稿偷偷填回去。
    // 只有字段根本不存在（第一次读、老配置）才从 persona.md 抄一份。
    body: source.body === undefined ? legacyBody(home) : str(source.body, ''),
    proactive: {
      enabled: proactiveRaw.enabled === true,
      manualGap: proactiveRaw.manualGap === true,
      maxGapHours: clamp(proactiveRaw.maxGapHours, 1, 72, gapHoursFor(traits.clinginess)),
      quietHours: quiet,
      maxPerDay: clamp(proactiveRaw.maxPerDay, 0, 24, DEFAULT_PROACTIVE.maxPerDay),
      rollMinPct,
      rollMaxPct,
      // biliShare 已废弃（B站不自动推），老配置里这个键读进来也不再生效。
    },
  }
}

/** 读配置。文件不存在就给一份默认（第一次读的时候把老 persona 抄进 body）。 */
export function readPersona(home = dshHome()) {
  const file = personaPath(home)
  let raw
  try {
    if (existsSync(file)) raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
  } catch {
    raw = undefined
  }
  const conf = normalize(raw, home)
  // 头一次：把底稿落盘，省得每次读都去翻老文件
  if (!raw) {
    try {
      writePersona({ ...conf, proactive: conf.proactive }, home)
    } catch {
      /* 写不了就每次算，不影响读 */
    }
  }
  return conf
}

/**
 * 把内心想法素材里的称呼占位符渲染成她此刻实际用的称呼。
 *
 * 素材（默认念头/体感/回看）里不写死「哥哥」——那只是众多可能称呼之一，
 * 写死了就跟着某一份设定走，改名/换称呼后自己冒出来的念头还喊旧的，很割裂。
 * 所以素材统一写 {{partner}}，递到她会话前在这里按 persona.callUser 真相源替换。
 * conf 里带了就用 conf.callUser（面板/会话注入），否则读 persona.json，再兜底「哥哥」。
 */
export function renderAddressee(text, conf = {}) {
  let callUser = typeof conf.callUser === 'string' && conf.callUser.trim() ? conf.callUser.trim() : ''
  if (!callUser) {
    try { callUser = readPersona(dshHome()).callUser } catch { callUser = '' }
  }
  if (!callUser) callUser = DEFAULTS.callUser
  return String(text ?? '').replace(/\{\{partner\}\}/gu, callUser)
}

/** 把补丁合并进去再落盘（tmp + rename）。只收认识的键。 */
export function writePersona(patch, home = dshHome()) {
  const current = normalize(readPersonaFileRaw(home), home)
  const next = normalize({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) }, home)
  // 单一真相源：manualGap 关着就永远按粘人算（面板那个框只是显示）；
  // 打开强制开关后才认 maxGapHours。这样两处不会再各说各话。
  if (next.proactive.manualGap !== true) {
    next.proactive.maxGapHours = gapHoursFor(next.traits.clinginess)
  }
  const file = personaPath(home)
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
  return next
}

function readPersonaFileRaw(home) {
  try {
    const file = personaPath(home)
    if (!existsSync(file)) return null
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
  } catch {
    return null
  }
}

/** 套预设：只算出一份完整的性格（不落盘）。面板拿它填表单，用户还得点保存。 */
export function applyPreset(key) {
  const preset = PRESETS[key]
  if (!preset) return null
  return normalize(
    {
      preset: key,
      selfRef: DEFAULTS.selfRef,
      callUser: DEFAULTS.callUser,
      traits: preset.traits,
      catchphrases: preset.catchphrases,
      body: preset.body,
    },
    dshHome(),
  )
}

/** 渲染成 prompt 里的一段话。空的时候返回空串（不要「暂无」这种废话）。 */
export function renderPersona(conf) {
  if (!conf) return ''
  const traits = TRAITS.map((t) => `${t.name} ${conf.traits[t.key]}`).join(' · ')
  const lines = [`# 我是谁`, selfLine({ ...conf, selfRef: conf.selfRef, callUser: conf.callUser })]
  lines.push('')
  lines.push(`## 脾气刻度（0-100，不是台词，是分寸）`)
  lines.push(traits)
  const notes = []
  if (conf.traits.clinginess >= 70) notes.push('粘人高：想哥哥就先说，不必等哥哥开口')
  if (conf.traits.clinginess <= 30) notes.push('粘人低：不主动凑，等哥哥来')
  if (conf.traits.brevity >= 70) notes.push('简短高：两三句说完')
  if (conf.traits.brevity <= 40) notes.push('简短低：可以讲长句、讲细节')
  if (conf.traits.sassiness >= 80) notes.push('毒舌高：可以先挑一句再给结论')
  if (conf.traits.tsundere >= 80) notes.push('嘴硬高：嘴上不认，事照做')
  if (notes.length) lines.push(notes.join('；'))
  if (conf.catchphrases.length) {
    lines.push('')
    lines.push('## 口头禅')
    lines.push(conf.catchphrases.map((x) => `- ${x}`).join('\n'))
  }
  const body = String(conf.body || '').trim()
  if (body) {
    lines.push('')
    lines.push('## 人设')
    lines.push(body)
  }
  return lines.join('\n')
}

/* ------------------------------------------------------------------ prompt section */

/**
 * 把性格挂成一个独立的 system prompt section。
 *
 * 一个 agent 只在建出来时读一次盘：性格是「会话级」的，半途换性格会让缓存前缀全失效，
 * 也跟她正在说的话对不上。面板上那句提示写的也是「新会话生效」。
 */
export function installPersonaSection(ctx, conf, isHer) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  const placed = new WeakSet()
  let lastLog = ''

  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    // 只挂给她自己的会话：助手窗、别家的会话不该长成琛琛的语气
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
    let current
    try {
      current = readPersona()
    } catch (error) {
      current = null
      console.log(`[dsh-chenchen] 性格没读出来：${error instanceof Error ? error.message : String(error)}`)
    }
    // 人设页「取消推送」：她已经记住自己是谁，不再往提示词里塞这段。
    // 已挂上的会话也靠 text() 每次读开关，关掉后下一次开口就不带，不用重启。
    if (!current || current.promptPush === false) {
      if (current && current.promptPush === false && lastLog !== 'off') {
        lastLog = 'off'
        console.log('[dsh-chenchen] 人设推送已关：不再注入 chenchen-persona')
      }
      return
    }
    placed.add(agent)
    const snapshot = renderPersona(current)
    if (!snapshot) return
    try {
      const order = typeof prompt.getSectionOrder === 'function' ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({
        name: 'chenchen-persona',
        order: order + 2,
        interpolate: false,
        text: () => {
          // 实时读开关：面板上点「取消 / 恢复推送」后，下一次渲染就按新状态走。
          try {
            return readPersona().promptPush === false ? '' : snapshot
          } catch {
            return snapshot
          }
        },
      })
      if (lastLog !== snapshot.slice(0, 40)) {
        lastLog = snapshot.slice(0, 40)
        console.log(`[dsh-chenchen] 性格已挂上（${snapshot.length} 字，preset=${current.preset}）`)
      }
    } catch (error) {
      console.log(`[dsh-chenchen] 性格没挂上：${error instanceof Error ? error.message : String(error)}`)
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
    /* 宿主没这层事件就只留面板 */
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
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: persona')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}
