/**
 * 桌宠通道：让琛琛能指挥屏幕上那只桌宠（深深）动起来。
 *
 * 走的是 dsh-pet 自己的 HTTP 接口（点播动画 / 摆位 / 气泡 / 睡·醒），一行它的代码都不改——
 * 插件升级不会把这里覆盖掉，反过来它想加动作素材也不关这边的事。
 *
 * 动作名字表和它菜单里「动作」那棵树同源（读它的 assets/config.jsonc），所以这边能点播的，
 * 右键菜单里一定点得到；名字对不上时按大意模糊找，找不到就明说，不瞎猜。
 *
 * 依赖只有 node 自带的东西 + 全局 fetch，单测不碰网络（网络调用都收在 request 里）。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** dsh-pet 在宿主上的路由前缀（它自己的 7340 是个名字，不是端口）。 */
const ROUTE = 'dsh-pet-7340'

/** 桌宠默认 id：配置 ~/.dsh/dsh-pet/main-config.jsonc 里只有这一只。 */
const DEFAULT_PET = 'main'

/** 默认端口：DSH Web GUI 的端口，桌宠插件挂在同一个 webserver 上。 */
const DEFAULT_PORT = 18187

/** 一次请求的超时：宿主要应答很快，慢就是没起来。 */
const TIMEOUT_MS = 4000

/** 她说「走两步」这类词时，这边替她翻译成哪几个动作。按顺序挑第一个能点播的。 */
/**
 * 她说「走两步」这类词时，这边替她翻译成哪几个动作。按顺序挑第一个能点播的。
 *
 * 两张皮，谁在跑就认谁：
 *  - 前一组是 2026-11-18 那套（52 个：44 表情 + 8 动作，像 aidale / selfie / 爱心眼）；
 *  - 后一组是现在这套（109 个中文名，像 螃蟹走路 / 轻快摇摆舞 / 点击回应-元气挥手）。
 * 2026-12-04 发现桌宠换回了后者，而表里只有前者的名字 —— 她说「开心」「跳舞」
 * 全被回成「没有这个动作」。现在两组并列，`matchAnim` 挑第一个在当前清单里找得到的。
 * 换回旧模型也不用再改这张表。
 */
