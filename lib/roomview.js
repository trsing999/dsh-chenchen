/**
 * 「世界」面板后端：把房间目录里的 .md 读出来、也写回去；重开也走这里。
 *
 * 挂在宿主的 webServer 上，路径 /dsh-chenchen/room-view/。
 * 数据现场扫房间，不建索引（跟整套东西的原则一致）。
 *
 * 2026-12-04 第二版：原来只有读。现在补上写，写的规则只有三条：
 *   1. 只碰 <房间>/**\/*.md，越界一律 404（用 relative() 判，不用 startsWith）；
 *   2. 覆盖前先留一份到 .versions/（每个文件留最近 5 份），删除是移进 .trash/ 不是 unlink；
 *   3. 落盘走 tmp + rename，写到一半崩了不会留下半个文件。
 */

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRESETS, TRAITS, gapHoursFor, readPersona, renderPersona, writePersona } from './persona.js'
import { SCOPES, listArchives, resetWorld, restoreArchive, deleteArchive, surveyWorld } from './renew.js'
import { dshHome, loadConfig } from './tools.js'
import { nameView, renameEverywhere } from './name.js'
import { readPlan, writePlan, planStatus } from './plan.js'
import { panelAlarmView, panelSetAlarm, rescheduleReview, syncWorldSchedule } from './life.js'
import { readToolkit, writeToolkit } from './toolkit.js'
import { readPushConfig, writePushConfig, pushView } from './push.js'
import { associationView } from './association.js'
import { scanRoom } from './roomtree.js'
import { writeMindConfig } from './busy.js'
import { readRoutine, writeRoutine } from './routine.js'
import { sayIntoHome, SAY_PATH, readSayBridge, writeSayBridge } from './imsay.js'
import { imView, connectBridge, disconnectBridge } from './imstatus.js'
import { appendImMessage, readImMessages } from './immessages.js'
import { parseDigest, browseView } from './bililink.js'
import { biliStatus, saveBiliConfig, biliQrStart, biliQrPoll, biliLogout } from './biliauth.js'
import { memoryRoot } from './memory.js'
import {
  multiverseView, createWorld, switchWorld, removeWorld, loadRegistry,
  setRelation, sendLetter, readLetters, writePublic,
} from './multiverse.js'
import { neighborView, saveNeighborConfig } from './neighbor.js'
import { bookView } from './book.js'
import { activeThing, pausedKeys, removeFile, removeThing, setFilePause } from './treecontrol.js'

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/
const TYPES = ['约定', '心情', '账', '梦', '事', '日记', '我', '记忆', '别的']
const SKIP = new Set(['_上一代', 'venv', 'node_modules', '.git', '__pycache__', '.versions', '.trash'])
const VERSIONS = '.versions'
const TRASH = '.trash'
const KEEP_VERSIONS = 5
const MAX_BODY = 512 * 1024
const MAX_NAME = 160
const MAX_PATH_DEPTH = 6

/* ------------------------------------------------------- 相册 / B站 / QQ 位 */
// 2026-12-08：微信通路已删，这里只留 QQ 直连桥（qq_direct.py）。
// 状态由 imstatus.js 读桥 PID 得出；旧日志一个字不读、不回放。
const IM_NOTE = '连着就能收发。下面记的是你发出去的话（不记她的回复）；开/关都不写开机自启，重开会一并清掉。'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ALBUM_PY = join(PLUGIN_ROOT, 'tools', 'album_read.py')
/** 抽屉：这些扩展名按文本读改，其余按二进制对待（不预览，只给元信息）。 */
const TEXT_EXT = new Set(['.md', '.txt', '.json', '.py', '.js', '.mjs', '.cjs', '.csv', '.tsv',
  '.log', '.yaml', '.yml', '.ini', '.cfg', '.conf', '.html', '.css', '.xml', '.sh', '.bat', '.ps1'])
const IMAGE_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/* ------------------------------------------------------------------ front-matter */

function parseMd(text) {
  const m = HEAD.exec(text)
  const meta = {}
  let body = text
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const at = line.indexOf(':')
      if (at < 0) continue
      const key = line.slice(0, at).trim()
      let value = line.slice(at + 1).trim()
      if (!key) continue
      if (key === 'refs') value = value.replace(/^\[|\]$/g, '').trim()
      meta[key] = value
    }
    body = text.slice(m[0].length)
  }
  return { meta, body }
}

/** 把 meta + 正文拼回一篇文章。键序固定 date / type / weight / seen / viewed / refs，其余键按原顺序跟在后面。 */
function compose(meta, body) {
  const order = ['date', 'type', 'weight', 'seen', 'viewed', 'refs']
  const keys = order.filter((k) => meta[k]).concat(Object.keys(meta).filter((k) => order.indexOf(k) < 0 && meta[k]))
  const text = String(body == null ? '' : body).replace(/^\uFEFF/, '')
  if (!keys.length) return text
  const lines = keys.map((key) => {
    if (key === 'refs') {
      const list = Array.isArray(meta.refs) ? meta.refs : String(meta.refs).split(/[,，\s]+/).filter(Boolean)
      return `refs: [${list.join(', ')}]`
    }
    return `${key}: ${String(meta[key]).trim()}`
  })
  return `---\n${lines.join('\n')}\n---\n\n${text.replace(/^\n+/, '')}`
}

function dayOf(ms) {
  const d = new Date(ms)
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/* ------------------------------------------------------------------------ 路径 */

/** 把前端给的名字落到房间内；越界、非 .md、名字过长一律返回 null。 */
function safeTarget(roomRoot, name) {
  const raw = String(name == null ? '' : name).replace(/\\/g, '/').trim()
  if (!raw || raw.length > MAX_NAME) return null
  if (raw.indexOf('\0') >= 0) return null
  if (!/\.md$/i.test(raw)) return null
  if (raw.split('/').some((part) => part === '..' || part === '')) return null
  if (raw.split('/').length > MAX_PATH_DEPTH) return null
  const target = resolve(roomRoot, raw)
  const rel = relative(roomRoot, target)
  // startsWith(roomRoot) 会把 room_evil/ 这种同前缀兄弟目录放过去，必须用 relative 判。
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  if (rel.split(/[\\/]/).some((part) => SKIP.has(part) || part.startsWith('.'))) return null
  return { path: target, name: rel.split('\\').join('/') }
}

function itemOf(roomRoot, path, text) {
  const { meta, body } = parseMd(text)
  // 她写日记就用纯日期命名（2026-12-05.md），没头。按命名认成日记，
  // 不再误报「未标」；这是虚拟标签，不会替她往文件里写 front-matter。
  const dateNamed = /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(basename(path))
  const diaryNamed = Boolean(dateNamed) && !meta.type
  // 「我是谁.md」是她写下的自己，归到「我」——同样只是虚拟标签，不改她的文件。
  const selfNamed = /^我是谁\.md$/i.test(basename(path)) && !meta.type
  let size = Buffer.byteLength(text, 'utf8')
  let mtime = 0
  try {
    const info = statSync(path)
    size = info.size
    mtime = info.mtimeMs
  } catch {
    /* 留空 */
  }
  return {
    name: relative(roomRoot, path).split('\\').join('/'),
    type: meta.type || (diaryNamed ? '日记' : selfNamed ? '我' : '别的'),
    date: meta.date || (dateNamed ? dateNamed[1] : ''),
    mtime,
    size,
    excerpt: body.replace(/^\s*#+\s*/u, '').replace(/\s+/g, ' ').trim().slice(0, 100),
    hasHead: Boolean(meta.type || meta.date || meta.refs || diaryNamed || selfNamed),
    weight: Number(meta.weight) || 0,
    seen: Number(meta.seen) || 0,
    viewed: Number(meta.viewed) || 0,
    meta,
    body,
  }
}

function scan(roomRoot, query) {
  const items = []
  if (!existsSync(roomRoot)) return items
  const q = String(query || '').trim().toLowerCase()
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
      try {
        text = readFileSync(path, 'utf8')
      } catch {
        continue
      }
      const item = itemOf(roomRoot, path, text)
      delete item.meta
      delete item.body
      if (q) item.hit = text.toLowerCase().indexOf(q) >= 0
      items.push(item)
    }
  }
  walk(roomRoot)
  items.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return b.mtime - a.mtime
  })
  return items
}

/* ------------------------------------------------------------------------- 写入 */

/** tmp + rename：写到一半崩了不会留下半个文件；Windows 上 rename 覆盖是原子的。 */
function atomicWrite(path, text) {
  const dir = dirname(path)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmp = `${path}.cc-tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

/** 覆盖前留一份。失败不阻断写入——备份是保险，不是前置条件。suffix 用来挑同一文件的旧版本。 */
function backup(roomRoot, name, text, suffix = '.md') {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const dir = join(roomRoot, VERSIONS, dirname(name))
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const path = join(dir, `${stamp}-${name.split('/').pop()}`)
    writeFileSync(path, text, 'utf8')
    const siblings = readdirSync(dir)
      .filter((f) => f.endsWith(suffix))
      .sort()
    for (const old of siblings.slice(0, Math.max(0, siblings.length - KEEP_VERSIONS))) {
      try {
        unlinkSync(join(dir, old))
      } catch {
        /* 清旧版本失败无所谓 */
      }
    }
    return relative(roomRoot, path).split('\\').join('/')
  } catch {
    return ''
  }
}

function toTrash(roomRoot, name, text) {
  const dir = join(roomRoot, TRASH, dirname(name))
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = join(dir, `${stamp}-${name.split('/').pop()}`)
  if (text != null) {
    // text 也可以是 Buffer（抽屉删二进制时用），writeFileSync 对 Buffer 会忽略编码。
    writeFileSync(path, text, 'utf8')
    return relative(roomRoot, path).split('\\').join('/')
  }
  return ''
}

/**
 * 抽屉：房间里的任意文件（不止 .md），约束与 safeTarget 同源——
 * 不出房间、不过深层、不进基础设施目录（.versions/.trash/venv/node_modules 等）、
 * 不碰点开头的隐藏文件。区别只在：不挑扩展名，目录也可以指。
 */
function drawerResolve(roomRoot, name) {
  const raw = String(name == null ? '' : name).replace(/\\/g, '/').trim()
  if (!raw || raw.length > MAX_NAME) return null
  if (raw.indexOf('\0') >= 0) return null
  if (raw.split('/').some((part) => part === '..' || part === '')) return null
  if (raw.split('/').length > MAX_PATH_DEPTH) return null
  const target = resolve(roomRoot, raw)
  const rel = relative(roomRoot, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  if (rel.split(/[\\/]/).some((part) => SKIP.has(part) || part.startsWith('.'))) return null
  return { path: target, name: rel.split('\\').join('/') }
}

/**
 * 抽屉清单：递归扫全房间（基础设施目录与隐藏文件除外）。
 * 每次都现扫现给——她在房间里新建、删掉的东西，刷新这一页就进来，不用登记。
 */
function listDrawer(roomRoot) {
  const items = []
  const walk = (dir, depth) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue
      const p = join(dir, e.name)
      let size = 0
      let mtime = 0
      try {
        const s = statSync(p)
        size = s.size
        mtime = s.mtimeMs
      } catch {
        /* 读不到就留空 */
      }
      const rel = relative(roomRoot, p).split('\\').join('/')
      if (e.isDirectory()) {
        items.push({ f: rel + '/', dir: true, size, mtime })
        if (depth < MAX_PATH_DEPTH) walk(p, depth + 1)
      } else {
        const ext = extname(e.name).toLowerCase()
        items.push({ f: rel, dir: false, size, mtime, ext, text: TEXT_EXT.has(ext), img: IMAGE_MIME[ext] || '' })
      }
    }
  }
  walk(roomRoot, 0)
  items.sort((a, b) => (a.dir === b.dir ? a.f.localeCompare(b.f) : a.dir ? -1 : 1))
  return { ok: true, count: items.length, items }
}

/**
 * 「这篇被你在面板上点开了一次」：只把头里的 viewed +1，正文一字不改。
 *
 * 2026-12-08：这里原来记的是 seen。可 seen 在摘要排序里代表「她越想起越重要」，
 * 而面板点开的是你——两个不同的人共用一个计数器，等于把她记不记得，换成了你翻没翻。
 * 她从来不翻本子那一阵，seen 就永远是 0，而你自己翻得多的那几篇会一路往前提。
 * 现在分开：seen 只由她自己的 read 工具加（tools.js 的 bumpSeen），这里只记 viewed。
 *
 * 不留版本——这是噪声，不是修改；写失败就当没记（读不能因为记账失败而失败）。
 * 5 秒内同一篇只记一次：面板一次「点开」会读两次（选中时 + 渲染正文时），
 * 不去重的话看一篇等于看好几遍，viewed 就没意义了。窗口不能太长——
 * 隔几分钟再看一次是「又翻了一次」，该算。
 */
const viewedAt = new Map()
function touchViewed(roomRoot, path, text) {
  try {
    const last = viewedAt.get(path) || 0
    if (Date.now() - last < 5000) return null
    const { meta, body } = parseMd(text)
    if (!meta.type && !meta.date) return null // 没头的文件不替她造头
    const viewed = (Number(meta.viewed) || 0) + 1
    atomicWrite(path, compose({ ...meta, viewed: String(viewed) }, body))
    viewedAt.set(path, Date.now())
    return { viewed }
  } catch {
    return null
  }
}

/* ------------------------------------------------- 日记 / 心情牌 / 记忆网络（只读） */

/**
 * 这三样都不写、不建索引：每次请求现扫。
 * 她写字的唯一入口还是 write / note（文件），面板只是从另一个角度把同一个目录看一遍。
 */

/**
 * 心情牌档位，顺序定死——同一份心情过两天再看，横条能直接对比。
 * 2026-12-07 扩到 20 档：她好几次想写「好奇」却没这一格，补上，顺带把常用的喜欢/伤心等一并齐了。
 * 分组只是排列顺序（亮的那几档挨着看），读的时候一律按名字认。
 */
const MOODS = [
  '开心', '兴奋', '喜欢', '好奇', '期待', '得意',
  '平静', '安心', '放松', '专注',
  '烦', '生气', '紧张', '伤心', '委屈', '害怕',
  '累', '孤单', '想念', '不好意思',
]

const MAX_DIARY = 400
const MAX_LINK_FANOUT = 2

/** 日记可能在房间的 日记/ 里，也可能在世界根上的 diary/ 里（两处都认，先到先得）。 */
function diaryRoots(roomRoot) {
  const out = []
  const seen = new Set()
  for (const dir of [join(roomRoot, '日记'), join(dirname(roomRoot), 'diary')]) {
    const key = dir.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (existsSync(dir)) out.push(dir)
  }
  return out
}

function firstLineOf(body) {
  const lines = String(body || '').split(/\r?\n/)
  for (const line of lines) {
    const text = line.replace(/^\s*#+\s*/u, '').trim()
    if (text) return text
  }
  return ''
}

/** 一天一篇：日期优先取头里的 date，其次文件名里的 2026-12-04，最后退回 mtime。 */
function diaryOf(path, text) {
  const { meta, body } = parseMd(text)
  let date = /^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || '')) ? String(meta.date) : ''
  const inName = /(\d{4}-\d{2}-\d{2})/.exec(basename(path))
  if (!date && inName) date = inName[1]
  let size = 0
  let mtime = 0
  try {
    const info = statSync(path)
    size = info.size
    mtime = info.mtimeMs
  } catch {
    /* 读不到就留 0 */
  }
  if (!date && mtime) date = dayOf(mtime)
  const title = firstLineOf(body) || basename(path).replace(/\.md$/i, '')
  const plain = body.replace(/[*_`>#-]/gu, ' ').replace(/\s+/gu, ' ').trim()
  return {
    name: basename(path),
    path,
    date,
    title: title.slice(0, 60),
    excerpt: plain.slice(0, 90),
    chars: Array.from(body).length,
    size,
    mtime,
  }
}

