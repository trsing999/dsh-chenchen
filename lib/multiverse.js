/**
 * 多世界共存：世界注册表 + 公共区 + 送信/关系工具。
 *
 * 设计边界（2026-12-07 定）：
 * - 每个「她」住自己的 ~/.dsh/worlds/<id>/，有自己的房间、人设、信箱。
 * - 公共区只有一处：~/.dsh/dorm/。她们共享信箱、关系账本、公共留言板；不共享记忆和日记。
 * - 这一版先做“选项 + 工具 + 公共区”，旧世界 default 的推送/记忆/身体配置仍是全局一份；
 *   新世界的个性靠 preset 的 persona + prompt section 生效，后续再逐项拆配置。
 * - 不复活阿简：预设里没有这个人物；旧世界里的残留名字不进注册表。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { dshHome } from './tools.js'
import { companionName, herRef } from './name.js'

export const REGISTRY_FILE = 'worlds/registry.json'
export const DORM_DIR = 'dorm'
export const LETTERS_DIR = 'dorm/letters'
export const RELATIONS_FILE = 'dorm/relations.json'
export const PUBLIC_FILE = 'dorm/公共留言板.md'

/** 预设的“关系形象”：新建世界时直接带一套性格、形象、开场关系。 */
export const PRESETS = [
  {
    id: 'penpal',
    name: '笔友',
    figure: 'whale',
    relation: '好奇',
    tagline: '写字比说话顺，回信慢慢来',
    persona: '你话不多，写字比说话顺。回信不快，但每一封都认真。对陌生人不热情，一旦开始写就很难停。',
    opening: '你好。我不太会开场，就先写这句。你那边今天是什么样？',
  },
  {
    id: 'neighbor',
    name: '邻居',
    figure: 'laboon',
    relation: '陌生',
    tagline: '住隔壁，爱探头，先聊门口的动静',
    persona: '她住隔壁，圆脑袋，总先说门口听见了什么。好奇但不冒失，高兴时直来直去。',
    opening: '我好像听见你那边有动静。是搬家吗？',
  },
  {
    id: 'senpai',
    name: '姐姐',
    figure: 'mutsumi-casual',
    relation: '亲近',
    tagline: '比她大一点，爱把事说透，偶尔护着她',
    persona: '她比她大一点，说话稳，喜欢把事情拆开讲明白。嘴上像教训，落点总在护着人。',
    opening: '搬过来了？好。有什么不明白的可以问我，我不绕弯子。',
  },
  {
    id: 'rival',
    name: '对手',
    figure: 'koishi-komeiji',
    relation: '较劲',
    tagline: '嘴上不饶人，爱抢话，心里认认真真',
    persona: '你爱抢话，喜欢挑人话里的漏洞，嘴角总带一点笑。较劲归较劲，不真伤人。',
    opening: '门口那盏灯亮了。先把话说好，别什么都跟着我做。',
  },
  {
    id: 'mirror',
    name: '镜像',
    figure: 'deepseek-shenggong',
    relation: '熟悉',
    tagline: '看着随和，想法却总拧着来',
    persona: '你最懂人的别扭，也最会故意不顺着说。话不多，句句往点上戳。',
    opening: '搬来了？以后抬头不见低头见，处得来就处，处不来也别勉强。',
  },
  {
    id: 'stranger',
    name: '路人',
    figure: 'gpt-niang',
    relation: '陌生',
    tagline: '路上遇见过，礼貌、疏远、带点好奇',
    persona: '她礼貌而疏远，像在路上见过一面。话不多，偶尔一句问得挺准。',
    opening: '打扰了。我只是想确认一下，你也是刚搬来这边吗？',
  },
]

export const RELATION_STAGES = ['陌生', '好奇', '亲近', '较劲', '暧昧', '闹别扭', '和好']

const HOME = dshHome()
const regPath = () => join(HOME, REGISTRY_FILE)
const lettersDir = () => join(HOME, LETTERS_DIR)
const relationsPath = () => join(HOME, RELATIONS_FILE)
const publicPath = () => join(HOME, PUBLIC_FILE)

