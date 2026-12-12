/**
 * 她的房间长成什么样——面板「长势」那一栏的数据。
 *
 * 2026-12-08 主人说「那个目录树就放进面板里算了」。原来它是 `tools/room_tree.py`
 * 画的一张 SVG（`~/.dsh/report/room-tree.html`），得单独开一个页面看；现在直接进房间面板。
 *
 * 这只是**读数**：走一遍房间，数每页多少字、多久没动、这一刻在不在写。
 * 不写、不改、不碰她任何一个字。规矩跟 room_tree.py 一模一样（不然两边数字对不上）：
 *   进树    .md .py .json .jsonl .txt .js .mjs .html .css .ps1 .cmd .yml .yaml
 *   只数张数 图片
 *   跳过    点开头的、依赖目录、__pycache__、*.lock/*.tmp/*.bak/*.pyc、*.bak-xxx
 *   不算字   state/ 底下是机器记的流水，算进去会把整棵树压扁
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

const TEXT_EXT = new Set(['.md', '.py', '.json', '.jsonl', '.txt', '.js', '.mjs', '.html', '.css', '.ps1', '.cmd', '.yml', '.yaml'])
const IMG_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'])
const SKIP_DIRS = new Set(['Scripts', 'Lib', 'include', 'site-packages', '__pycache__', '.git', 'node_modules', '.idea', 'frames', 'venv'])
const SKIP_SUFFIX = ['.lock', '.tmp', '.bak', '.pyc']
/** 机器流水：字数照算会把「窗台 200 字」和「state 3 万字」摆成一样大。 */
const NO_COUNT_PREFIX = 'state/'
/**
 * 这两个不算她写的字：`小树.py` 是我给她写的树，`窗台/小树.html` 是生成的那张画。
 * 加起来小一万字，摆进去会把「窗台」顶到最厚——那不是她长出来的。
 */
const SKIP_REL = new Set(['窗台/小树/小树.py', '窗台/小树.html'])
/** 一个目录最多的页：B站封面那种几百张的，只记个数不铺开。 */
const MAX_PER_DIR = 14
/** 往下走几层。房间本来就浅，太深只会把 venv 的残渣捞上来。 */
const MAX_DEPTH = 4
/** 面板一屏能看的行数上限。 */
const MAX_ROWS = 240
/** 「刚动过」的窗口：一小时内的算还在长。 */
const FRESH_MS = 60 * 60 * 1000

function skipName(name) {
  if (name.startsWith('.')) return true
  if (SKIP_DIRS.has(name)) return true
  const low = name.toLowerCase()
  if (SKIP_SUFFIX.some((s) => low.endsWith(s))) return true
  if (low.includes('.bak-') || low.includes('.tmp-')) return true
  return false
}

/** 这页的字算不算「她写的」。 */
function countable(rel) {
  return !rel.split('\\').join('/').startsWith(NO_COUNT_PREFIX)
}

function charsOf(file) {
  try {
    return readFileSync(file, 'utf8').length
  } catch {
    return 0
  }
}