function listDiary(roomRoot) {
  const out = []
  const seen = new Set()
  for (const root of diaryRoots(roomRoot)) {
    let names = []
    try {
      names = readdirSync(root)
    } catch {
      continue
    }
    for (const name of names) {
      if (!/\.md$/i.test(name) || name.startsWith('.')) continue
      if (seen.has(name)) continue
      let text = ''
      try {
        text = readFileSync(join(root, name), 'utf8')
      } catch {
        continue
      }
      seen.add(name)
      const item = diaryOf(join(root, name), text)
      item.where = basename(root)
      out.push(item)
    }
  }
  out.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return b.mtime - a.mtime
  })
  return out.slice(0, MAX_DIARY)
}

/** 单篇日记：只认 roots 里真实存在的那一份，名字不许出目录。 */
function readDiary(roomRoot, name) {
  const raw = String(name || '').replace(/\\/g, '/').trim()
  if (!raw || raw.length > MAX_NAME || raw.indexOf('\0') >= 0) return null
  if (!/\.md$/i.test(raw)) return null
  const fileName = basename(raw) // 只收一层：日记一天一篇，没有子目录
  for (const root of diaryRoots(roomRoot)) {
    const target = join(root, fileName)
    const rel = relative(root, target)
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel !== fileName) continue
    if (!existsSync(target)) continue
    let text = ''
    try {
      text = readFileSync(target, 'utf8')
    } catch {
      return null
    }
    const item = diaryOf(target, text)
    const { body, meta } = parseMd(text)
    return { item, body, meta }
  }
  return null
}

/**
 * 心情牌：真身是 房间/mood.md（一行一档「名字 数字」，其余行算「小事」）。
 * 世界根上的 state/mood.json 也认——那是控制台那份的写法，先 mood.md 后 json。
 */
function readMood(roomRoot) {
  const values = new Map()
  const trivia = []
  let note = ''
  let source = ''
  let updatedAt = 0

  const takeText = (text) => {
    for (const raw of text.replace(/^\uFEFF/u, '').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line) continue
      const pair = /^(.*?)[\s　:：]+([+-]?\d+(?:\.\d+)?)$/u.exec(line)
      if (pair) {
        const name = pair[1].trim()
        const value = Number(pair[2])
        if (!name || !Number.isInteger(value) || value < 0 || value > 10) continue
        if (MOODS.indexOf(name) < 0) continue
        values.set(name, value)
        continue
      }
      if (trivia.length < 3) trivia.push(Array.from(line).slice(0, 24).join(''))
    }
    if (trivia.length) note = trivia.join(' / ')
  }

  const mdFile = join(roomRoot, 'mood.md')
  if (existsSync(mdFile)) {
    try {
      takeText(readFileSync(mdFile, 'utf8'))
      updatedAt = statSync(mdFile).mtimeMs
      source = 'mood.md'
    } catch {
      /* 读不到就当没有 */
    }
  }

  if (!values.size) {
    const jsonFile = join(dirname(roomRoot), 'state', 'mood.json')
    if (existsSync(jsonFile)) {
      try {
        const j = JSON.parse(readFileSync(jsonFile, 'utf8').replace(/^\uFEFF/u, ''))
        const block = (j && j.mood) || {}
        for (const name of MOODS) {
          const value = Number(block[name])
          if (Number.isFinite(value) && value >= 0 && value <= 10) values.set(name, Math.round(value))
        }
        if (typeof j.note === 'string' && j.note.trim()) note = j.note.trim().slice(0, 80)
        updatedAt = statSync(jsonFile).mtimeMs
        source = 'state/mood.json'
      } catch {
        /* 坏 json 当没有 */
      }
    }
  }

  return {
    ok: true,
    moods: MOODS.map((name) => ({ name, value: values.get(name) || 0 })),
    note,
    source,
    updatedAt,
    empty: values.size === 0 && !note,
  }
}

/**
 * 「人设」页：两份文本，改一份就同步另一份。
 *
 *  - 底稿：世界根上的 persona.md，dsh-world 每次起会话真正读给她的那份；
 *  - 面板：~/.dsh/chenchen.persona.json 的 body，这个插件靠 prompt section 注入。
 *
 * 2026-12-05：两份都进她的 system prompt，内容不一致就会自相矛盾（连名字都不一样）。
 * 因此写盘统一走 writeIdentity()：改哪份就以哪份的本次输入为准，另一份写同样文本。
 * 读这里不用 readPersona()——它头一次会往 json 落盘（有副作用），GET 只读，直接读文件。
 */
function readIdentity(roomRoot) {
  const world = resolve(dirname(roomRoot))

  const baseFile = join(world, 'persona.md')
  const base = { exists: false, path: 'persona.md', chars: 0, mtime: 0, sections: [], raw: '' }
  if (existsSync(baseFile)) {
    try {
      const raw = readFileSync(baseFile, 'utf8').replace(/^\uFEFF/u, '')
      base.exists = true
      base.raw = raw.slice(0, MAX_BODY)
      base.chars = Array.from(raw).length
      base.mtime = statSync(baseFile).mtimeMs
      let cur = null
      for (const line of raw.split(/\r?\n/)) {
        const m = /^##\s+(.+?)\s*$/u.exec(line)
        if (m) {
          cur = { title: m[1].trim(), body: '' }
          base.sections.push(cur)
          continue
        }
        if (cur) cur.body += (cur.body ? '\n' : '') + line
      }
      for (const s of base.sections) s.body = s.body.replace(/\s+$/u, '')
    } catch {
      /* 读不到就当没有 */
    }
  }

  const jsonFile = join(dshHome(), 'chenchen.persona.json')
  const panel = { exists: false, path: 'chenchen.persona.json', text: '', chars: 0, preset: '', mtime: 0 }
  let promptPush = true // 老配置没有这个键 → 默认继续推，跟 persona.js 的 normalize 一致
  if (existsSync(jsonFile)) {
    try {
      const j = JSON.parse(readFileSync(jsonFile, 'utf8').replace(/^\uFEFF/u, ''))
      panel.exists = true
      panel.text = typeof j.body === 'string' ? j.body.slice(0, MAX_BODY) : ''
      panel.chars = Array.from(panel.text).length
      panel.preset = typeof j.preset === 'string' ? j.preset : ''
      panel.mtime = statSync(jsonFile).mtimeMs
      promptPush = j.promptPush !== false
    } catch {
      /* 坏 json 当没有 */
    }
  }

  return {
    ok: true,
    world: basename(world) || 'default',
    base,
    panel,
    promptPush,
    empty: !base.exists && !panel.exists,
  }
}

/** 只切「人设是否塞进提示词」这一个开关，不碰名字/刻度/人设正文/主动开口。 */
function setIdentityPromptPush(roomRoot, value) {
  if (typeof value !== 'boolean') return { ok: false, error: '推送开关要 true 或 false' }
  const home = dshHome()
  const panelFile = join(home, 'chenchen.persona.json')
  let old = ''
  try {
    if (existsSync(panelFile)) old = readFileSync(panelFile, 'utf8')
  } catch {
    return { ok: false, error: '人设配置读不出来，先别改' }
  }
  if (!existsSync(panelFile)) return { ok: false, error: '还没有人设配置，先写一份人设' }
  backup(home, 'chenchen.persona.json', old, '-chenchen.persona.json')
  try {
    const j = JSON.parse(old.replace(/^\uFEFF/u, ''))
    j.promptPush = value
    atomicWrite(panelFile, JSON.stringify(j, null, 2) + '\n')
  } catch (error) {
    try { atomicWrite(panelFile, old) } catch { /* 留原样 */ }
    return { ok: false, error: `推送开关没存上：${error instanceof Error ? error.message : String(error)}` }
  }
  return readIdentity(roomRoot)
}

/** 人设文本：回车统一成换行、不许 NUL、长度封顶；空字符串是合法的（就是清空）。 */
function cleanIdentityText(value) {
  if (typeof value !== 'string' || value.indexOf('\0') >= 0) return null
  const text = value.replace(/\r\n?/g, '\n')
  if (Array.from(text).length > MAX_BODY) return null
  return text
}

/**
 * 改人设：which 只决定「以哪一份的输入为准」，落盘一定是两份都写成同一段文本。
 *
 * 两份都先备份、再写；任何一份写失败都尽量把两份还原到改动前，避免只同步了一半。
 * base 走本面板的 tmp + rename；panel 走 writePersona()（它自己 tmp + rename，且保留其它字段）。
 */