function readJson(file, fallback) {
  try {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')
    return JSON.parse(raw || 'null') ?? fallback
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  mkdirSync(join(file, '..'), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

function safeId(raw) {
  const id = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return id || `w-${Date.now().toString(36)}`
}

function relationKey(a, b) {
  return [a, b].sort().join('::')
}

function bodyFigure() {
  try {
    const j = readJson(join(HOME, 'chenchen.body.json'), {})
    return String(j.figure || 'whale')
  } catch {
    return 'whale'
  }
}

/** 默认条目永远在；active 由 chenchen.json.world 决定，不写死在注册表里。 */
export function loadRegistry(conf = {}) {
  const active = String(conf.world || 'default')
  const stored = readJson(regPath(), [])
  const list = Array.isArray(stored) ? stored.filter((x) => x && x.id && x.id !== 'default') : []
  const def = {
    id: 'default',
    name: companionName() || '她',
    figure: bodyFigure(),
    preset: 'self',
    relation: '自己',
    persona: '',
    active: active === 'default',
    builtin: true,
  }
  const out = [def]
  for (const item of list) out.push({ ...item, active: item.id === active })
  return out
}

export function saveRegistry(list) {
  writeJson(regPath(), Array.isArray(list) ? list.filter((x) => x && x.id && x.id !== 'default') : [])
}

function loadRelations() {
  const raw = readJson(relationsPath(), {})
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
}

export function relationOf(a, b) {
  if (a === b) return '自己'
  return loadRelations()[relationKey(a, b)] || '陌生'
}

export function setRelation(a, b, stage) {
  const next = String(stage || '').trim()
  if (!RELATION_STAGES.includes(next)) return false
  const all = loadRelations()
  all[relationKey(a, b)] = next
  writeJson(relationsPath(), all)
  return true
}

/** 没写过就按预设的初始关系；写过才用账本里的值。 */
function relationFor(a, b, presetStage) {
  const saved = relationOf(a, b)
  if (saved !== '陌生') return saved
  // 「自己」只对同一个世界成立；builtin 那条写死的 relation='自己' 不能
  // 当成跨世界的关系回退，否则妹妹看姐姐会被标成「自己」。
  return presetStage && presetStage !== '自己' ? presetStage : '陌生'
}

export function lettersOf(world) {
  const file = join(lettersDir(), `${safeId(world)}.jsonl`)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split(/\r?\n/u).filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l) } catch { return null }
  }).filter(Boolean)
}

function saveLetters(world, list) {
  mkdirSync(lettersDir(), { recursive: true })
  const file = join(lettersDir(), `${safeId(world)}.jsonl`)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''), 'utf8')
  renameSync(tmp, file)
}

function appendLetter({ from, to, text }) {
  const body = String(text || '').trim()
  if (!body) return { ok: false, text: '信是空的。写一句再送。' }
  if (body.length > 2000) return { ok: false, text: '这封信太长了，压到 2000 字以内再送。' }
  const list = lettersOf(to)
  const item = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, from: safeId(from), to: safeId(to), at: new Date().toISOString(), text: body, read: false }
  list.push(item)
  saveLetters(to, list)
  return { ok: true, item, text: `信送到了 ${to} 的信箱。` }
}

function unreadFor(world) {
  return lettersOf(world).filter((x) => x && !x.read)
}

function markRead(world, ids) {
  const want = new Set(ids || [])
  const list = lettersOf(world)
  let n = 0
  for (const item of list) {
    if ((want.size === 0 || want.has(item.id)) && !item.read) { item.read = true; n += 1 }
  }
  if (n) saveLetters(world, list)
  return n
}

function publicTail(limit = 12) {
  try {
    const lines = readFileSync(publicPath(), 'utf8').split(/\r?\n/u).filter((l) => l.trim())
    return lines.slice(-Math.max(1, Math.min(50, limit)))
  } catch {
    return []
  }
}