export const ALIASES = {
  开心: ['爱心眼', '开心兴奋', '点击回应-开心跃动', '工作状态-雀跃庆祝'],
  高兴: ['开心兴奋', '点击回应-开心跃动'],
  爱心: ['爱心眼', 'love', '点击回应-开心跃动'],
  比心: ['爱心眼', '点击回应-元气挥手'],
  喜欢: ['爱心眼', '点击回应-开心跃动'],
  心动: ['心跳', '点击回应-害羞惊讶'],
  害羞: ['脸红', '点击回应-害羞惊讶'],
  脸红: ['脸红', '点击回应-害羞惊讶'],
  生气: ['生气', '点击回应-傲娇生气', '玩游戏气急败坏'],
  恼: ['生气', '点击回应-傲娇生气'],
  难过: ['悲伤', '工作状态-垂头叹气冒汗'],
  委屈: ['悲伤', '工作状态-垂头叹气冒汗'],
  哭: ['哭', '工作状态-垂头叹气冒汗'],
  困: ['闭眼口水', '哈欠连天', '原地小憩沉眠'],
  打盹: ['闭眼口水', '原地小憩沉眠'],
  晕: ['晕晕', '打瞌睡被惊醒'],
  疑惑: ['问号', '深度思考碎碎念'],
  疑问: ['问号', '深度思考碎碎念'],
  思考: ['呆呆眼', '问号', '深度思考碎碎念'],
  想事情: ['呆呆眼', '碎碎念-发呆碎碎念'],
  发呆: ['呆呆眼', '碎碎念-发呆碎碎念'],
  调皮: ['调皮', '偷吃零食被抓住', '点击回应-挠痒咯咯笑'],
  得意: ['墨镜', '小幅度原地360度旋转展示'],
  酷: ['墨镜', '小幅度原地360度旋转展示'],
  墨镜: ['墨镜', '小幅度原地360度旋转展示'],
  星星: ['星星眼', '放烟花'],
  花: ['情绪花花', '凭空生花', '蝴蝶蜜蜂环绕头顶开花'],
  猫: ['猫猫贴纸', '撸猫'],
  兔: ['兔兔贴纸', '动物环绕'],
  蝴蝶结: ['蝴蝶结贴纸', '凭空生花'],
  流汗: ['流汗', '摇扇纳凉'],
  汗: ['流汗', '摇扇纳凉'],
  吐舌: ['吐舌', '大口吃零食'],
  累: ['阴暗', '原地重力下蹲压缩'],
  闷: ['阴暗', '原地重力下蹲压缩'],
  震惊: ['感叹号', '被吓一跳'],
  惊讶: ['感叹号', '被吓一跳', '点击回应-害羞惊讶'],
  比耶: ['双手比耶', '点击回应-元气挥手'],
  挥手: ['双手比耶', '点击回应-元气挥手'],
  你好: ['双手比耶', '点击回应-元气挥手'],
  打招呼: ['双手比耶', '点击回应-元气挥手'],
  吐魂: ['吐魂', '打瞌睡被惊醒'],
  鲸鱼: ['鲸鱼', '蓝鲸现世', '鲸鱼吐泡泡特效'],
  自拍: ['selfie', '照镜子'],
  拍照: ['selfie', '照镜子'],
  相机: ['selfie', '照镜子'],
  番茄酱: ['ketchup', '大口吃零食'],
  开盖: ['openLid', '拆礼物'],
  泡泡: ['bubble', '鲸鱼吐泡泡特效', '吹气球'],
  喷水: ['splash', '玩水枪'],
  跳舞: ['aidale', '轻快摇摆舞', '优雅女仆舞', '可爱宅舞'],
  舞: ['aidale', '轻快摇摆舞', '优雅女仆舞', '可爱宅舞', '舞狮头'],
  // 下面几条是她常说的整句，名字里并不连续包含这些字，只能靠表。
  走两步: ['aidale', '螃蟹走路', '原地漂浮踏步'],
  散步: ['aidale', '螃蟹走路', '原地漂浮踏步'],
  伸个懒腰: ['超大伸懒腰'],
  伸懒腰: ['超大伸懒腰'],
  懒腰: ['超大伸懒腰'],
  睡觉: ['睡觉-开始'],
}

/**
 * 活动的编排：每步等多久、做什么。时间单位毫秒。
 *
 * 每步写的是**候选名**（names），不是死名字：桌宠身上那套动作换过一次又一次，
 * 写着「超大伸懒腰」的时候，正跑着的这块身体可能只有 stand / sit / wave 二十来个英文名，
 * 那一步就白演了。候选按顺序挑第一个在**当前清单里真找得到**的；一个都找不到就跳过这一步——
 * 宁可少演一下，也不拿字面相近的去点一个不相干的动作
 * （2026-12-08：'idle' 曾按字配到 'surprised'，收工演完挂了个震惊脸）。
 *
 * 两套名字并列：前一组是现在这块 2D 身体（stand / sit / wave / dance / thinking …），
 * 后一组是素材包里那套中文名（超大伸懒腰 / 螃蟹走路 / 呆呆眼 …）。
 */