function writeIdentity(roomRoot, which, value) {
  const text = cleanIdentityText(value)
  if (text == null) return { ok: false, error: '人设文本不对、太长，或者带了空字符' }
  if (which !== 'base' && which !== 'panel') return { ok: false, error: '没说改哪一份人设' }

  const worldDir = dirname(roomRoot)
  const baseFile = join(worldDir, 'persona.md')
  const home = dshHome()
  const panelFile = join(home, 'chenchen.persona.json')

  let baseOld = ''
  let panelOld = ''
  let baseExists = false
  let panelExists = false
  try {
    baseExists = existsSync(baseFile)
    if (baseExists) baseOld = readFileSync(baseFile, 'utf8')
  } catch {
    return { ok: false, error: '底稿读不出来，先别改' }
  }
  try {
    panelExists = existsSync(panelFile)
    if (panelExists) panelOld = readFileSync(panelFile, 'utf8')
  } catch {
    return { ok: false, error: '面板那份读不出来，先别改' }
  }

  if (baseExists && baseOld !== text) backup(worldDir, 'persona.md', baseOld)
  if (panelExists && panelOld !== text) backup(home, 'chenchen.persona.json', panelOld, '-chenchen.persona.json')

  try {
    atomicWrite(baseFile, text)
    writePersona({ body: text })
  } catch (error) {
    // 两份是一件事，不能只改一半；尽力回滚，回滚失败也如实报出来。
    const rolled = []
    try {
      if (baseExists) atomicWrite(baseFile, baseOld)
      else if (existsSync(baseFile)) unlinkSync(baseFile)
      rolled.push('底稿')
    } catch { /* 保留原样 */ }
    try {
      if (panelExists) atomicWrite(panelFile, panelOld)
      else if (existsSync(panelFile)) unlinkSync(panelFile)
      rolled.push('面板')
    } catch { /* 保留原样 */ }
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, error: `写入失败（已还原：${rolled.join('、') || '无'}）：${detail}` }
  }

  return readIdentity(roomRoot)
}

/**
 * 看别的世界时改人设：只写那个世界根上的 persona.md，一份，绝不碰全局的
 * chenchen.persona.json（那是当前在线那个她的）。旧版照样留 .versions。
 */
function writeIdentityLocal(roomRoot, which, value) {
  const text = cleanIdentityText(value)
  if (text == null) return { ok: false, error: '人设文本不对、太长，或者带了空字符' }
  if (which !== 'base') return { ok: false, error: '这里只能改她自己的底稿' }
  const worldDir = dirname(roomRoot)
  const baseFile = join(worldDir, 'persona.md')
  let baseOld = ''
  let baseExists = false
  try {
    baseExists = existsSync(baseFile)
    if (baseExists) baseOld = readFileSync(baseFile, 'utf8')
  } catch {
    return { ok: false, error: '底稿读不出来，先别改' }
  }
  if (baseExists && baseOld !== text) backup(worldDir, 'persona.md', baseOld)
  try {
    atomicWrite(baseFile, text)
  } catch (error) {
    try {
      if (baseExists) atomicWrite(baseFile, baseOld)
      else if (existsSync(baseFile)) unlinkSync(baseFile)
    } catch { /* 回滚尽力 */ }
    return { ok: false, error: `写入失败：${error instanceof Error ? error.message : String(error)}` }
  }
  const view = readIdentity(roomRoot)
  return { ...view, localOnly: true }
}

/**
 * 没标类型的篇目按文件名猜一次，跟面板「本子」页用的是同一张表。
 * 不加这一步的话，她裸写的篇目全落在「别的」，图上就是一片同色的灰——
 * 而面板里其实已经写着「推断：账」，两处说法得一致。
 */
const GUESS_TYPE = [
  ['我', /我是谁|关于我|身份/u],
  ['账', /钱包|账本|账|储蓄|花销|钱/iu],
  ['梦', /梦/u],
  ['心情', /心情|心里|情绪/u],
  ['约定', /约定|承诺|答应|说好/u],
]

function guessType(name) {
  for (const [type, re] of GUESS_TYPE) {
    if (re.test(name)) return type
  }
  return '别的'
}

/* ------------------------------------------------------- 她的修改申请 */

/**
 * 她申请改东西的存档处：世界根上的 panel-requests/，一个申请一个 json。
 *
 * 为什么不放她房间：她的 write / note 工具被 safeRoomTarget 锁在房间根里，
 * 出不了房间。申请放这里，她自己就改不了状态、也删不掉——批准 / 拒绝只能
 * 从主人的面板来。她那边只有申请入口（tools.js 的 request_edit）。
 */
const REQUEST_TARGETS = Object.freeze({
  wish: { label: '愿望' },
})

function requestsDir(worldDir) {
  return join(worldDir, 'panel-requests')
}

function readRequests(worldDir) {
  const dir = requestsDir(worldDir)
  let files = []
  try {
    files = readdirSync(dir).filter((f) => /^req-[A-Za-z0-9.-]+\.json$/.test(f))
  } catch {
    return []
  }
  const items = []
  for (const f of files) {
    try {
      const j = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      if (j && typeof j === 'object' && j.id) items.push(j)
    } catch {
      /* 坏文件跳过，不炸整个列表 */
    }
  }
  items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
  return items
}

/** 申请 id 只允许这一种形状（tools.js request_edit 生成的），防止拿路径乱撞。 */
const REQUEST_ID_RE = /^req-\d{4}-\d{2}-\d{2}T[\d.]+Z-Z-[a-z0-9]{6}$/

/**
 * 批准 / 拒绝一份申请。现在只收「愿望」这一类：批准只是答应了她，
 * **不落任何盘**——东西由主人自己去兑现，面板不代劳。拒绝就当没说过。
 * 状态回写是原子写。
 */
function decideRequest(roomRoot, id, decision) {
  const worldDir = dirname(roomRoot)
  if (!REQUEST_ID_RE.test(String(id || ''))) return { status: 400, body: { ok: false, error: '申请 id 不对' } }
  if (decision !== 'approve' && decision !== 'reject') {
    return { status: 400, body: { ok: false, error: 'decision 只能是 approve / reject' } }
  }
  const file = join(requestsDir(worldDir), `${id}.json`)
  let req
  try {
    req = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { status: 404, body: { ok: false, error: '没有这份申请' } }
  }
  if (req.status !== '待审') {
    return { status: 409, body: { ok: false, error: `这份申请已经处理过了（${req.status}）` } }
  }
  const target = REQUEST_TARGETS[req.target]
  if (!target) {
    req.status = '拒绝'
    req.error = '这类申请已经不再收了（现在只收愿望）'
  } else if (decision === 'reject') {
    req.status = '拒绝'
  } else {
    req.status = '批准'
  }
  req.decidedAt = new Date().toISOString()
  if (req.status === '批准') req.appliedAt = req.decidedAt
  try {
    mkdirSync(requestsDir(worldDir), { recursive: true })
    atomicWrite(file, JSON.stringify(req, null, 2) + '\n')
  } catch (error) {
    return { status: 500, body: { ok: false, error: `状态没写回去：${error instanceof Error ? error.message : String(error)}` } }
  }
  return {
    status: 200,
    body: { ok: true, id, status: req.status, error: req.error || '', target: req.target, name: req.name || '' },
  }
}

/**
 * 记忆网络（菌群）。
 *
 * 连线只认三件事，全都能验：
 *   1. 时间近：同一天 / 隔一天 / 一周以内；
 *   2. 同类型：type 相同；
 *   3. refs 引用：A 的 refs 指向 B —— 最强，线最粗。
 * 不按「内容像不像」连：那要 embedding，且没法验证。
 *
 * 每个节点带一个 life（0~1）：越老、越没人翻，越小越淡。前端拿它画枯萎。
 */
/** 记忆库的节点：只取最近一批，避免重开前的老会话把画布塞满。 */
function readMemoryNodes(nodes, now) {
  const root = memoryRoot()
  const factsPath = join(root, 'facts', 'facts.jsonl')
  let facts = []
  try {
    facts = readFileSync(factsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  } catch {
    /* 没有记忆库就算了 */
  }
  const all = facts.filter((fact) => fact && (fact.text || fact.content))
  const recent = all.slice(-60)
  for (const fact of recent) {
    const t = Date.parse(fact.t || fact.createdAt || '')
    const date = dayOf(Number.isFinite(t) ? t : now)
    const content = String(fact.content || fact.text || '').slice(0, 180)
    nodes.push({
      id: `memory:fact:${fact.id || hashOf(`${date}|${content}`)}`,
      label: content.length > 14 ? `${content.slice(0, 14)}…` : content,
      dir: '记忆',
      type: '记忆',
      inferred: false,
      date,
      weight: Math.min(Math.max(Number(fact.importance) || 3, 0), 5),
      seen: 0,
      chars: Array.from(content).length,
      refs: [],
      mtime: Number.isFinite(t) ? t : now,
      excerpt: content,
      topic: fact.topic || '记得',
      sessionId: String(fact.provenance?.sessionId || ''),
      memory: true,
      source: 'facts',
    })
  }

  const epDir = join(root, 'episodes')
  let files = []
  let epTotal = 0
  try {
    const allFiles = readdirSync(epDir).filter((name) => name.endsWith('.md')).sort()
    epTotal = allFiles.length
    files = allFiles.slice(-30)
  } catch {
    /* 没有目录也是正常的 */
  }
  for (const name of files) {
    const path = join(epDir, name)
    let text = ''
    let mtime = now
    try {
      text = readFileSync(path, 'utf8')
      mtime = statSync(path).mtimeMs
    } catch {
      continue
    }
    const { meta, body } = parseMd(text)
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || '')) ? String(meta.date) : dayOf(mtime)
    const raw = body.replace(/主人说的原话[：:]/u, '').replace(/^\s*-\s*/gmu, '').trim()
    const excerpt = raw.slice(0, 180)
    nodes.push({
      id: `memory:episode:${name}`,
      label: `聊过 · ${date}`,
      dir: '记忆',
      type: '记忆',
      inferred: false,
      date,
      weight: 3,
      seen: 0,
      chars: Array.from(raw).length,
      refs: [],
      mtime,
      excerpt,
      topic: '经历',
      sessionId: String(meta.sessionId || ''),
      memory: true,
      source: 'episodes',
    })
  }
  return { factTotal: all.length, factShown: recent.length, epTotal, epShown: files.length }
}