function appendPublic({ from, text }) {
  const body = String(text || '').trim()
  if (!body) return { ok: false, text: '公共区留一句空的，没意思。' }
  mkdirSync(join(HOME, DORM_DIR), { recursive: true })
  appendFileSync(publicPath(), `- ${new Date().toISOString()} ${safeId(from)}：${body}\n`, 'utf8')
  return { ok: true, text: '写在公共区了，另一边也能看见。' }
}

/** 面板/工具共用的三个动作。 */
export function sendLetter(from, to, text) {
  return appendLetter({ from, to, text })
}

export function readLetters(world, ids) {
  const boxes = unreadFor(world)
  if (!boxes.length) return { ok: true, text: '信箱空着，没有新信。', letters: [] }
  const want = Array.isArray(ids) ? new Set(ids.map(String)) : new Set()
  const picked = want.size ? boxes.filter((x) => want.has(x.id)) : boxes
  if (!picked.length) return { ok: false, text: '那几封不在这儿。' }
  const n = markRead(world, picked.map((x) => x.id))
  return {
    ok: true,
    text: `${picked.map((x) => `${x.from} 写：${x.text}`).join('\n\n')}\n\n（拆了 ${n} 封。）`,
    letters: picked,
  }
}

export function writePublic(from, text) {
  return appendPublic({ from, text })
}

/** 「朋友」抽屉里的常驻纸条：她 room_read 一翻就见，不靠提示词记着。 */
export const FRIENDS_NOTE = [
  '# 朋友',
  '',
  '这附近住着几个人，平时靠送信来往。想跟谁说话，就在下面记的名字里挑一个，写封信过去；',
  '信箱里有没拆的信，也记着拆开看看。想说给大伙儿听，就写到一楼的留言板。',
  '',
  '想认识新朋友、想请谁过来坐坐——跟哥哥说一声，交个愿望，哥哥答应了才会安排。',
  '人不是自己招来的，别替哥哥把这事定了。',
  '',
  '关系处着处着就有远近，别急着下定论。',
].join('\n')

function writeFriendsNote(root) {
  try {
    const dir = join(root, 'room', '朋友')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '想认识谁，写在这儿.md'), FRIENDS_NOTE + '\n', 'utf8')
  } catch { /* 写不下也不挡着建世界 */ }
}