const ACTIVITIES = {
  stroll: {
    label: '散步',
    steps: [
      { after: 0, names: ['walk', '螃蟹走路', '原地漂浮踏步', 'aidale'] },
      { after: 9000, names: ['walk', '螃蟹走路', '原地漂浮踏步', 'aidale'] },
      { after: 17000, names: ['walk', '螃蟹走路', '原地漂浮踏步', 'aidale'] },
      { after: 26000, names: ['stand', '待机呼吸休闲', 'idle'] },
    ],
    total: 26000,
  },
  dance: {
    label: '跳舞',
    steps: [
      { after: 0, names: ['dance', '轻快摇摆舞', 'aidale'] },
      { after: 9000, names: ['dance', '轻快摇摆舞', 'aidale'] },
      { after: 18000, names: ['dance', '轻快摇摆舞', 'aidale'] },
      { after: 28000, names: ['stand', '待机呼吸休闲', 'idle'] },
    ],
    total: 28000,
  },
  think: {
    label: '发呆想事情',
    steps: [
      { after: 0, names: ['thinking', '碎碎念-发呆碎碎念', '深度思考碎碎念'] },
      { after: 9000, names: ['thinking', '碎碎念-发呆碎碎念', '深度思考碎碎念'] },
      { after: 16000, names: ['stand', '待机呼吸休闲', 'idle'] },
    ],
    total: 16000,
  },
  // 凑过来：真的走一段路到屏幕中间，再挥个手。位移用 line 模式，看得见在走。
  come: {
    label: '凑过来',
    steps: [
      { after: 0, go: { x: 0.5, y: 0.55 } },
      { after: 1500, names: ['wave', '点击回应-元气挥手'] },
      { after: 6000, names: ['stand', '待机呼吸休闲', 'idle'] },
    ],
    total: 6000,
  },
  // 收工：把手里的东西放下，不是睡觉。原来她只有 sleep 一个「停手」的出口，
  // 于是每次想「这轮不折腾了」都说成「我睡啦，晚安」——跟她 22:10 的作息完全无关。
  // 这条只坐下来松口气、表情缓下来、再站起来待机，人还醒着。
  wrap: {
    label: '收工',
    steps: [
      { after: 0, names: ['sit', '超大伸懒腰', '原地重力下蹲压缩'] },
      { after: 5000, names: ['happy', '悠闲哼歌'] },
      { after: 13000, names: ['stand', '待机呼吸休闲', 'idle'] },
    ],
    total: 13000,
  },
}

/** 一步到底点播哪个名字：候选里第一个当前清单真有的；都没有 → null（这步跳过）。 */
export function stepName(step, names) {
  const list = (step && (step.names || (step.name ? [step.name] : []))) || []
  for (const want of list) {
    const hit = matchAnim(want, names)
    if (hit) return hit
  }
  return null
}

/** 正在跑的活动：同一时间只允许一段，免得两个编舞互相抢动画。 */
let running = null

/**
 * 她嘴里的「收工」：不是睡觉，是把手里的东西先放下。
 * 单独拎出来是因为 matchAnim 按字面找会配到「收红包」上去。
 */
export const WRAP_WORD = /收工|歇(?:一|口|个)?(?:会儿|会|下)|歇口气|歇手|不折腾|告一段落/u
export function looksLikeWrap(word) {
  return WRAP_WORD.test(String(word || ''))
}

/**
 * 手上有件事没收尾时，「像已经歇了」的身体动作一律不做。
 *
 * 判据只有一条：这动作会不会让「我正在做什么」跟身体对不上。原来只挡了「两件事同时登记」，
 * 于是她能一边写一边睡下——写着的那篇还在后台一笔一笔走，人已经躺平了，读着就假（2026-12-08）。
 * 返回要做的那件事（"睡"「收工」…）给回话用；不用拦的返回空串。
 */
const OFF_LIMITS = {
  sleep: '睡',
  wrap: '收工',
  come: '凑到屏幕中间去',
  go: '挪地方',
  stroll: '出去逛',
  dance: '跳舞',
}
// 用 act 说一个词时也算："睡觉""歇一会儿"是歇，"跳舞""出去逛"是另起一件事。
// 「走两步」不算——在屋里挪两步不改变"我正在写"。
const SLEEPY_WORD = /睡|打盹|困了|歇(?:一|会)|收工|跳舞|舞|散步|逛/u
export function offLimitsWhileBusy(action, name) {
  const act = String(action || '').trim()
  if (act === 'act') return SLEEPY_WORD.test(String(name || '')) ? String(name || '').trim() || '歇会儿' : ''
  return OFF_LIMITS[act] || ''
}

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function readJsonc(file) {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')
    return JSON.parse(stripJsonComments(text))
  } catch {
    return undefined
  }
}

/** 去掉 // 与块注释，字符串里的不算。**只做一次扫描**，不追求通用 jsonc。 */
export function stripJsonComments(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      out += '\n'
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 1
      out += ' '
      continue
    }
    out += ch
  }
  return out
}

/**
 * 找 dsh-pet 的配置文件：优先配置里的 petAssets，否则在各 profile 的 node_modules 里扫。
 * 读不到返回 undefined，调用方据此改用素材文件名兜底。
 */