function hashOf(text) {
  let h = 2166136261
  const s = String(text || '')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

export function buildGraph(roomRoot, now) {
  const nodes = []
  if (!existsSync(roomRoot)) return { nodes, links: [], types: [] }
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
        // 日记一天一篇、按天排，它自己有一页；混进网络会变成一条按日期的直线，不是菌丝。
        if (entry.name === '日记') continue
        walk(path)
        continue
      }
      if (!entry.name.endsWith('.md')) continue
      // 心情牌也住这儿（mood.md），但它有自己的那页，不算一篇本子。
      if (entry.name === 'mood.md') continue
      let text = ''
      try {
        text = readFileSync(path, 'utf8')
      } catch {
        continue
      }
      const { meta, body } = parseMd(text)
      let mtime = 0
      try {
        mtime = statSync(path).mtimeMs
      } catch {
        /* 留 0 */
      }
      const name = relative(roomRoot, path).split('\\').join('/')
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || '')) ? String(meta.date) : dayOf(mtime || now)
      nodes.push({
        id: name,
        label: basename(name).replace(/\.md$/i, ''),
        dir: dirname(name) === '.' ? '' : dirname(name).split('\\').join('/'),
        type: TYPES.indexOf(meta.type) >= 0 ? meta.type : guessType(name),
        inferred: TYPES.indexOf(meta.type) < 0,
        date,
        weight: Math.min(Math.max(Number(meta.weight) || 0, 0), 5),
        seen: Math.max(0, Number(meta.seen) || 0),
        chars: Array.from(body).length,
        refs: String(meta.refs || '').replace(/^\[|\]$/g, '').split(/[,，\s]+/).filter(Boolean),
        mtime,
      })
    }
  }
  walk(roomRoot)
  const memoryStat = readMemoryNodes(nodes, now)

  // life：新鲜度占一半多，被翻到的次数占三成，重要度占一成半。
  // 老且没人翻的点会掉到 0.2 上下——面板上就是「快看不见了」，这是要的效果。
  for (const node of nodes) {
    const age = Math.max(0, Math.round((Date.parse(`${dayOf(now)}T00:00:00`) - Date.parse(`${node.date}T00:00:00`)) / 86400000))
    const fresh = Number.isFinite(age) ? 1 / (1 + age / 30) : 0.5
    node.ageDays = Number.isFinite(age) ? age : 0
    node.fresh = Number(fresh.toFixed(3))
    node.life = Number(
      Math.max(0.08, 0.55 * fresh + 0.3 * (Math.min(node.seen, 4) / 4) + 0.15 * (node.weight / 5)).toFixed(3),
    )
  }

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const byLabel = new Map()
  for (const node of nodes) {
    byLabel.set(node.label, node)
    byLabel.set(node.id, node)
  }

  const links = new Map()
  const add = (a, b, kind, weight) => {
    if (!a || !b || a.id === b.id) return
    const key = a.id < b.id ? `${a.id}\u0000${b.id}` : `${b.id}\u0000${a.id}`
    const old = links.get(key)
    if (old) {
      if (weight > old.weight) Object.assign(old, { kind, weight })
      return
    }
    links.set(key, { s: a.id, t: b.id, kind, weight })
  }

  // 1. refs：她/工具写下的引用，最硬的一条
  for (const node of nodes) {
    for (const ref of node.refs) {
      const key = ref.replace(/^file:/u, '').trim()
      const hit = byLabel.get(key) || byLabel.get(key.replace(/\.md$/iu, '')) || byId.get(key)
      if (hit) add(node, hit, 'ref', 1)
    }
  }

  // 2. 同类型：小团全连，大团只连时间上最近的两个人，免得线糊成一团
  const byType = new Map()
  for (const node of nodes) {
    if (!byType.has(node.type)) byType.set(node.type, [])
    byType.get(node.type).push(node)
  }
  for (const group of byType.values()) {
    if (group.length < 2) continue
    const sorted = group.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.mtime - b.mtime))
    // 「别的」不是一个类型，是「还没分类」。全连会织成一张网，只连最近的两个人。
    const weak = sorted[0].type === '别的' || sorted[0].type === '记忆'
    if (!weak && sorted.length <= 4) {
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) add(sorted[i], sorted[j], 'type', 0.55)
      }
      continue
    }
    for (let i = 0; i < sorted.length; i += 1) {
      const near = sorted
        .filter((_, j) => j !== i)
        .sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(sorted[i].date)) - Math.abs(Date.parse(b.date) - Date.parse(sorted[i].date)))
      for (const other of near.slice(0, MAX_LINK_FANOUT)) add(sorted[i], other, 'type', weak ? 0.26 : 0.55)
    }
  }

  // 3. 时间近：一周以内才连，隔夜的最粗。
  // 每个点只牵最近的那一个——同一天写了一屋子东西时，多连一根就多一根从中心穿过去的线。
  const byDate = nodes.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  for (const node of nodes) {
    const near = byDate
      .filter((other) => other.id !== node.id && other.type !== node.type)
      .map((other) => ({ other, days: Math.abs(Date.parse(other.date) - Date.parse(node.date)) / 86400000 }))
      .filter((pair) => Number.isFinite(pair.days) && pair.days <= 7)
      .sort((a, b) => a.days - b.days)
    for (const pair of near.slice(0, 1)) {
      add(node, pair.other, 'time', pair.days <= 1 ? 0.4 : 0.22)
    }
  }

  // 4. 记忆：一条事实归它所出自的那次对话——这是唯一有出处的硬连线。
  const episodes = new Map()
  for (const node of nodes) {
    if (node.memory && node.source === 'episodes' && node.sessionId) episodes.set(node.sessionId, node)
  }
  for (const node of nodes) {
    if (!node.memory || node.source !== 'facts') continue
    const ep = episodes.get(node.sessionId)
    if (ep) add(node, ep, 'source', 0.85)
  }

  // 丝不能多到糊住字：最多每个点 1.8 根，多的从最细的开始丢。
  const ranked = Array.from(links.values()).sort((a, b) => b.weight - a.weight)
  const cap = Math.max(3, Math.round(nodes.length * 1.8))
  const hidden = Math.max(0, memoryStat.factTotal - memoryStat.factShown)
    + Math.max(0, memoryStat.epTotal - memoryStat.epShown)
  return {
    nodes,
    links: ranked.slice(0, cap),
    types: TYPES,
    hidden,
  }
}

/* ------------------------------------------------------------------------ 请求 */

/** 相册库路径：跟随当前世界的 photos/，测试可用 CC_ALBUM_DB 指到沙盘。 */
function albumDb(roomRoot) {
  return process.env.CC_ALBUM_DB || join(dirname(roomRoot), 'photos', 'album.sqlite')
}

function runAlbumPy(args) {
  const py = process.env.CHENCHEN_PYTHON || 'python'
  const raw = execFileSync(py, [ALBUM_PY, ...args], {
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  return JSON.parse(String(raw).trim() || '[]')
}

/** 相册页：库里有描述的照片在前，房间/世界里的散图在后。都不写、只认。 */
function listAlbum(roomRoot) {
  const db = albumDb(roomRoot)
  let photos = []
  try {
    photos = runAlbumPy(['list', db])
    if (!Array.isArray(photos)) photos = []
  } catch {
    photos = []
  }
  for (const photo of photos) {
    photo.src = `/dsh-chenchen/room-view/api/photo?id=${encodeURIComponent(photo.id)}`
  }
  const loose = scanLooseImages(roomRoot)
  return {
    ok: true,
    source: existsSync(db) ? '相册库' : '',
    count: photos.length + loose.length,
    photos,
    loose,
  }
}

/** 把一张图片文件落到房间内或世界根上；越界、隐藏目录、非图片一律 404。 */
function safeImage(roomRoot, name) {
  const raw = String(name == null ? '' : name).replace(/\\/g, '/').trim()
  if (!raw || raw.length > 240 || raw.indexOf('\0') >= 0) return null
  if (!IMAGE_MIME[extname(raw).toLowerCase()]) return null
  const parts = raw.split('/')
  if (parts.some((part) => part === '..' || part === '' || part.startsWith('.'))) return null
  if (parts.length > MAX_PATH_DEPTH) return null
  const world = resolve(dirname(roomRoot))
  for (const base of [resolve(roomRoot), world]) {
    const target = resolve(base, raw)
    const rel = relative(base, target)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue
    if (rel.split(/[\\/]/).some((part) => SKIP.has(part) || part.startsWith('.'))) continue
    try {
      if (!statSync(target).isFile()) continue
    } catch {
      continue
    }
    return { path: target, mime: IMAGE_MIME[extname(raw).toLowerCase()] }
  }
  return null
}

/** 房间里的散图 + 世界根上的 assets；照片本身不搬、不改名。 */
function scanLooseImages(roomRoot) {
  const world = resolve(dirname(roomRoot))
  const dirs = [roomRoot, join(roomRoot, '看到的'), join(roomRoot, '镜子'), join(roomRoot, '窗边'),
    join(roomRoot, '窗台'), join(roomRoot, 'B站'), join(roomRoot, 'B站', '封面'), join(world, 'assets')]
  const seen = new Set()
  const out = []
  for (const dir of dirs) {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const ext = extname(entry.name).toLowerCase()
      if (!IMAGE_MIME[ext]) continue
      const path = join(dir, entry.name)
      let rel = relative(roomRoot, path).split('\\').join('/')
      // 世界根上的 assets/ 不在房间里，直接用相对世界的路径，别再套一层 assets/。
      if (rel.startsWith('..')) rel = relative(world, path).split('\\').join('/')
      if (rel.split('/').some((part) => SKIP.has(part) || part.startsWith('.'))) continue
      if (seen.has(path)) continue
      seen.add(path)
      let mtime = 0
      let size = 0
      try {
        const info = statSync(path)
        mtime = info.mtimeMs
        size = info.size
      } catch {
        continue
      }
      out.push({
        name: entry.name,
        f: rel,
        mtime,
        size,
        src: `/dsh-chenchen/room-view/api/photo?f=${encodeURIComponent(rel)}`,
      })
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 60)
}

/** B站那一页：她记的笔记 + 抽帧封面。只有文件，没有接口、不登录、不抓新内容。 */
function listBili(roomRoot) {
  const dir = join(roomRoot, 'B站')
  let note = null
  const file = join(dir, '刷到的.md')
  if (existsSync(file)) {
    try {
      const text = readFileSync(file, 'utf8')
      const { meta, body } = parseMd(text)
      let mtime = 0
      try {
        mtime = statSync(file).mtimeMs
      } catch {
        /* 留空 */
      }
      note = {
        name: '刷到的.md',
        date: meta.date || '',
        title: body.match(/^#\s*(.+)$/m)?.[1] || '刷到的',
        body,
        chars: Array.from(body).length,
        mtime,
      }
    } catch {
      note = null
    }
  }
  const covers = []
  const coverDir = join(dir, '封面')
  for (const [folder, pick] of [[coverDir, true], [dir, false]]) {
    let entries = []
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !IMAGE_MIME[extname(entry.name).toLowerCase()]) continue
      if (!pick && !/^一览\.(jpe?g|png|webp)$/iu.test(entry.name)) continue
      const rel = pick ? `B站/封面/${entry.name}` : `B站/${entry.name}`
      let mtime = 0
      let size = 0
      try {
        const info = statSync(join(folder, entry.name))
        mtime = info.mtimeMs
        size = info.size
      } catch {
        continue
      }
      covers.push({
        name: entry.name,
        f: rel,
        mtime,
        size,
        src: `/dsh-chenchen/room-view/api/photo?f=${encodeURIComponent(rel)}`,
      })
    }
  }
  covers.sort((a, b) => b.mtime - a.mtime)
  // 她看完记下的 takeaway（bili_note 写进 B站/看过的.md）。面板上单独一块显示。
  let seen = []
  const seenFile = join(dir, '看过的.md')
  if (existsSync(seenFile)) {
    try {
      seen = parseDigest(readFileSync(seenFile, 'utf8'))
    } catch {
      seen = []
    }
  }
  return { ok: true, note, covers, seen, count: covers.length, empty: !note && !covers.length && !seen.length }
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  if (res.headersSent) return
  res.statusCode = code
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'no-store')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

/**
 * 独立面板页：给别的世界（比如妹妹）一个自己的网址，只显示她那份房间，
 * 不混当前在线那个她的全局设定。做法是把前端 client.js 原样内联，
 * 加载前注入 window.__ccSolo，加载器垫片直接把 entry 挂载出来。
 * 前端自带样式与 API 探活（同源 /dsh-chenchen/room-view），无需外部资源。
 */
function soloPage(world, name) {
  const clientSrc = readFileSync(join(PLUGIN_ROOT, 'client.js'), 'utf8')
  // client.js 里没有 </script（已核过），仍做一次防御性打断，免得将来加字符串出事。
  const safeJs = clientSrc.replace(/<\/script/giu, '<\\/script')
  const cfg = { world, name: name || world, tabs: ['notes', 'diary', 'mood', 'album', 'drawer', 'identity', 'world'] }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + escHtml(cfg.name) + '的世界</title>'
    + '<style>html,body{margin:0;height:100%;background:#0d1016;color:#e8eefa;'
    + 'font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}'
    + '.cc-boot{position:fixed;inset:0;display:grid;place-items:center;color:#8fa3c8;font-size:14px}'
    + '</style></head><body>'
    + '<div class="cc-boot" id="cc-boot">正在摊开' + escHtml(cfg.name) + '的本子…</div>'
    // JSON.stringify 不转义 <；script 里的名字要再压一遍，免得名字里带尖括号时闭标签。
    + '<script>window.__ccSolo=' + JSON.stringify(cfg).replace(/</gu, '\\u003c') + ';</script>'
    + '<script>'
    + 'window.__ModuleLoader__={load(mod){'
    + 'const stub=new Proxy(function(){},{get(){return stub},apply(){return stub}});'
    + 'const entry=mod.factory(stub);'
    + 'const boot=document.getElementById("cc-boot");if(boot&&boot.remove)boot.remove();'
    + 'if(entry&&typeof entry.apply==="function")entry.apply({});'
    + '}};</script>'
    + '<script>' + safeJs + '</script>'
    + '</body></html>'
}

/** 极小的 HTML 转义，只用于标题。 */
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 照片是二进制，别走 JSON.stringify；允许浏览器缓存一小时，面板里翻页不重下。 */
function sendBinary(res, code, buffer, type) {
  if (res.headersSent) return
  res.statusCode = code
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'public, max-age=3600')
  res.end(buffer)
}

/** 兼容 Node 的 IncomingMessage 和 Web 的 Request 两种入参。 */
async function readJson(req, limit = MAX_BODY + 64 * 1024) {
  if (req && typeof req.json === 'function' && !req.on) return await req.json()
  return await new Promise((ok, no) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        no(new Error('太大了'))
        try {
          req.destroy()
        } catch {
          /* 断就断 */
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) return ok({})
      try {
        ok(JSON.parse(text))
      } catch {
        no(new Error('不是 JSON'))
      }
    })
    req.on('error', no)
  })
}