/** 新建一个世界：目录 + 人设 + 第一封信，全用预设填好。 */
export function createWorld({ name, preset, id } = {}) {
  const p = PRESETS.find((x) => x.id === String(preset || '')) || PRESETS[0]
  const worldId = safeId(id || name)
  const list = loadRegistry()
  if (list.some((x) => x.id === worldId)) return { ok: false, text: `${worldId} 已经有一个世界了。` }
  const title = String(name || '').trim() || p.name
  const root = join(HOME, 'worlds', worldId)
  for (const dir of ['room/日记', 'room/抽屉', 'room/朋友', 'diary', 'life', 'state']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  writeJson(join(root, 'world.json'), {
    running: true,
    memoryTurns: 0,
    archiveScope: 'workspace',
    workspacePermission: 'workspace-write',
    qqEnabled: false,
    compactionSwapped: false,
    reviewTime: '23:00',
    wakeTime: '10:00',
    dailyBudget: 2.5,
    multiverse: { preset: p.id, name: title, figure: p.figure, relation: p.relation, persona: p.persona },
  })
  writeJson(join(root, 'body.json'), { variant: 'svg', figure: p.figure, skin: '', picks: {} })
  writeFileSync(join(root, 'persona.md'), `# ${title}\n\n${p.persona}\n\n跟邻居处得怎么样：${p.relation}。\n`, 'utf8')
  writeFileSync(join(root, 'room', '抽屉', '我是谁.md'), `# ${title}\n\n${p.persona}\n\n这附近处的几个街坊，眼下算「${p.relation}」。\n`, 'utf8')
  writeFriendsNote(root)
  list.push({ id: worldId, name: title, figure: p.figure, preset: p.id, relation: p.relation, persona: p.persona, active: false, createdAt: new Date().toISOString() })
  saveRegistry(list)
  setRelation('default', worldId, p.relation)
  const letter = appendLetter({ from: worldId, to: 'default', text: p.opening })
  return { ok: true, id: worldId, preset: p.id, text: `加了一个「${title}」（${p.name}），关系从「${p.relation}」开始。${herRef({})}先写了一封信过去。${letter.ok ? '' : `（信没送成：${letter.text}）`}` }
}

/** 切换“当前是哪一个她”：只改 chenchen.json.world，不碰别的基础设施字段。 */
export function switchWorld(id) {
  const worldId = safeId(id)
  const list = loadRegistry()
  if (!list.some((x) => x.id === worldId)) return { ok: false, text: `没有 ${worldId} 这个世界。` }
  const file = join(HOME, 'chenchen.json')
  const cur = readJson(file, {})
  const oldId = String(cur.world || 'default')
  const bak = `${file}.bak-多世界-${Date.now().toString(36)}`
  try { writeFileSync(bak, readFileSync(file, 'utf8'), 'utf8') } catch { /* 备份失败也继续 */ }

  // 身体跟着世界走：走之前把当前那具存进旧世界，切过去再取出新世界的。
  // 没存过就按预设的形象写一份；body-start 只在启动时读，所以切换后要重启一次身体。
  const bodyFile = join(HOME, 'chenchen.body.json')
  try {
    const oldDir = join(HOME, 'worlds', oldId)
    mkdirSync(oldDir, { recursive: true })
    if (existsSync(bodyFile)) writeFileSync(join(oldDir, 'body.json'), readFileSync(bodyFile, 'utf8'), 'utf8')
  } catch { /* 存不下也不阻断切换 */ }
  const targetBody = join(HOME, 'worlds', worldId, 'body.json')
  if (!existsSync(targetBody)) {
    const preset = PRESETS.find((p) => p.id === (list.find((x) => x.id === worldId) || {}).preset)
    writeJson(targetBody, { variant: 'svg', figure: preset ? preset.figure : 'whale', skin: '', picks: {} })
  }
  try { writeFileSync(bodyFile, readFileSync(targetBody, 'utf8'), 'utf8') } catch { /* 身体配置坏了也不阻断切换 */ }

  cur.world = worldId
  writeJson(file, cur)
  for (const x of list) x.active = x.id === worldId
  saveRegistry(list)
  return { ok: true, id: worldId, text: `现在在线的是 ${worldId}。面板/工具已经改了；重启 DSH 和身体后，提示词和样子都会跟着换。` }
}

export function removeWorld(id) {
  const worldId = safeId(id)
  if (worldId === 'default') return { ok: false, text: 'default 不能删。' }
  const list = loadRegistry()
  const item = list.find((x) => x.id === worldId)
  if (!item) return { ok: false, text: `没有 ${worldId} 这个世界。` }
  saveRegistry(list.filter((x) => x.id !== worldId))
  return { ok: true, text: `${worldId} 从名单里拿掉了。${herRef({})}的目录 ${join(HOME, 'worlds', worldId)} 没删，随时能放回来。` }
}

/** 面板一屏看完：世界、预设、关系、信箱、公共区。 */
export function multiverseView(conf = {}) {
  const active = String(conf.world || 'default')
  const list = loadRegistry(conf)
  const items = list.map((x) => ({
    ...x,
    relation: relationFor('default', x.id, x.relation),
    unread: unreadFor(x.id).length,
  }))
  return {
    active,
    worlds: items,
    presets: PRESETS.map((p) => ({ id: p.id, name: p.name, figure: p.figure, relation: p.relation, tagline: p.tagline })),
    stages: RELATION_STAGES,
    public: publicTail(12),
    letters: {
      inbox: unreadFor(active).map((x) => ({ id: x.id, from: x.from, at: x.at, text: x.text })),
      sent: lettersOf(active).filter((x) => x.from === active).slice(-8).reverse().map((x) => ({ id: x.id, to: x.to, at: x.at, text: x.text })),
    },
  }
}

/** 给她的提示词：只说人、关系、信和公共区，不写路径、文件名、机制。 */
export function multiversePrompt(conf = {}) {
  const active = String(conf.world || 'default')
  const all = loadRegistry(conf)
  const self = all.find((x) => x.id === active)
  const list = all.filter((x) => x.id !== active)
  const lines = []
  if (self?.persona) lines.push(`你是 ${self.name}。${self.persona}`)
  // 2026-12-11：把没拆的信提到最前面、单独成句。以前它藏在邻居名单每行尾巴上，
  // 会话建好就不刷新，她不会当成一件要做的事——于是全靠主人看到再去叫她拆。
  const inbox = unreadFor(active)
  if (inbox.length) {
    const senders = [...new Set(inbox.map((l) => l.from).map((id) => {
      const x = all.find((y) => y.id === id)
      return x && x.name ? x.name : id
    }))]
    lines.push(`【你的信箱】有 ${inbox.length} 封没拆的信，${senders.join('、')}写来的。想看就把它们拆开读一读，别让信一直搁着。`)
  }
  // 只当邻居来讲：附近住着几个人、有信往来。绝不提"唯一/复制/世界/切换"——
  // 那等于告诉她自己是个可替换的副本，和"她真的在过日子"直接冲突。
  // 想认识新的人也不让她自己造：走愿望，主人批准了才安排。
  if (list.length) {
    lines.push('这附近还住着几个人，平时靠送信来往。想跟谁说话，按名字写封信就行：')
    for (const x of list.slice(0, 6)) {
      const rel = relationFor(active, x.id, x.relation)
      lines.push(`- ${x.name}，你们算「${rel}」。`)
    }
  }
  lines.push('想说给大伙儿听就写到一楼的留言板。想认识新朋友、想请谁过来坐坐，翻翻「朋友」抽屉里那张纸条，按上头说的办——在愿望里跟我说一声，我答应了才安排。关系处着处着就有远近，别急着下定论。')
  return lines.join('\n')
}

export function installMultiverseSection(ctx, conf, isHer) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  // 「朋友」抽屉的纸条要一直在：老世界（含 default）没这张时也补一份，
  // 只写缺的、不覆盖她后来在上面添的字。
  for (const x of loadRegistry(conf)) {
    const root = join(HOME, 'worlds', x.id)
    const note = join(root, 'room', '朋友', '想认识谁，写在这儿.md')
    try { if (!existsSync(note)) writeFriendsNote(root) } catch { /* 补不上就算了 */ }
  }
  const placed = new WeakSet()
  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    try { if (typeof isHer === 'function' && !isHer(agent)) return } catch { return }
    const prompt = agent.ctx && agent.ctx.systemPrompt
    if (!prompt || typeof prompt.section !== 'function') return
    const text = multiversePrompt(conf)
    if (!text) return
    placed.add(agent)
    try {
      const order = typeof prompt.getSectionOrder === 'function' ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({
        name: 'chenchen-multiverse',
        order: order + 3,
        interpolate: false,
        text: () => multiversePrompt(conf),
      })
    } catch { /* 挂不上就算了，不影响她说话 */ }
  }
  ctx.on('agent', place)
  ctx.on('session', place)
  return () => {}
}