export function findPetAssets(conf = {}) {
  if (typeof conf.petAssets === 'string' && conf.petAssets.trim() && existsSync(conf.petAssets.trim())) {
    return conf.petAssets.trim()
  }
  const profiles = join(dshHome(), 'profiles')
  let names = []
  try {
    names = readdirSync(profiles, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return undefined
  }
  for (const name of names) {
    const file = join(profiles, name, 'node_modules', 'dsh-pet', 'assets', 'config.jsonc')
    if (existsSync(file)) return file
  }
  return undefined
}

/** 配置里某一类的动画池（与 dsh-pet 菜单树同一口径）。 */
export function collectAnimNames(animations) {
  const src = animations && typeof animations === 'object' ? animations : {}
  const out = []
  const push = (list) => {
    for (const item of Array.isArray(list) ? list : []) {
      if (typeof item === 'string' && item && !out.includes(item)) out.push(item)
    }
  }
  push(src.idle)
  push(src.turn)
  push(src.drag)
  push(src.clicks)
  const moves = src.moves && typeof src.moves === 'object' ? src.moves : {}
  if (Array.isArray(moves.actions)) {
    for (const action of moves.actions) {
      if (action && typeof action === 'object' && typeof action.name === 'string') push([action.name])
    }
  }
  for (const category of Array.isArray(src.categories) ? src.categories : []) {
    if (category && typeof category === 'object') push(category.actions)
  }
  const events = src.events && typeof src.events === 'object' ? src.events : {}
  for (const pool of Object.values(events)) {
    for (const slot of Array.isArray(pool) ? pool : []) {
      if (typeof slot === 'string') push([slot])
      else push(slot)
    }
  }
  for (const set of Array.isArray(src.sleep) ? src.sleep : []) {
    if (set && typeof set === 'object') {
      push(set.start)
      push(set.loop)
      push(set.end)
    }
  }
  return out
}

/** 可点播的动作清单；配置读不到时退到素材目录里的文件名。结果按文件缓存一次。 */
export function animNames(conf = {}) {
  const assets = findPetAssets(conf)
  if (assets) {
    const parsed = readJsonc(assets)
    if (parsed) {
      const animations =
        parsed.animations && typeof parsed.animations === 'object'
          ? parsed.animations
          : parsed.pets && Array.isArray(parsed.pets) && parsed.pets[0] && parsed.pets[0].animations
      const names = collectAnimNames(animations)
      if (names.length) return names
    }
    // 配置读坏了：素材目录里有什么就先认什么，至少不掉进「什么都不能点」
    try {
      const dir = join(assets, '..', 'webm')
      const files = readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.webm'))
      if (files.length) return files.map((name) => name.replace(/\.webm$/iu, ''))
    } catch {
      /* 素材目录也没有，交给下面返回空 */
    }
  }
  return []
}

/**
 * 按她说的词找一个能点播的动作名。
 * 顺序：原名精确 → 名字里含这个词 → 别名表命中 → 按共同字数排第一；都不行 null。
 */
export function matchAnim(word, names, aliases = ALIASES) {
  const raw = typeof word === 'string' ? word.trim() : ''
  if (!raw || !Array.isArray(names) || !names.length) return null
  if (names.includes(raw)) return raw

  const contained = names.filter((name) => name.includes(raw))
  if (contained.length) return contained[0]

  const keys = Object.keys(aliases).sort((a, b) => b.length - a.length)
  const key = keys.find((alias) => raw.includes(alias) || alias.includes(raw))
  if (key) {
    const hit = aliases[key].find((name) => names.includes(name))
    if (hit) return hit
  }

  // 最后按字重合度：她可能说了个近义词，挑字面上最接近的那个。
  // 只在她说的是中文时才算——英文名字（stand / surprised / walk）按字母重合比，
  // 会把 'idle' 配成 'surprised' 这类完全不相干的动作。
  if (!/[\u4e00-\u9fff]/u.test(raw)) return null
  let best = null
  let bestScore = 0
  for (const name of names) {
    let score = 0
    for (const ch of new Set(raw)) if (name.includes(ch)) score += 1
    if (score > bestScore) {
      bestScore = score
      best = name
    }
  }
  return bestScore >= Math.min(2, Array.from(raw).length) ? best : null
}

/** 端口与地址：chenchen.json 里写的 petBase 每次现读（改配置不用等 DSH 重启），再退回插件配置 / 缓存 / 默认。 */
export function endpoint(conf = {}) {
  const live = readPetBase()
  const base =
    live ||
    (typeof conf.petBase === 'string' && /^https?:\/\//iu.test(conf.petBase.trim())
      ? conf.petBase.trim().replace(/\/+$/u, '')
      : `http://127.0.0.1:${Number(conf.petPort) > 0 ? Number(conf.petPort) : (readPortCache() || DEFAULT_PORT)}`)
  return `${base}/${ROUTE}`
}

/** 读 ~/.dsh/chenchen.json 的 petBase；坏文件当没写。 */
function readPetBase() {
  try {
    const file = join(dshHome(), 'chenchen.json')
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    const base = typeof raw.petBase === 'string' ? raw.petBase.trim() : ''
    return base && /^https?:\/\//iu.test(base) ? base.replace(/\/+$/u, '') : null
  } catch {
    return null
  }
}

/** 端口落盘缓存：DSH 重启会换端口，但绝大多数时候一次探测能用很久。 */
function portCacheFile() {
  return join(dshHome(), 'chenchen.pet.json')
}

function readPortCache() {
  try {
    const raw = JSON.parse(readFileSync(portCacheFile(), 'utf8'))
    const port = Number(raw && raw.port)
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
  } catch {
    return null
  }
}

function writePortCache(port) {
  try {
    mkdirSync(dshHome(), { recursive: true })
    writeFileSync(portCacheFile(), JSON.stringify({ port, at: new Date().toISOString() }), 'utf8')
  } catch {
    /* 写不了就每次重新探测，不影响功能 */
  }
}

/** 进程内记住一次探到的端口，后面几轮调用不重复探测。 */
let resolvedBase = null

/** 试一个端口：能连通、且回的确实是 DSH 的 state 快照才算数。 */
async function speaksDsh(port) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  timer.unref?.()
  try {
    const response = await fetch(`http://127.0.0.1:${port}/${ROUTE}/state`, { signal: controller.signal })
    if (!response.ok) return false
    const data = await response.json()
    return Boolean(data && typeof data === 'object' && (data.sections || data.pets))
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** 某个端口上有没有人听（比发 HTTP 快得多，扫端口用）。 */
function portOpen(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    let settled = false
    const done = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(80, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** 候选端口：明说的 → 环境变量 → 上次探到的 → 历史见过的。 */
export function candidatePorts(conf = {}) {
  const out = []
  const push = (value) => {
    const port = Number(value)
    if (Number.isInteger(port) && port > 0 && port < 65536 && !out.includes(port)) out.push(port)
  }
  push(conf.petPort)
  push(process.env.DSH_WEB_PORT)
  push(process.env.DSH_PORT)
  push(readPortCache())
  push(38213)
  push(18187)
  return out
}

/**
 * 找出 DSH 这轮开在哪个端口。
 *
 * 端口每次重启都换，所以不能写死：先试候选，最后才扫一遍本机高位端口。
 * 扫一次约几秒，探到就落盘，后面直接命中缓存。
 */
export async function resolveBase(conf = {}) {
  // 2026-11-24：chenchen.json 里写的 petBase 每次现读，优先于插件启动时的快照。
  // 之前总控把 petBase 设成 127.0.0.1:1（切断联系），后来改回 18930，但这里一直拿旧的
  // conf.petBase，结果她永远叫不动自己。
  const live = readPetBase()
  if (live) return { ok: true, base: live }
  if (typeof conf.petBase === 'string' && /^https?:\/\//iu.test(conf.petBase.trim())) {
    return { ok: true, base: conf.petBase.trim().replace(/\/+$/u, '') }
  }
  if (resolvedBase) return { ok: true, base: resolvedBase }

  for (const port of candidatePorts(conf)) {
    if (await speaksDsh(port)) {
      resolvedBase = `http://127.0.0.1:${port}`
      writePortCache(port)
      return { ok: true, base: resolvedBase }
    }
  }

  // 兜底：扫本机 10000~65535 的监听端口，撞上再验一次是不是它。
  // 早先只扫到 40000，可 DSH 有一次落到了 49259，结果整条桌宠通道失联（2026-11-12）。
  for (let start = 10000; start < 65535; start += 600) {
    const end = Math.min(start + 600, 65535)
    const ports = []
    for (let port = start; port < end; port += 1) ports.push(port)
    const hits = (await Promise.all(ports.map((port) => portOpen(port).then((open) => (open ? port : 0))))).filter(
      Boolean,
    )
    for (const port of hits) {
      if (await speaksDsh(port)) {
        resolvedBase = `http://127.0.0.1:${port}`
        writePortCache(port)
        return { ok: true, base: resolvedBase }
      }
    }
  }
  return { ok: false, base: null }
}

function petId(conf = {}) {
  const id = typeof conf.petId === 'string' ? conf.petId.trim() : ''
  return id || DEFAULT_PET
}

/** 发一条指令；返回宿主回的那份 JSON（失败也是 JSON，它一律 200 + {ok:false}）。 */
async function request(conf, path, { method = 'GET', body } = {}) {
  const where = await resolveBase(conf)
  if (!where.ok) {
    return {
      status: 0,
      data: { ok: false, reason: 'unreachable', message: '找不到正在跑的 DSH（端口换了，扫了一遍也没认出来）' },
    }
  }
  const id = encodeURIComponent(petId(conf))
  const url = `${where.base}/${ROUTE}/${path}?pet=${id}&surface=any`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  timer.unref?.()
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    try {
      return { status: response.status, data: JSON.parse(text) }
    } catch {
      return { status: response.status, data: { ok: false, message: text.slice(0, 200) } }
    }
  } catch (error) {
    const why = error && error.name === 'AbortError' ? `等了 ${TIMEOUT_MS}ms 没应答` : String(error && error.message)
    return { status: 0, data: { ok: false, reason: 'unreachable', message: `连不上桌宠（${where.base}）：${why}` } }
  } finally {
    clearTimeout(timer)
  }
}

/** 点播一个动作。 */

export async function bodyNames(conf = {}) {
  const r = await request(conf, 'state', { method: 'GET' })
  const names = (r.data && r.data.pets && r.data.pets.main && r.data.pets.main.names) || null
  if (!names) return null
  return {
    motion: Array.isArray(names.motion) ? names.motion.slice() : [],
    expression: Array.isArray(names.expression) ? names.expression.slice() : [],
    all: [
      ...(Array.isArray(names.motion) ? names.motion : []),
      ...(Array.isArray(names.expression) ? names.expression : []),
    ],
  }
}

export async function act(conf, word) {
  const body = await bodyNames(conf)
  const names = body && body.all.length ? body.all : animNames(conf)
  const name = matchAnim(word, names)
  if (!name) {
    return {
      ok: false,
      text: `没有「${word}」这个动作。能点的有 ${names.length} 个，比较像的有：${pick(names, 8).join('、')}。`,
    }
  }
  const r = await request(conf, 'anim', { method: 'POST', body: { name } })
  if (r.data && r.data.ok) return { ok: true, text: `（尾巴一晃）${name}，做好啦～` }
  return { ok: false, text: `诶，这个动作我没做出来（${r.data && r.data.reason ? r.data.reason : '未知原因'}）：${(r.data && r.data.message) || ''}` }
}

/** 挪到屏幕上的某个位置。x/y 是 0~1 的归一化坐标。 */
export async function go(conf, { x, y, mode = 'line', duration = 1200 } = {}) {
  const nx = Number(x)
  const ny = Number(y)
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return { ok: false, text: 'x 和 y 都得给，0~1 之间（0.5 是屏幕中间）。' }
  }
  const r = await request(conf, 'position', {
    method: 'POST',
    body: { x: nx, y: ny, mode, ...(mode === 'line' ? { duration: Number(duration) } : {}) },
  })
  if (r.data && r.data.ok) {
    return { ok: true, text: `（挪过去站好）到 x=${Math.round(r.data.x * 100)}%、y=${Math.round(r.data.y * 100)}% 啦。` }
  }
  return { ok: false, text: `诶，没挪过去（${(r.data && r.data.reason) || '未知原因'}）：${(r.data && r.data.message) || ''}` }
}

/** 让它冒个泡说一句话（不走它的 AI，台词就是这里给的）。 */
export async function say(conf, text, duration = 12000) {
  const value = typeof text === 'string' ? text.trim() : ''
  if (!value) return { ok: false, text: '想说什么呀？把话放进 text。' }
  const r = await request(conf, 'broadcast', { method: 'POST', body: { text: value, duration } })
  if (r.data && r.data.ok) return { ok: true, text: `（冒了个泡）说了句「${value}」～` }
  return { ok: false, text: `诶，没说成（${(r.data && r.data.reason) || '未知原因'}）：${(r.data && r.data.message) || ''}` }
}

/** 叫它睡下 / 叫醒。 */
export async function sleep(conf, wake = false) {
  const r = await request(conf, wake ? 'wake' : 'sleep', { method: 'POST', body: {} })
  if (r.data && r.data.ok) return { ok: true, text: wake ? '（伸了个懒腰）醒啦～' : '（尾巴垂下来）我睡啦，晚安。' }
  return { ok: false, text: `诶，没成（${(r.data && r.data.reason) || '未知原因'}）：${(r.data && r.data.message) || ''}` }
}

/** 照镜子：截一张身体现在的样子，存进房间的 镜子\ 里。2026-12-02 补的——她 prompt 里一直写着「照镜子时看到的就是我」，但一直没有这面镜子。 */
/**
 * 照镜子。
 * 2026-12-05：以前是直接截屏——她没换姿势，每张都是同一张图。
 * 现在先挑一个表情（默认随机、也可以指定），截完再放回原来的脸，
 * 这样每张都不同，而且看得出「这一刻是什么心情」。
 */
export async function mirror(conf, options = {}) {
  const want = typeof options.face === 'string' ? options.face.trim() : ''
  let switched = ''
  try {
    const body = await bodyNames(conf)
    const pool = body && body.expression.length ? body.expression : []
    const before = await request(conf, 'state')
    const now = (before.data && before.data.pets && before.data.pets.main && before.data.pets.main.anim && before.data.pets.main.anim.data) || null
    const back = now && now.kind === 'expression' ? now.name : ''
    if (pool.length) {
      const face = want && pool.includes(want) ? want : pool[Math.floor(Math.random() * pool.length)]
      if (face && face !== back) {
        await request(conf, 'anim', { method: 'POST', body: { name: face } })
        switched = face
        await new Promise((resolve) => setTimeout(resolve, 260))
      }
    }
  } catch {
    /* 换表情失败也照样照，不影响 */
  }

  const r = await request(conf, 'mirror', { method: 'POST', body: {} })

  // 照完放回原来的脸，别让她一直挂着照镜子的表情
  if (switched) {
    try {
      const body = await bodyNames(conf)
      const back = body && body.expression.length ? 'neutral' : ''
      if (back) await request(conf, 'anim', { method: 'POST', body: { name: back } })
    } catch {
      /* 放不回去也不影响 */
    }
  }
  if (!r.data || r.data.ok === false) {
    return { ok: false, text: `诶，没照成：${(r.data && (r.data.message || r.data.reason)) || '那边没应答'}` }
  }
  return {
    ok: true,
    text: `（对着镜子照了照）照好啦，存在「${r.data.path}」（${Math.round((r.data.bytes || 0) / 1024)} KB）。那张就是我现在的样子呀。`,
  }
}

/** 它此刻在什么位置、朝向哪边、在做什么、有没有在说话。 */
export async function look(conf) {
  const pose = await request(conf, 'pose')
  const state = await request(conf, 'state')
  if (!state.data || state.data.ok === false) {
    return { ok: false, text: `咦，看不清自己现在什么样：${(state.data && state.data.message) || '那边没应答'}` }
  }
  const id = petId(conf)
  const leaf = (state.data.pets && state.data.pets[id]) || {}
  const anim = leaf.anim && leaf.anim.data ? leaf.anim.data : null
  const said = leaf.say && leaf.say.data ? leaf.say.data : null
  const who = pose.data && pose.data.ok ? pose.data : null
  const parts = []
  if (who) {
    parts.push(`在屏幕 ${Math.round(who.x * 100)}% × ${Math.round(who.y * 100)}% 的位置`)
    parts.push(who.facing === 'right' ? '朝右' : '朝左')
  } else {
    parts.push('位置没读到（桌面端可能没起来）')
  }
  if (anim && anim.name) parts.push(`正在做「${anim.name}」`)
  if (anim && anim.url) parts.push('正在播一个外面的视频')
  if (said && said.text) parts.push(`刚在说「${said.text}」`)
  return { ok: true, text: `（低头看了看自己）我现在呀：${parts.join('，')}。` }
}

/** 从清单里挑几个名字当提示：系统类的（点击回应 / 碎碎念 / 工作状态 / 余额）排后面。 */
function pick(names, count, keyword) {
  const list = Array.isArray(names) ? names : []
  if (keyword) {
    const hit = list.filter((name) => name.includes(keyword))
    if (hit.length) return hit.slice(0, count)
  }
  const system = /^(点击回应-|碎碎念-|工作状态-|余额-|睡觉-)/u
  const everyday = list.filter((name) => !system.test(name))
  return (everyday.length >= count ? everyday : list).slice(0, count)
}

/**
 * 跑一段活动（散步 / 跳舞 / 发呆）。不等着它播完，先回话，剩下的时间线在后台走。
 * 同一时间只跑一段，第二段直接拒绝——两个编排同时点播只会互相打断。
 */
export function startActivity(conf, kind = 'stroll') {
  const plan = ACTIVITIES[kind]
  if (!plan) {
    return { ok: false, text: `没有这种活动：${kind}。现在有：${Object.keys(ACTIVITIES).join(' / ')}。` }
  }
  if (running) {
    return { ok: false, text: `我正${running}呢，等这一段走完再说嘛。` }
  }
  running = plan.label
  // 清单以**身上真有的**为准（她这会儿多半还没醒，读不到才退到素材配置）。
  // 只读一次，几段编排共用；读失败不挡演出，按素材配置那边试着点。
  let resolving = null
  const resolveNames = () => {
    if (!resolving) {
      resolving = bodyNames(conf)
        .then((body) => (body && body.all.length ? body.all : null))
        .catch(() => null)
        .then((live) => live || animNames(conf))
    }
    return resolving
  }
  const timers = []
  const finish = () => {
    running = null
    for (const timer of timers) clearTimeout(timer)
    timers.length = 0
  }
  // 她睡着的时候，身上什么动作都点不动（宿主直接回「她在睡觉」）。
  // 这段是她自己叫自己动，不是别人去吵她：撞上睡着就先醒一下，只醒这一次。
  let woken = false
  const playStep = async (step) => {
    const names = await resolveNames()
    const name = stepName(step, names)
    if (!name) return
    const r = await request(conf, 'anim', { method: 'POST', body: { name } })
    if (!woken && r.data && r.data.ok === false && r.data.reason === 'sleeping') {
      woken = true
      await request(conf, 'wake', { method: 'POST', body: {} })
      await request(conf, 'anim', { method: 'POST', body: { name } })
    }
  }
  for (const step of plan.steps) {
    const timer = setTimeout(() => {
      // 一步要么是挪位置，要么是点播动作：两种都走同一组接口，不额外记账。
      // 名字先按候选表落在当前清单上；一个都认不出就不发这一步（发个不存在的名字等于白点，
      // 发个近似的更糟——会真演成另一个动作）。
      if (step.go) {
        request(conf, 'position', { method: 'POST', body: { ...step.go, mode: 'line', duration: 1200 } }).catch(() => {})
        return
      }
      playStep(step).catch(() => {})
    }, step.after)
    timer.unref?.()
    timers.push(timer)
  }
  const done = setTimeout(finish, plan.total + 8000)
  done.unref?.()
  timers.push(done)
  return { ok: true, text: `（尾巴一甩）${plan.label}去啦，大概 ${Math.round(plan.total / 1000)} 秒，我自己走完，你先忙～` }
}

/** 单测用：把别名表和动作清单拿出来（不联网）。 */
export const __test__ = { ALIASES, ACTIVITIES, endpoint, petId, DEFAULT_PET }