function mtimeOf(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/** 她第一行写了什么。列表里当副标题，比文件名有用。 */
function headOf(file) {
  try {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const s = line.trim().replace(/^#+/u, '').trim()
      if (s) return s.slice(0, 40)
    }
  } catch {
    /* 读不动就算了 */
  }
  return ''
}

/**
 * 走一遍房间。
 *
 * 返回的是**摊平好的行**（带 depth），前端照着缩进画就行——不在这一侧算布局。
 * 目录在前（按字数排）、页在后（按改动时间排），她刚写的那篇永远在最上面。
 */
export function scanRoom(room, { now = Date.now(), paused = null } = {}) {
  // 被主人按住的文件不算「还在长」。key 和 treecontrol.keyOf('file', rel) 同源。
  const isPaused = paused && typeof paused.has === 'function'
    ? (rel) => paused.has(`file:${rel}`)
    : () => false
  const out = {
    at: new Date(now).toISOString(),
    room: String(room),
    chars: 0,
    pages: 0,
    imgs: 0,
    dirs: 0,
    lastAt: 0,
    growing: [],
    rows: [],
    truncated: false,
  }

  const walk = (dirAbs, rel, depth) => {
    let entries = []
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true })
    } catch {
      return null
    }
    const node = {
      name: depth === 0 ? '房间' : basename(dirAbs),
      rel,
      dir: true,
      depth,
      chars: 0,
      pages: 0,
      imgs: 0,
      mtime: 0,
      children: [],
      leaves: [],
    }
    const dirs = []
    const files = []
    let imgs = 0
    for (const entry of entries) {
      if (skipName(entry.name)) continue
      const ext = extname(entry.name).toLowerCase()
      const relEntry = (rel ? rel + '/' : '') + entry.name
      if (SKIP_REL.has(relEntry)) continue
      if (entry.isDirectory()) dirs.push(entry.name)
      else if (IMG_EXT.has(ext)) imgs += 1
      else if (TEXT_EXT.has(ext)) files.push(entry.name)
    }

    for (const name of files.slice(0, MAX_PER_DIR)) {
      const full = join(dirAbs, name)
      const relFile = (rel ? rel + '/' : '') + name
      const counted = countable(relFile)
      const chars = counted ? charsOf(full) : 0
      const mtime = mtimeOf(full)
      const writing = existsSync(full + '.typewrite.lock')
      node.leaves.push({ name, rel: relFile, dir: false, depth: depth + 1, chars, pages: 1, imgs: 0, mtime, writing, head: headOf(full), log: !counted })
      node.chars += chars
      node.pages += 1
      node.mtime = Math.max(node.mtime, mtime)
      out.chars += chars
      out.pages += 1
      out.lastAt = Math.max(out.lastAt, mtime)
      if (mtime && now - mtime < FRESH_MS && !isPaused(relFile)) {
        out.growing.push({ rel: relFile, chars, mtime, writing })
      }
    }
    // 没铺开的那些：字照样算进父目录，不然「B站」看着是空的
    for (const name of files.slice(MAX_PER_DIR)) {
      const relFile = (rel ? rel + '/' : '') + name
      const chars = countable(relFile) ? charsOf(join(dirAbs, name)) : 0
      node.chars += chars
      node.pages += 1
      out.chars += chars
      out.pages += 1
    }

    if (imgs) {
      node.imgs += imgs
      osImgs(node, rel)
      out.imgs += imgs
    }

    if (depth < MAX_DEPTH) {
      for (const name of dirs) {
        const sub = walk(join(dirAbs, name), (rel ? rel + '/' : '') + name, depth + 1)
        // 一个字都没有、也没有图的目录不进树：空屋子不是「她写了什么」
        if (!sub || (!sub.pages && !sub.imgs)) continue
        node.children.push(sub)
        node.chars += sub.chars
        node.pages += sub.pages
        node.imgs += sub.imgs
        node.mtime = Math.max(node.mtime, sub.mtime)
        out.dirs += 1
      }
    }

    // 目录在前（厚的在上），页在后（新的在上）
    node.children.sort((a, b) => b.chars - a.chars || (a.name < b.name ? -1 : 1))
    node.leaves.sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? -1 : 1))
    return node
  }

  /** 图片只记一个点：几张，不铺开。 */
  function osImgs(node, rel) {
    node.leaves.push({
      name: node.imgs + ' 张图',
      rel: (rel ? rel + '/' : '') + '#img',
      dir: false,
      depth: node.depth + 1,
      chars: 0,
      pages: 0,
      imgs: node.imgs,
      mtime: 0,
      writing: false,
      head: '',
      img: true,
    })
  }

  const root = walk(room, '', 0)
  if (!root) return { ...out, error: '读不到房间：' + room }

  const rows = []
  const push = (node) => {
    if (rows.length >= MAX_ROWS) {
      out.truncated = true
      return
    }
    rows.push({
      depth: node.depth,
      name: node.name,
      rel: node.rel,
      dir: node.dir,
      chars: node.chars,
      pages: node.pages,
      imgs: node.imgs,
      mtime: node.mtime,
      writing: Boolean(node.leaves && node.leaves.some((l) => l.writing)),
      head: '',
    })
    for (const child of node.children || []) push(child)
    for (const leaf of node.leaves || []) {
      if (rows.length >= MAX_ROWS) {
        out.truncated = true
        return
      }
      rows.push(leaf)
    }
  }
  // 顶层不重复画「房间」那一行：页头已经报了总数
  for (const child of root.children) push(child)
  for (const leaf of root.leaves) {
    if (rows.length >= MAX_ROWS) { out.truncated = true; break }
    rows.push(leaf)
  }

  out.rows = rows
  out.growing.sort((a, b) => b.mtime - a.mtime)
  out.growing = out.growing.slice(0, 6)
  return out
}