function cleanMeta(input) {
  const meta = {}
  if (!input || typeof input !== 'object') return meta
  const type = String(input.type || '').trim()
  if (type && TYPES.indexOf(type) >= 0) meta.type = type
  const date = String(input.date || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) meta.date = date
  // weight（1-5，重要度）与 seen（她自己翻了几次）：拿来做「本子摘要」的排序。
  // 面板里能改 weight；seen 是她的账（read 工具加），viewed 是你看过几次（面板打开时加）。
  if (input.weight != null && input.weight !== '') {
    const w = Math.round(Number(input.weight))
    if (Number.isFinite(w) && w >= 1 && w <= 5) meta.weight = String(w)
  }
  if (input.seen != null && input.seen !== '') {
    const s = Math.round(Number(input.seen))
    if (Number.isFinite(s) && s >= 0) meta.seen = String(Math.min(s, 999))
  }
  const refs = input.refs
  if (refs != null) {
    const list = (Array.isArray(refs) ? refs : String(refs).split(/[,，\s]+/))
      .map((x) => String(x).trim())
      .filter(Boolean)
      .slice(0, 24)
      .map((x) => x.slice(0, 120))
    if (list.length) meta.refs = list
  }
  return meta
}

/** 跨站写：同源请求由主进程注入 cookie；跨站即使带 cookie，自定义头也会触发预检。 */
function crossSite(req, ownPort = 0) {
  const origin = req?.headers?.origin
  if (!origin) return false
  if (origin === 'dsh-app://app') return false
  const m = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d+))?$/u.exec(origin)
  if (!m) return true
  // 2026-12-08：只认 127.0.0.1 不够——同一个机器上任何一个本地应用都能顶着
  // 127.0.0.1:别的端口 发 POST。端口对不上就不算我们自己面板。
  const port = Number(m[2] || 80)
  if (ownPort > 0 && port !== Number(ownPort)) return true
  return false
}

/**
 * 面板自己发的写请求带的身份头。相对路径 /dsh-chenchen/room-view 经宿主代理时
 * Origin 会丢，单靠端口/协议认不出来，就会被当成外部脚本索要令牌——而面板前端
 * 本来就没有令牌，改名这类接口就一直报「令牌不对」。
 * 用自定义头当身份牌：跨站页面带它会触发 CORS 预检，无法伪造；本机脚本仍走令牌。
 */
const PANEL_HEADER = 'x-dsh-panel'

/** 这个请求是不是面板自己发的（面板身份头、同端口、同源、或宿主注入的 dsh-app）。 */
function panelRequest(req, ownPort = 0) {
  if (String(req?.headers?.[PANEL_HEADER] || '') === '1') return true
  const origin = req?.headers?.origin
  if (origin === 'dsh-app://app') return true
  if (!origin) return false
  const m = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d+))?$/u.exec(origin)
  if (!m) return false
  if (!(ownPort > 0)) return true // 端口没认出来时退回老口径，别把面板挡在外面
  return Number(m[2] || 80) === Number(ownPort)
}

/**
 * 会真删东西的写接口：跨站挡掉；不是面板自己发的，还得带 x-dsh-world-token。
 * 返回 null 表示放行，否则返回该回给调用方的错误体。
 */
function guardDangerous(req, ownPort = 0) {
  if (crossSite(req, ownPort)) return { error: '来源不对' }
  if (panelRequest(req, ownPort)) return null
  const expected = readSayBridge().token
  if (!expected) return null
  const got = req?.headers?.['x-dsh-world-token'] || ''
  if (String(got) !== expected) return { error: '令牌不对' }
  return null
}

/* -------------------------------------------------------------------------- 页面 */

const apiIndex = (roomRoot) => ({
  ok: true,
  room: roomRoot,
  api: [
    'GET  /api/list?q=       列出全部篇目（q 有值时按正文全文匹配，命中项带 hit:true）',
    'GET  /api/read?f=       读一篇（返回 meta / body；会把 viewed +1，seen 归她）',
    'POST /api/save          存正文 { f, body, head? }',
    'POST /api/head          只补/改头 { f, head }（不动正文）',
    'POST /api/create        新建 { name, head }',
    'POST /api/delete        移进 .trash/ { f }',
    'GET  /api/diary         日记清单（date + 首行摘要）；带 f= 是单篇全文（只读）',
    'GET  /api/mood          心情牌当前值（11 档 + 一句小事；没记过就是空的）',
    'GET  /api/graph         记忆网络 { nodes, links }（时间近 / 同类型 / refs 三条连法）',
    'GET  /api/album         相册：库里有描述的照片 + 房间里的散图（只读）',
    'GET  /api/photo?id=     相册原图；?f= 房间/世界里的图片文件（只读）',
    'GET  /api/chat?kind=    QQ 的连接状态 + 已发出去的消息（读桥 PID）',
    'POST /api/chat          开/关桥 { kind: qq, action: connect|disconnect }（一次性，不自启）',
    'GET  /api/bili          B站：她记的笔记 + 抽帧封面 + 登录状态（脱敏）',
    'POST /api/bili          B站 {action: config|qr_start|qr_poll|logout, ...}',
    'GET  /api/identity      人设：persona.md 底稿 + json 里的面板人设（只读）',
    'POST /api/identity      改人设 { which: base|panel, text }（两份同步）；{ promptPush: true|false } 只切人设推送开关',
    'GET  /api/drawer        抽屉：房间全量清单；?f= 读单篇（文本给正文，图片给标记）',
    'GET  /api/drawer/raw    抽屉图片原图 ?f=（页内预览用）',
    'POST /api/drawer        改抽屉里的文本文件 { f, text }（覆盖前留 .versions 旧版）',
    'POST /api/drawer/delete 删抽屉里的文件 { f }（进 .trash，可捞）',
    'GET  /api/requests      她的愿望申请：待审在前面，历史跟在后头',
    'POST /api/requests/decide 处理一份申请 { id, decision: approve|reject }（批准只改状态，不落盘）',
    'GET  /api/push          系统推送：回顾时间 + 自定义推送 + 念头 + 做事推送开关 + 全部通道总览',
    'POST /api/push          存系统推送 { reviewTime, items, thoughts, caps:{night,tired,recap,memory}, thoughtCap, mind:... }',
    'GET  /api/routine       作息：睡觉/起床时间（23:10-08:00 静默，醒来才推）',
    'POST /api/routine       作息 { sleepAt:"23:10", wakeAt:"08:00" }（同步人设静默时段与起床时间）',
    'GET  /api/plan          规划：哥哥写的内容 + 每天提醒时间与那句念头',
    'POST /api/plan          规划 { text, remind, time, enabled, recapHours, recapCap }（同步到屋里「今天想做的.md」）',
    'GET  /api/alarm          她自己用 plan_next 定的那一条安排',
    'POST /api/alarm          改删她的安排 { action:"set", note, at } 或 { action:"clear" }',
    'GET  /api/toolkit       工具柜：她会哪些本事 + 回收站（删除/停用会真从她工具表摘掉）',
    'POST /api/toolkit       工具柜 { items:[{id,label,desc,enabled,deleted,origin}] }（改/删/恢复/新增）',
    'GET  /api/name          名字：当前名字 + 各投影状态（空=无名）',
    'POST /api/name          改名 { name }（空=无名；一键同步人设两份与我是谁.md）',
    'GET  /api/persona       读性格（presets / traits / gapHours / preview）',
    'POST /api/persona       存性格 { persona }（写 ~/.dsh/chenchen.persona.json）',
    'GET  /api/tree          长势：字数/目录树/还在长 + 被按住的清单 + 手上的事（只读）',
    'POST /api/tree/action   长势的暂停/删除 { action: pause|delete, kind: file|thing, rel|id, paused? }',
    'GET  /api/book          书架：写到哪 + 真素材当由头（只读，正文归她写）',
    'GET  /api/neighbor      街坊来信：开关/间隔 + 今天几封 + 最近来信（只读）',
    'POST /api/neighbor      街坊来信 { enabled, maxPerDay, gapHours, cooldownHours }',
    'GET  /api/world         清点九样东西 + 往日存档',
    'POST /api/world/reset   重开 { scope: [...], mode: archive|purge, word: "重开" }',
    'POST /api/world/restore 把一份存档放回去 { name, word: "放回" }',
    'POST /api/world/delete  彻底删一份存档 { name, word: "删掉" }',
    'POST /api/say           递话到她的家会话 { text }（IM 桥用，头 x-dsh-world-token）',
  ],
})

/* ------------------------------------------------------------------------- 挂载 */

/**
 * 把路由挂到宿主 webServer 上。
 * @param {object} webServer 宿主给的 webServer（有 register / registerRoute / use 之一）
 * @param {string} room 房间目录
 * @param {object} [ctx] 宿主上下文；给了才能挂 say 递话端点（IM 桥用）
 * @param {object} [conf] 插件配置；say 端点用来找她的家会话
 */