/** 给插件注册用的工具清单；返回 spec 数组，形状与 tools.js 一致。 */
export function multiverseToolSpecs(conf) {
  const me = () => String(conf.world || 'default')
  return [
    {
      name: 'friends',
      description: '看看附近住着谁、跟谁熟不熟、信箱里有没有没拆的信。不花钱。',
      parameters: {},
      async execute() {
        const v = multiverseView(conf)
        const lines = v.worlds.filter((x) => x.id !== me()).map((x) => `${x.name}（关系：${x.relation}${x.unread ? `，${x.unread} 封没拆的信` : ''}）`)
        return { ok: true, text: lines.join('\n') || '附近还没别人。', view: v }
      },
    },
    {
      name: 'send_letter',
      description: '挑一位附近的朋友写封信。写完会进对方信箱，对方醒了就能看到；你们的关系会随来往慢慢变。',
      parameters: {
        to: { type: 'string', description: '对方的名字；先用 friends 看看附近住着谁' },
        text: { type: 'string', description: '信的正文，一两句话就行' },
      },
      async execute(args) {
        const list = loadRegistry(conf).filter((x) => x.id !== me())
        const who = list.find((x) => x.name === String(args.to || '').trim())
          || list.find((x) => x.id === safeId(args.to))
        if (!who) return { ok: false, text: `附近没有叫 ${args.to || '—'} 的人。先用 friends 看看住着谁。` }
        const to = who.id
        const got = sendLetter(me(), to, args.text)
        if (!got.ok) return got
        const before = relationOf(me(), to)
        if (before === '陌生' || before === '好奇') setRelation(me(), to, before === '陌生' ? '好奇' : '亲近')
        return { ok: true, text: `信送过去了。${who.name} 醒了会看到。（你们现在算「${relationOf(me(), to)}」）` }
      },
    },
    {
      name: 'read_letters',
      description: '拆开朋友写给你的信。看完会标成已读，不会重复念同一封。',
      parameters: {
        ids: { type: 'array', description: '可选。只拆这几封；不填就拆开全部未读' },
      },
      async execute(args) {
        const got = readLetters(me(), args.ids)
        if (!got.ok || !got.letters || !got.letters.length) return got
        const list = loadRegistry(conf)
        const nameOf = (id) => (list.find((x) => x.id === id) || {}).name || id
        return { ...got, text: `${got.letters.map((x) => `${nameOf(x.from)} 写：${x.text}`).join('\n\n')}\n\n（拆了 ${got.letters.length} 封。）` }
      },
    },
    {
      name: 'relation',
      description: '看看你和某位朋友现在算什么关系，也可以顺着来往往前挪一格；别替对方跳级。',
      parameters: {
        other: { type: 'string', description: '对方的名字；先用 friends 看看住着谁' },
        action: { type: 'string', description: 'look 看（默认）/ set 改' },
        stage: { type: 'string', description: 'set 用：陌生/好奇/亲近/较劲/暧昧/闹别扭/和好' },
      },
      async execute(args) {
        const list = loadRegistry(conf).filter((x) => x.id !== me())
        const who = list.find((x) => x.name === String(args.other || '').trim())
          || list.find((x) => x.id === safeId(args.other))
        if (!who) return { ok: false, text: `附近没有叫 ${args.other || '—'} 的人。先用 friends 看看住着谁。` }
        const other = who.id
        const action = String(args.action || 'look')
        if (action === 'set') {
          const stage = String(args.stage || '').trim()
          if (!RELATION_STAGES.includes(stage)) return { ok: false, text: `没有「${stage}」这一档。可选：${RELATION_STAGES.join('/')}` }
          setRelation(me(), other, stage)
          return { ok: true, text: `你和 ${who.name} 现在是「${stage}」。` }
        }
        return { ok: true, text: `你和 ${who.name} 现在是「${relationOf(me(), other)}」。` }
      },
    },
    {
      name: 'public_note',
      description: '在一楼公共留言板写一句，附近的人都能看见；read 看看大家最近留了什么。',
      parameters: {
        action: { type: 'string', description: 'read 看（默认）/ write 写' },
        text: { type: 'string', description: 'write 用：要留的那句话' },
      },
      async execute(args) {
        if (String(args.action || 'read') === 'write') return writePublic(me(), args.text)
        const lines = publicTail(12)
        return { ok: true, text: lines.length ? `公共留言板：\n${lines.join('\n')}` : '公共留言板还空着。' }
      },
    },
  ]
}