export function mountRoomView(webServer, room, ctx, conf) {
  const root = '/dsh-chenchen/room-view'
  let loggedFirst = false
  const logFirst = (what) => {
    if (loggedFirst) return
    loggedFirst = true
    console.log(`[${new Date().toISOString()}] 本子面板收到第一个请求：${what}`)
  }

  const handle = async (req, res, next) => {
    const url = (() => {
      try {
        return new URL(req?.url ?? '/', 'http://local')
      } catch {
        return new URL('/', 'http://local')
      }
    })()
    const pathname = url.pathname
    if (!pathname.startsWith(root)) return typeof next === 'function' ? next() : undefined
    const method = String(req?.method || 'GET').toUpperCase()

    // 2026-12-11：独立面板页 /dsh-chenchen/room-view/p/<world>——给别的世界一个自己的网址。
    // 必须在 /w/ 解析之前处理，否则会被当成 API 前缀。只允许 registry 里登记过的世界。
    const pPrefix = root + '/p/'
    if (method === 'GET' && pathname.startsWith(pPrefix)) {
      const raw = pathname.slice(pPrefix.length).replace(/\/$/u, '')
      if (/^[A-Za-z0-9_-]+$/u.test(raw)) {
        const wid = raw.toLowerCase()
        const entry = loadRegistry().find((x) => String(x.id).toLowerCase() === wid)
        const otherRoom = resolve(dirname(dirname(resolve(room))), wid, 'room')
        if (entry && existsSync(otherRoom)) {
          return send(res, 200, soloPage(wid, entry.name || wid), 'text/html; charset=utf-8')
        }
      }
      return send(res, 404, '没有这一间', 'text/plain; charset=utf-8')
    }

    // 2026-12-11：面板看别的世界：/dsh-chenchen/room-view/w/<world>/api/...
    // 只换「读哪个房间」，不碰 DSH 当前在线世界、身体和推送——纯查看。
    // 路径形如 root + /w/meimei + /api/xxx；world 名限字符，越界当没有。
    let viewWorld = ''
    let prefix = root
    const wPrefix = root + '/w/'
    if (pathname.startsWith(wPrefix)) {
      const tail = pathname.slice(wPrefix.length)
      const slash = tail.indexOf('/')
      const raw = slash < 0 ? tail : tail.slice(0, slash)
      if (/^[A-Za-z0-9_-]+$/u.test(raw)) {
        viewWorld = raw.toLowerCase()
        prefix = wPrefix + raw
      }
    }
    // 2026-12-05：DSH 每次重启都换随机端口，挂载时未必抓得到真实监听端口，
    // 结果 chenchen.say.json 停在旧端口，IM 桥发话打空。这里用「请求实际打进来的端口」
    // 做兜底校准：前端每次轮询都会带真端口进来，一旦发现不一致就刷新（token 沿用）。
    // 只在变化时写文件，避免每个请求都落盘。
    try {
      const live = Number(req?.socket?.localPort) || 0
      if (live > 0) {
        const current = readSayBridge()
        const currentPort = Number((current.origin.match(/:(\d{2,5})/u) || [])[1]) || 0
        if (currentPort !== live) writeSayBridge(live)
      }
    } catch { /* 校准失败不影响面板本身 */ }
    const rest = pathname.slice(prefix.length) || '/'
    // 看别的世界：只挡「写到别人/全局」的，放「只写她自己房间」的。
    // 2026-12-11 从一刀切只读改成按接口分：
    //  - 房间正文（save/head/create/delete/drawer/drawer-delete）走 roomRoot，
    //    已被上面换成那个世界自己的房间，写进去碰不到姐姐——放行。
    //  - 人设底稿（identity 的 base）也只写 <world>/persona.md，放行；
    //    但同一个接口带 promptPush / which:'panel' 会写全局 chenchen.*.json，
    //    单独在 handler 里按 localOnly 挡掉，不能整条放开。
    //  - 重开三件套（reset/restore/delete）有确认词 + guardDangerous + 强制 localOnly。
    //  - 其余（改名/推送/性格/B站/聊天/工具柜/街坊/申请/规划…）写的是全局或当前在线那个她，
    //    仍一律 403。
    const WORLD_WRITE = [
      '/api/world/reset', '/api/world/restore', '/api/world/delete',
      '/api/save', '/api/head', '/api/create', '/api/delete',
      '/api/drawer', '/api/drawer/delete',
      '/api/identity',
    ]
    if (viewWorld && method === 'POST' && WORLD_WRITE.indexOf(rest) < 0) {
      return send(res, 403, { ok: false, error: '这一项是姐姐那份共用的，不能从这里改。她自己房间里的东西可以直接改。' })
    }
    // 看别的世界时读那间的房间；目录不存在就退回自己的，免得面板白屏。
    let roomRoot = resolve(room)
    if (viewWorld) {
      const other = resolve(dirname(dirname(resolve(room))), viewWorld, 'room')
      if (existsSync(other)) roomRoot = other
    }
    // 请求实际打进来的端口：用来认「是不是我们自己面板发的」。
    const ownPort = Number(req?.socket?.localPort) || 0

    try {
      if (rest === '/' || rest === '') return send(res, 200, apiIndex(roomRoot))
      if (rest === '/api/list') {
        const q = url.searchParams.get('q') || ''
        const items = scan(roomRoot, q)
        logFirst(`${pathname}（${items.length} 篇${q ? `，搜「${q.slice(0, 20)}」` : ''}）`)
        return send(res, 200, { ok: true, count: items.length, types: TYPES, items })
      }
      if (rest === '/api/read') {
        const name = url.searchParams.get('f') || ''
        if (!name) return send(res, 400, { ok: false, error: '没给 f' })
        logFirst(pathname)
        const found = safeTarget(roomRoot, name)
        if (!found) return send(res, 404, { ok: false, error: '没有这一篇' })
        if (!existsSync(found.path)) return send(res, 404, { ok: false, error: '没有这一篇' })
        let text = ''
        try {
          text = readFileSync(found.path, 'utf8')
        } catch {
          return send(res, 500, { ok: false, error: '读不出来' })
        }
        const item = itemOf(roomRoot, found.path, text)
        // 你打开一篇 = 记一次「你看过」，不动她自己翻的那本账（seen 归她）
        const bumped = touchViewed(roomRoot, found.path, text)
        return send(res, 200, {
          ok: true,
          item: {
            name: item.name,
            type: item.type,
            date: item.date,
            mtime: item.mtime,
            size: item.size,
            excerpt: item.excerpt,
            hasHead: item.hasHead,
            weight: item.weight,
            seen: item.seen,
            viewed: bumped ? bumped.viewed : item.viewed,
          },
          meta: item.meta,
          body: item.body,
        })
      }

      /* ---- 日记 / 心情牌 / 记忆网络：只读，现扫 ---- */
      if (rest === '/api/diary' && method === 'GET') {
        const name = url.searchParams.get('f') || ''
        logFirst(`${pathname}${name ? '（看一篇日记）' : '（日记清单）'}`)
        if (!name) {
          const items = listDiary(roomRoot)
          return send(res, 200, { ok: true, count: items.length, items })
        }
        const one = readDiary(roomRoot, name)
        if (!one) return send(res, 404, { ok: false, error: '没有这一篇日记' })
        return send(res, 200, {
          ok: true,
          item: {
            name: one.item.name,
            date: one.item.date,
            title: one.item.title,
            excerpt: one.item.excerpt,
            chars: one.item.chars,
            size: one.item.size,
            mtime: one.item.mtime,
          },
          meta: one.meta,
          body: one.body,
        })
      }

      if (rest === '/api/mood' && method === 'GET') {
        logFirst(pathname)
        return send(res, 200, readMood(roomRoot))
      }

      if (rest === '/api/graph' && method === 'GET') {
        const graph = buildGraph(roomRoot, Date.now())
        logFirst(`${pathname}（${graph.nodes.length} 个点 / ${graph.links.length} 根丝）`)
        return send(res, 200, { ok: true, ...graph })
      }

      /* 长势：房间最近长成什么样。读房间 + 读暂停清单 + 读手上的事，不写她一个字。 */
      if (rest === '/api/tree' && method === 'GET') {
        // 被按住的文件从「还在长」里摘出去；进行中的那件事也并进这一栏一起看。
        const paused = new Set(pausedKeys())
        const tree = scanRoom(roomRoot, { paused })
        if (tree.error) return send(res, 404, { ok: false, error: tree.error })
        logFirst(`${pathname}（${tree.chars} 字 / ${tree.pages} 页 / ${tree.imgs} 图）`)
        return send(res, 200, { ok: true, ...tree, paused: [...paused], thing: activeThing() })
      }

      /* 长势的暂停/删除：真删东西，和重开 purge 一个级别，面板身份 + 同源才放行。 */
      if (rest === '/api/tree/action' && method === 'POST') {
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)
        const action = String((payload && payload.action) || '')
        const kind = String((payload && payload.kind) || '')

        // 暂停 / 恢复一个文件：记住它不再算在长，并停掉背后写它的东西。
        if (action === 'pause' && kind === 'file') {
          const rel = String((payload && payload.rel) || '')
          if (!rel || rel.indexOf('..') >= 0) return send(res, 400, { ok: false, error: '路径不对' })
          const result = setFilePause(rel, payload.paused !== false)
          logFirst(`${pathname}（${result.paused ? '按住' : '放开'} ${rel}）`)
          return send(res, result.ok ? 200 : 500, result)
        }

        // 真删一个文件：不进回收站，连背后的账和后台一起清。路径仍走抽屉那套越界校验。
        if (action === 'delete' && kind === 'file') {
          const found = drawerResolve(roomRoot, (payload && payload.rel) || '')
          if (!found) return send(res, 400, { ok: false, error: '路径不合法' })
          if (!existsSync(found.path)) return send(res, 404, { ok: false, error: '已经不在了' })
          let st
          try { st = statSync(found.path) } catch { return send(res, 404, { ok: false, error: '读不到这个文件' }) }
          if (st.isDirectory()) return send(res, 400, { ok: false, error: '这是一层目录，只能删里面的文件' })
          const result = removeFile(found.path, found.name)
          logFirst(`${pathname}（真删 ${found.name}）`)
          return send(res, result.ok ? 200 : 500, result)
        }

        // 销掉进行中那件事的账：到点就不会再把文件写回来。
        if (action === 'delete' && kind === 'thing') {
          const id = String((payload && payload.id) || '')
          if (!id) return send(res, 400, { ok: false, error: '没给事情 id' })
          const result = removeThing(id)
          logFirst(`${pathname}（销账 ${id}）`)
          return send(res, result.ok ? 200 : 400, result)
        }

        return send(res, 400, { ok: false, error: '未知的长势操作' })
      }

      /* 窗台那棵树不进面板了：看它走互动菜单 → 浏览器里那页自带浇水/修剪。
         这里只留 GET /api/tree（长势），只读、不写她的东西。 */

      /* ---- 相册 / IM 位 / B站：全只读，不抓新内容、不回放旧日志 ---- */
      if (rest === '/api/album' && method === 'GET') {
        logFirst(`${pathname}（相册）`)
        return send(res, 200, listAlbum(roomRoot))
      }

      if (rest === '/api/photo' && method === 'GET') {
        const id = url.searchParams.get('id') || ''
        const f = url.searchParams.get('f') || ''
        if (id) {
          // 相册 id 只可能是字母数字短横线；挡在 python 前面，别把奇怪东西塞进参数。
          if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) return send(res, 404, { ok: false, error: '没有这张照片' })
          try {
            const out = runAlbumPy(['blob', albumDb(roomRoot), id])
            if (!out || !out.base64) return send(res, 404, { ok: false, error: '没有这张照片' })
            return sendBinary(res, 200, Buffer.from(out.base64, 'base64'), out.mime || 'image/webp')
          } catch {
            return send(res, 404, { ok: false, error: '没有这张照片' })
          }
        }
        if (!f) return send(res, 400, { ok: false, error: '没给 id 或 f' })
        const found = safeImage(roomRoot, f)
        if (!found) return send(res, 404, { ok: false, error: '没有这张照片' })
        try {
          return sendBinary(res, 200, readFileSync(found.path), found.mime)
        } catch {
          return send(res, 404, { ok: false, error: '没有这张照片' })
        }
      }

      if (rest === '/api/chat') {
        // QQ：GET 读桥 PID 得出状态；POST 开/关（面板拉起的一次性进程，不写自启）。
        // 旧日志一个字不读、不回放。
        if (method === 'GET') {
          const kind = 'qq'
          const view = await imView()
          const p = view.platforms[kind] || { connected: false, busy: false }
          return send(res, 200, {
            ok: true,
            kind,
            label: p.label,
            status: p.connected ? (p.busy ? '回应中…' : '已连接') : '未接入',
            connected: p.connected,
            busy: p.busy,
            messages: readImMessages(kind),
            note: IM_NOTE,
          })
        }
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 GET 或 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        const kind = 'qq'
        const action = payload && payload.action === 'disconnect' ? 'disconnect' : 'connect'
        logFirst(`${pathname}（${kind} ${action}）`)
        const result = action === 'disconnect'
          ? await disconnectBridge(kind)
          : await connectBridge(kind, conf)
        return send(res, result.ok ? 200 : 503, { ...result, note: IM_NOTE })
      }

      if (rest === '/api/bili' && method === 'GET') {
        logFirst(`${pathname}（B站）`)
        // 刷的节奏跟着一起给面板：间隔、上次刷的时间、这会儿能不能去。
        return send(res, 200, { ...listBili(roomRoot), auth: biliStatus(), browse: browseView() })
      }
      if (rest === '/api/bili' && method === 'POST') {
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        const action = payload && payload.action ? String(payload.action) : ''
        logFirst(`${pathname}（B站 ${action}）`)
        if (action === 'config') return send(res, 200, saveBiliConfig(payload))
        if (action === 'qr_start') {
          const r = await biliQrStart()
          return send(res, r.ok ? 200 : 502, r)
        }
        if (action === 'qr_poll') {
          const r = await biliQrPoll(payload.qrcodeKey)
          return send(res, r.ok ? 200 : 502, r)
        }
        if (action === 'logout') return send(res, 200, biliLogout())
        if (action === 'engage' || action === 'engage_status') {
          const cfg = loadConfig(conf)
          // 互动脚本在工作区 tools/，不在插件自己的 tools/ 里。
          const script = join(cfg.toolsDir, 'bili_engage.py')
          const args = action === 'engage_status'
            ? ['--status']
            : [String(payload.bvid || '').trim(), String(payload.engage || '').trim(), String(payload.text || '').trim()]
          if (action === 'engage' && (!/^BV[0-9A-Za-z]{10}$/u.test(args[0]) || !['like', 'coin', 'comment'].includes(args[1]))) {
            return send(res, 400, { ok: false, error: 'BV 号或动作不对' })
          }
          try {
            const out = execFileSync(cfg.python || 'python', [script, ...args], {
              encoding: 'utf8', timeout: 25000, windowsHide: true,
            })
            return send(res, 200, JSON.parse(out.trim()))
          } catch (error) {
            return send(res, 502, { ok: false, error: '互动脚本没跑起来：' + (error instanceof Error ? error.message : String(error)) })
          }
        }
        return send(res, 400, { ok: false, error: '未知的 B站操作' })
      }

      /* ---- 抽屉：房间全量（room.read 的世界）。GET 清单/单篇/原图，POST 改与删。 ---- */
      if (rest === '/api/drawer' && method === 'GET') {
        const f = url.searchParams.get('f')
        if (!f) {
          logFirst(`${pathname}（抽屉）`)
          return send(res, 200, listDrawer(roomRoot))
        }
        const found = drawerResolve(roomRoot, f)
        if (!found) return send(res, 400, { ok: false, error: '路径不合法' })
        if (!existsSync(found.path)) return send(res, 404, { ok: false, error: '房间里没有这个' })
        let st
        try {
          st = statSync(found.path)
        } catch {
          return send(res, 404, { ok: false, error: '读不到这个文件' })
        }
        if (st.isDirectory()) return send(res, 400, { ok: false, error: '这是一层目录，点它下面的文件' })
        const ext = extname(found.name).toLowerCase()
        const meta = { ok: true, f: found.name, size: st.size, mtime: st.mtimeMs }
        if (IMAGE_MIME[ext]) {
          return send(res, 200, Object.assign(meta, {
            img: IMAGE_MIME[ext],
            src: `/dsh-chenchen/room-view/api/drawer/raw?f=${encodeURIComponent(found.name)}`,
          }))
        }
        if (!TEXT_EXT.has(ext)) return send(res, 200, Object.assign(meta, { binary: true }))
        if (st.size > MAX_BODY) return send(res, 200, Object.assign(meta, { binary: true, big: true }))
        let text
        try {
          text = readFileSync(found.path, 'utf8')
        } catch (error) {
          return send(res, 500, { ok: false, error: `读不出来：${error.message}` })
        }
        return send(res, 200, Object.assign(meta, { text }))
      }

      if (rest === '/api/drawer/raw' && method === 'GET') {
        // 图片原图：抽屉页内联预览用（相册页走的是 /api/photo，那是另一套白名单）
        const found = drawerResolve(roomRoot, url.searchParams.get('f') || '')
        if (!found || !existsSync(found.path) || statSync(found.path).isDirectory()) {
          return send(res, 404, { ok: false, error: '没有这张图' })
        }
        const mime = IMAGE_MIME[extname(found.name).toLowerCase()]
        if (!mime) return send(res, 415, { ok: false, error: '不是图片' })
        try {
          return sendBinary(res, 200, readFileSync(found.path), mime)
        } catch {
          return send(res, 404, { ok: false, error: '读不出来' })
        }
      }

      /* ---- 名字：GET 读真相源；POST 改名并一键同步所有她能读到的投影 ---- */
      if (rest === '/api/name') {
        if (method === 'GET') {
          logFirst(`${pathname}（名字）`)
          return send(res, 200, nameView(loadConfig()))
        }
        if (method !== 'POST') return send(res, 405, { ok: false, error: '名字要 GET 读、POST 改' })
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)
        logFirst(`${pathname}（改名）`)
        const result = renameEverywhere(payload && payload.name, roomRoot, loadConfig())
        if (!result.ok) return send(res, 400, result)
        return send(res, 200, result)
      }

      /* ---- 人设：GET 只读两份；POST 只改点名的那一份，不调 readPersona() ---- */
      if (rest === '/api/identity') {
        if (method === 'GET') {
          logFirst(`${pathname}（人设）`)
          return send(res, 200, readIdentity(roomRoot))
        }
        if (method !== 'POST') return send(res, 405, { ok: false, error: '人设要 GET 读、POST 改' })
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)
        // 看别的世界：只能改她自己的底稿（which:'base'），写 <world>/persona.md。
        // promptPush 和 panel 那份都会落到全局 chenchen.*.json，是姐姐那份，挡掉。
        if (viewWorld) {
          if (payload && typeof payload.promptPush === 'boolean') {
            return send(res, 403, { ok: false, error: '推送开关是姐姐那份共用的，不能从这里改。' })
          }
          if (payload && payload.which && payload.which !== 'base') {
            return send(res, 403, { ok: false, error: '面板那份人设是姐姐那份共用的，这里只能改她自己的底稿。' })
          }
          if (!payload || (payload.which !== 'base' && payload.which !== undefined)) {
            return send(res, 400, { ok: false, error: '没说改哪一份人设' })
          }
        }
        // 只切推送开关：{ promptPush: true|false }，不动两份人设文本。
        if (payload && typeof payload.promptPush === 'boolean') {
          logFirst(`${pathname}（人设推送：${payload.promptPush}）`)
          const toggled = setIdentityPromptPush(roomRoot, payload.promptPush)
          if (!toggled.ok) return send(res, 400, toggled)
          return send(res, 200, toggled)
        }
        // 看别的世界：强制只写底稿那一份，不碰全局的面板人设。
        const which = viewWorld ? 'base' : (payload && payload.which)
        logFirst(`${pathname}（改人设：${which}）`)
        const saved = viewWorld
          ? writeIdentityLocal(roomRoot, which, payload && payload.text)
          : writeIdentity(roomRoot, which, payload && payload.text)
        if (!saved.ok) return send(res, 400, saved)
        return send(res, 200, saved)
      }

      /* ---- 她的修改申请：列表 + 批准 / 拒绝（批准才落盘） ---- */
      if (rest === '/api/requests' && method === 'GET') {
        logFirst(`${pathname}（申请）`)
        const items = readRequests(dirname(roomRoot))
        return send(res, 200, {
          ok: true,
          pending: items.filter((r) => r.status === '待审').length,
          items,
        })
      }
      if (rest === '/api/requests/decide') {
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（处理申请：${payload && payload.decision}）`)
        const result = decideRequest(roomRoot, payload && payload.id, payload && payload.decision)
        return send(res, result.status, result.body)
      }

      /* ---- 系统推送：GET 读 / POST 写（存 ~/.dsh/chenchen.push.json；回顾时间也在这改） ---- */
      if (rest === '/api/push') {
        const pushConf = loadConfig()
        if (method === 'GET') {
          const view = pushView(pushConf, new Date())
          // 主动念头的次数真相源在人设页，推送页那个框读同一个数（放这里避免 push.js 反向依赖 persona.js）。
          try { view.thoughtCap = Number(readPersona().proactive.maxPerDay) || 4 } catch { view.thoughtCap = 4 }
          // 联想的预览单独算：association.js 读 push.js，反过来会在那边成环。
          try { view.associationView = associationView(pushConf, new Date()) } catch { /* 预览失败不影响面板打开 */ }
          return send(res, 200, view)
        }
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（写系统推送）`)
        const current = readPushConfig(pushConf)
        const next = {
          reviewTime: payload && payload.reviewTime !== undefined ? payload.reviewTime : current.reviewTime,
          items: payload && Array.isArray(payload.items) ? payload.items : current.items,
          thoughts: payload && Array.isArray(payload.thoughts) ? payload.thoughts : current.thoughts,
          // 静默时段那套（半夜醒、做梦）也在这页存；老前端不带这个字段时原样留着。
          nightThoughts: payload && Array.isArray(payload.nightThoughts) ? payload.nightThoughts : current.nightThoughts,
          // 疲劳时段：时间段 + 两套句子。
          tired: payload && payload.tired && typeof payload.tired === 'object' ? payload.tired : current.tired,
          memory: payload && payload.memory !== undefined ? payload.memory !== false : current.memory !== false,
          // 夜里/疲劳/回看/记忆的每日额度；老前端不带就原样留着。
          caps: payload && payload.caps && typeof payload.caps === 'object' ? payload.caps : current.caps,
          // 联想层：老前端不带这个字段时，push.js 那边原样保留已改好的配置。
          association: payload && payload.association && typeof payload.association === 'object' ? payload.association : current.association,
        }
        if (!writePushConfig(pushConf, next)) return send(res, 500, { ok: false, error: '写不进去' })
        // 回顾时间改了要当场重排（详见 life.js 的 rescheduleReview）：
        // 排期存在 life.json.review.at 里，不动它就一直按旧钟点走。
        if (next.reviewTime !== current.reviewTime) rescheduleReview(pushConf, next.reviewTime, new Date())
        // world 底座也读 world.json.reviewTime；不跟着改，它下次启动会按旧钟点把排期改回去。
        syncWorldSchedule(pushConf, { reviewTime: next.reviewTime })
        // 主动念头的「一天最多几次」和人设页是同一个数：推送页改了就写回 persona，
        // 不另存一份，免得两处各说各话。
        if (payload && payload.thoughtCap !== undefined) {
          const n = Number(payload.thoughtCap)
          if (Number.isFinite(n) && n >= 0 && n <= 24) {
            const cap = Math.trunc(n)
            const p = readPersona()
            if (Number(p.proactive && p.proactive.maxPerDay) !== cap) {
              writePersona({ proactive: { ...(p.proactive || {}), maxPerDay: cap } })
            }
          }
        }
        // 做事推送的两个开关和推送清单一同保存（存独立的 chenchen.mind.json）。
        if (payload && payload.mind) writeMindConfig(payload.mind)
        const after = pushView(pushConf, new Date())
        try { after.thoughtCap = Number(readPersona().proactive.maxPerDay) || 4 } catch { after.thoughtCap = 4 }
        try { after.associationView = associationView(pushConf, new Date()) } catch { /* 同上 */ }
        return send(res, 200, after)
      }

      /* ---- 作息：GET 读 / POST 写（睡眠时段 + 起床时间，两个配置一起同步） ---- */
      if (rest === '/api/routine') {
        const home = dshHome()
        if (method === 'GET') return send(res, 200, readRoutine(home))
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（写作息 ${payload && payload.sleepAt}-${payload && payload.wakeAt}）`)
        const view = writeRoutine(payload, home)
        // world 底座的早上兜底读 world.json.wakeTime，跟着面板一起改，别留着旧的 10:00。
        syncWorldSchedule(conf || loadConfig(), { wakeTime: view.wakeAt })
        return send(res, 200, view)
      }

      /* ---- 规划：GET 读 / POST 写（内容同步投影到屋里「今天想做的.md」） ---- */
      if (rest === '/api/plan') {
        const cfg = conf || loadConfig()
        if (method === 'GET') return send(res, 200, { ...readPlan(cfg), status: planStatus(cfg), recapCap: readPushConfig(cfg).caps.recap })
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（写规划 ${payload && payload.time || ''}）`)
        const out = writePlan(payload, cfg)
        // 「一天最多回看几次」属于推送额度，和回看间隔一起在这页改，存进 push.caps.recap。
        if (payload && payload.recapCap !== undefined) {
          const n = Number(payload.recapCap)
          if (Number.isFinite(n) && n >= 0 && n <= 24) {
            const pc = readPushConfig(cfg)
            writePushConfig(cfg, { ...pc, caps: { ...pc.caps, recap: Math.trunc(n) } })
          }
        }
        return send(res, 200, { ...out, status: planStatus(cfg), recapCap: readPushConfig(cfg).caps.recap })
      }

      /* ---- 她自己用 plan_next 定的安排：GET 读 / POST 改删（和 world/唤醒共用 life.json.alarm） ---- */
      if (rest === '/api/alarm') {
        const cfg = conf || loadConfig()
        if (method === 'GET') return send(res, 200, panelAlarmView(cfg, new Date()))
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（写她的安排 ${payload && payload.action || ''}）`)
        const result = panelSetAlarm(payload, cfg, new Date())
        return send(res, result.ok === false ? 400 : 200, result)
      }

      /* ---- 工具柜：GET 读 / POST 写（删除=软删，可恢复；停用/删除会真从她的工具表摘掉） ---- */
      if (rest === '/api/toolkit') {
        const cfg = conf || loadConfig()
        if (method === 'GET') return send(res, 200, readToolkit(cfg))
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)
        logFirst(`${pathname}（写工具柜 ${Array.isArray(payload && payload.items) ? payload.items.length : 0} 项）`)
        return send(res, 200, writeToolkit(payload, cfg))
      }

      /* ---- 递话：QQ 桥把话送进她的家会话（替代丢失的 dsh-world） ---- */
      if (rest === '/api/say') {
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        // 本机桥直连，没有 origin；有 origin 时仍按跨站规则挡。
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        if (!ctx || !conf) return send(res, 503, { ok: false, error: '递话端点没接上（缺宿主上下文）' })
        const payload = await readJson(req)
        const text = payload && typeof payload.text === 'string' ? payload.text : ''
        if (!text.trim()) return send(res, 400, { ok: false, error: '没给 text' })
        const token = req && req.headers ? (req.headers['x-dsh-world-token'] || req.headers['x-dsh-world-token']) : ''
        try {
          const result = await sayIntoHome(ctx, conf, text, token)
          if (!result.ok) return send(res, 503, result)
          appendImMessage(text)
          logFirst(`${pathname}（递话 ${text.length} 字）`)
          return send(res, 200, result)
        } catch (error) {
          return send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }

      /* ---- 性格：GET 读 / POST 写（存 ~/.dsh/chenchen.persona.json，不碰 persona.md） ---- */
      if (rest === '/api/persona') {
        if (method === 'GET') {
          const persona = readPersona()
          return send(res, 200, {
            ok: true,
            persona,
            presets: PRESETS,
            traits: TRAITS,
            gapHours: gapHoursFor(persona.traits.clinginess),
            preview: renderPersona(persona),
          })
        }
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = await readJson(req)
        logFirst(`${pathname}（写性格）`)
        const next = writePersona(payload.persona && typeof payload.persona === 'object' ? payload.persona : payload)
        return send(res, 200, {
          ok: true,
          persona: next,
          gapHours: gapHoursFor(next.traits.clinginess),
          preview: renderPersona(next),
        })
      }

      /* ---- 多世界：名单 / 预设 / 送信 / 公共区 ---- */
      if (rest === '/api/multiverse' && method === 'GET') {
        logFirst(`${pathname}（多世界）`)
        return send(res, 200, Object.assign({ ok: true }, multiverseView(conf)))
      }
      if (rest.startsWith('/api/multiverse/') && method === 'POST') {
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = (await readJson(req)) || {}
        const me = String(conf.world || 'default')
        const word = String(payload.word || '').trim()

        if (rest === '/api/multiverse/create') {
          const result = createWorld({ name: payload.name, preset: payload.preset, id: payload.id })
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        if (rest === '/api/multiverse/switch') {
          if (word !== '切过去') return send(res, 400, { ok: false, error: '要把「切过去」三个字打进来' })
          const result = switchWorld(payload.id)
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        if (rest === '/api/multiverse/remove') {
          if (word !== '移除') return send(res, 400, { ok: false, error: '要把「移除」两个字打进来' })
          const result = removeWorld(payload.id)
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        if (rest === '/api/multiverse/relation') {
          const ok = setRelation(me, payload.other, payload.stage)
          return send(res, ok ? 200 : 400, ok ? { ok: true, text: '关系记下了。' } : { ok: false, error: '没有这一档关系' })
        }
        if (rest === '/api/multiverse/letter') {
          const result = sendLetter(me, payload.to, payload.text)
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        if (rest === '/api/multiverse/read') {
          const result = readLetters(me, payload.ids)
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        if (rest === '/api/multiverse/public') {
          const result = writePublic(me, payload.text)
          return send(res, result.ok ? 200 : 400, Object.assign({ ok: result.ok }, result))
        }
        return send(res, 404, { ok: false, error: '没有这个多世界接口' })
      }

      /* ---- 会自己动的街坊：开关/间隔 + 最近来信 ---- */
      if (rest === '/api/neighbor' && method === 'GET') {
        logFirst(`${pathname}（街坊来信）`)
        return send(res, 200, neighborView(conf, new Date()))
      }
      if (rest === '/api/neighbor' && method === 'POST') {
        if (crossSite(req, ownPort)) return send(res, 403, { ok: false, error: '来源不对' })
        const payload = (await readJson(req)) || {}
        return send(res, 200, saveNeighborConfig(payload))
      }

      /* ---- 书架：写到哪 + 真素材当由头（只读，正文归她写） ---- */
      if (rest === '/api/book' && method === 'GET') {
        logFirst(`${pathname}（书架）`)
        return send(res, 200, bookView(conf, new Date()))
      }

      /* ---- 重开一个世界：先清点，再挪走，随时能放回来 ---- */
      if (rest === '/api/world' && method === 'GET') {
        logFirst(`${pathname}（清点世界）`)
        return send(res, 200, {
          ok: true,
          world: basename(dirname(roomRoot)) || 'default',
          room: roomRoot,
          home: process.env.DSH_HOME || '',
          scopes: surveyWorld(roomRoot, { localOnly: Boolean(viewWorld) }),
          meta: SCOPES.map((s) => ({ id: s.id, name: s.name, hint: s.hint, level: s.level })),
          archives: listArchives(roomRoot),
        })
      }

      if (rest === '/api/world/reset' || rest === '/api/world/restore' || rest === '/api/world/delete') {
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        // 真删东西的三个口子：跨站挡掉之外，不是面板发的还要带令牌。
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)

        if (rest === '/api/world/reset') {
          // 确认词是最后一道门：面板上要手打「重开」，误点不会走到这里。
          if (String(payload.word || '').trim() !== '重开') {
            return send(res, 400, { ok: false, error: '要把「重开」两个字打进来' })
          }
          logFirst(`${pathname}（重开：${(payload.scope || []).join(',')}）`)
          const result = resetWorld(roomRoot, {
            scope: payload.scope,
            mode: payload.mode === 'purge' ? 'purge' : 'archive',
            // 跨世界重开强制隔离：只清那一个世界自己的东西，别碰江晚汐的全局配置。
            localOnly: Boolean(viewWorld),
          })
          if (!result.ok) return send(res, 400, result)
          return send(res, 200, Object.assign({ ok: true }, result, { archives: listArchives(roomRoot) }))
        }

        const word = String(payload.word || '').trim()
        if (rest === '/api/world/delete') {
          // 删除没有回头路：确认词比放回更严。
          if (word !== '删掉') return send(res, 400, { ok: false, error: '要把「删掉」两个字打进来' })
          logFirst(`${pathname}（删存档 ${payload.name}）`)
          const result = deleteArchive(roomRoot, payload.name)
          if (!result.ok) return send(res, 400, result)
          return send(res, 200, Object.assign({ ok: true }, result, { archives: listArchives(roomRoot) }))
        }

        if (word !== '放回') {
          return send(res, 400, { ok: false, error: '要把「放回」两个字打进来' })
        }
        logFirst(`${pathname}（放回 ${payload.name}）`)
        const result = restoreArchive(roomRoot, payload.name, { localOnly: Boolean(viewWorld) })
        if (!result.ok) return send(res, 400, result)
        return send(res, 200, Object.assign({ ok: true }, result, { archives: listArchives(roomRoot) }))
      }

      /* ---- 以下都是写，只收 POST ---- */
      if (rest === '/api/save' || rest === '/api/head' || rest === '/api/create' || rest === '/api/delete'
        || rest === '/api/drawer' || rest === '/api/drawer/delete') {
        if (method !== 'POST') return send(res, 405, { ok: false, error: '要 POST' })
        // 同源请求由主进程注入 cookie；跨站即使带上 cookie，自定义头也会触发预检，被这里挡掉。
        const danger = guardDangerous(req, ownPort)
        if (danger) return send(res, 403, { ok: false, ...danger })
        const payload = await readJson(req)
        logFirst(`${pathname}（写）`)

        /* ---- 抽屉的改与删：覆盖的留 .versions 旧版，删掉的进 .trash，跟本子一个规矩 ---- */
        if (rest === '/api/drawer' || rest === '/api/drawer/delete') {
          const found = drawerResolve(roomRoot, payload && payload.f)
          if (!found) return send(res, 400, { ok: false, error: '路径不合法' })
          if (!existsSync(found.path)) return send(res, 404, { ok: false, error: '房间里没有这个' })
          if (statSync(found.path).isDirectory()) return send(res, 400, { ok: false, error: '目录不能这样动，动它里面的文件' })
          const ext = extname(found.name).toLowerCase()

          if (rest === '/api/drawer/delete') {
            let bytes
            try {
              bytes = readFileSync(found.path)
            } catch {
              return send(res, 500, { ok: false, error: '读不出来，先别删' })
            }
            const saved = toTrash(roomRoot, found.name, bytes)
            if (!saved) return send(res, 500, { ok: false, error: '移不进回收站' })
            try {
              unlinkSync(found.path)
            } catch {
              return send(res, 500, { ok: false, error: '删不掉，可能被占用了' })
            }
            logFirst(`${pathname}（抽屉删：${found.name}）`)
            return send(res, 200, { ok: true, f: found.name, trashed: saved })
          }

          // 改：只收文本扩展名；正文上限与 /api/save 同一标准
          if (!TEXT_EXT.has(ext)) return send(res, 415, { ok: false, error: '这种文件不是文本，面板里改不了' })
          const text = String(payload && payload.text == null ? '' : payload.text)
          if (text.length > MAX_BODY) return send(res, 413, { ok: false, error: '太长' })
          let before = ''
          try {
            before = readFileSync(found.path, 'utf8')
          } catch {
            before = ''
          }
          if (before === text) return send(res, 200, { ok: true, f: found.name, same: true })
          const version = backup(roomRoot, found.name, before, ext || '.txt')
          atomicWrite(found.path, text)
          logFirst(`${pathname}（抽屉改：${found.name}）`)
          return send(res, 200, { ok: true, f: found.name, updated: true, version })
        }

        if (rest === '/api/create') {
          const found = safeTarget(roomRoot, payload.name)
          if (!found) return send(res, 400, { ok: false, error: '名字不合法（要 .md，不能出房间）' })
          if (existsSync(found.path)) return send(res, 409, { ok: false, error: '已经有一篇同名的了' })
          const head = cleanMeta(payload.head)
          const title = found.name.split('/').pop().replace(/\.md$/i, '')
          if (!head.date) head.date = dayOf(Date.now())
          if (!head.type) head.type = '别的'
          const body = String(payload.body == null ? `# ${title}\n\n` : payload.body)
          atomicWrite(found.path, compose(head, body))
          return send(res, 200, { ok: true, name: found.name, created: true })
        }

        const found = safeTarget(roomRoot, payload.f)
        if (!found) return send(res, 400, { ok: false, error: '名字不合法' })
        const exists = existsSync(found.path)
        if (rest === '/api/delete') {
          if (!exists) return send(res, 404, { ok: false, error: '没有这一篇' })
          let text = null
          try {
            text = readFileSync(found.path, 'utf8')
          } catch {
            /* 读不到也让它移 */
          }
          const saved = toTrash(roomRoot, found.name, text)
          if (!saved) return send(res, 500, { ok: false, error: '移不进回收站' })
          try {
            // 移进 .trash 已写好一份副本，原文件才真正删掉。
            unlinkSync(found.path)
          } catch {
            return send(res, 500, { ok: false, error: '删不掉，可能被占用了' })
          }
          return send(res, 200, { ok: true, trashed: saved })
        }

        const body = String(payload.body == null ? '' : payload.body)
        if (body.length > MAX_BODY) return send(res, 413, { ok: false, error: '太长' })
        let before = ''
        let old = { meta: {}, body: '' }
        if (exists) {
          try {
            before = readFileSync(found.path, 'utf8')
            old = parseMd(before)
          } catch {
            before = ''
          }
        }
        if (rest === '/api/head') {
          if (!exists) return send(res, 404, { ok: false, error: '没有这一篇' })
          const merged = Object.assign({}, old.meta, cleanMeta(payload.head))
          for (const key of Object.keys(merged)) {
            if (merged[key] == null || merged[key] === '') delete merged[key]
          }
          const version = backup(roomRoot, found.name, before)
          atomicWrite(found.path, compose(merged, old.body))
          return send(res, 200, { ok: true, name: found.name, version })
        }
        // /api/save：head 缺省表示「头不动，只换正文」
        const merged = payload.head == null ? old.meta : Object.assign({}, old.meta, cleanMeta(payload.head))
        for (const key of Object.keys(merged)) {
          if (merged[key] == null || merged[key] === '') delete merged[key]
        }
        const version = exists ? backup(roomRoot, found.name, before) : ''
        atomicWrite(found.path, compose(merged, body))
        return send(res, 200, { ok: true, name: found.name, version, bytes: Buffer.byteLength(body, 'utf8') })
      }

      return send(res, 404, { ok: false, error: '没有这个路径' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return send(res, 500, { ok: false, error: message })
    }
  }

  if (typeof webServer.register === 'function') {
    return webServer.register({ kind: 'prefix', path: root, handler: handle })
  }
  if (typeof webServer.registerRoute === 'function') {
    const off = webServer.registerRoute('GET', root + '/*', handle)
    try {
      webServer.registerRoute('POST', root + '/*', handle)
    } catch {
      /* 只支持 GET 的宿主：写接口自然 405/404，读不受影响 */
    }
    return off
  }
  if (typeof webServer.use === 'function') {
    webServer.use(handle)
    return () => {}
  }
  return () => {}
}

/** 只给测试：鉴权三件套、以及「面板读一次到底记了哪个计数」。 */
export const __test__ = { crossSite, panelRequest, guardDangerous, touchViewed, soloPage }
