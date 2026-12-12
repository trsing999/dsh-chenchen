/**
 * 她的工具柜：面板「工具」页的单一真相源。
 *
 * 哥哥在面板改显示名/说明、停用、删除（软删进回收站）、恢复；她能看清单，
 * 也能用 toolbox 工具自己启用一个停用中的工具、或记下想要的能力。
 *
 * 关键：这份清单不是摆设——index.js 的 specsFor 会读它，被停用/删除的工具
 * 真的从她的工具表里摘掉。无配置时全部放行，插件不会因为这份文件坏掉。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome, worldRoot, toolSpecs } from './tools.js'

const FILE = 'chenchen.tools.json'
const PROJECT = '我的工具.md'

const fileOf = (home) => join(home, FILE)

function readRaw(home) {
  try {
    const file = fileOf(home)
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw : null
  } catch {
    return null
  }
}

function writeRaw(home, next) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = fileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 内置工具目录：从 toolSpecs 取名字+说明，不执行任何工具。 */
export function builtinItems(conf = {}) {
  try {
    return toolSpecs(conf).map((s) => ({
      id: String(s.name),
      name: String(s.name),
      label: String(s.name),
      // 说明要看得全：内置工具最长的一条两百多字，截到 160 会断在半句。
      desc: String(s.description || '').replace(/\s+/g, ' ').slice(0, 500),
      enabled: true,
      deleted: false,
      origin: 'builtin',
      wish: false,
    }))
  } catch {
    return []
  }
}

function cleanItems(items) {
  const out = []
  const seen = new Set()
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== 'object') continue
    const id = String(it.id || it.name || '').trim().slice(0, 60)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      name: String(it.name || id).slice(0, 60),
      label: String(it.label || id).trim().slice(0, 40) || id,
      desc: String(it.desc || '').slice(0, 500),
      enabled: it.enabled !== false,
      deleted: it.deleted === true,
      origin: it.origin === 'her' ? 'her' : 'builtin',
      wish: it.wish === true,
    })
    if (out.length >= 200) break
  }
  return out
}

/** 读回完整清单：内置工具做底，用户存的条目盖上去（新增的内置工具默认可见）。 */
function normalize(conf) {
  const home = dshHome()
  const raw = readRaw(home)
  const byId = new Map()
  for (const it of builtinItems(conf)) byId.set(it.id, { ...it })
  if (raw) {
    // 先把「她加的」id 收进 Set，别在循环里对 raw.items 再扫一遍（O(n²)）
    const herIds = new Set((raw.items || []).filter((x) => x && x.origin === 'her').map((x) => x.id))
    for (const it of cleanItems(raw.items)) {
      const base = byId.get(it.id) || {}
      byId.set(it.id, {
        ...it,
        name: it.name || base.name || it.id,
        desc: it.desc || base.desc || '',
        origin: herIds.has(it.id) ? 'her' : (base.origin || 'builtin'),
      })
    }
  }
  return { version: 1, items: [...byId.values()] }
}

/** 投影到屋里那一页：她看得见，也能照着知道哪些能用。 */
function projectToRoom(conf, view) {
  try {
    const file = join(worldRoot(conf), 'room', PROJECT)
    const dir = join(file, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const live = view.items.filter((it) => it.enabled && !it.deleted && !it.wish)
    const wish = view.items.filter((it) => it.wish && !it.deleted)
    const lines = ['# 我的工具', '', '这些是我现在能用的：', '']
    if (live.length) {
      for (const it of live) lines.push(`- **${it.label}**：${it.desc || '（能用）'}`)
    } else {
      lines.push('- （暂时没有开着的工具。）')
    }
    if (wish.length) {
      lines.push('', '我想要的（还没能用）：', '')
      for (const it of wish) lines.push(`- ${it.label}`)
    }
    lines.push('', '---', '', '想多一个本事，我就往这页添；想停掉哪个，跟哥哥说。')
    writeFileSync(file, lines.join('\n') + '\n', 'utf8')
    return true
  } catch {
    return false
  }
}

/** 面板读到的视图。 */
export function readToolkit(conf = {}) {
  const view = normalize(conf)
  return {
    ok: true,
    items: view.items,
    liveCount: view.items.filter((it) => it.enabled && !it.deleted && !it.wish).length,
    trashCount: view.items.filter((it) => it.deleted).length,
    projected: PROJECT,
  }
}

/** 面板保存：整份清单写回（删除=软删，可恢复）。 */
export function writeToolkit(payload, conf = {}) {
  const home = dshHome()
  const items = cleanItems(payload && payload.items)
  if (!writeRaw(home, { version: 1, items })) {
    return { ...readToolkit(conf), ok: false, error: '写不进去' }
  }
  const view = readToolkit(conf)
  projectToRoom(conf, view)
  return view
}

/** index.js 用：被停用/删除的工具名，真的从她的工具表里摘掉。 */
export function disabledToolNames(conf = {}) {
  const home = dshHome()
  const raw = readRaw(home)
  if (!raw) return new Set()
  const set = new Set()
  for (const it of cleanItems(raw.items)) {
    if (it.deleted || it.enabled === false || it.wish) set.add(it.id)
  }
  return set
}

/** 她自己用 toolbox 操作：list 看清单 / add 启用或记下想要的能力。 */
export async function herToolAction(action, name, conf = {}) {
  const home = dshHome()
  const current = normalize(conf)
  const items = current.items
  const key = String(name || '').trim().slice(0, 60)

  if (action === 'cancel') {
    // 改主意：手上的活儿不做了。真人速度那一套的退出闸。
    try {
      const { clearBusy, peekBusy } = await import('./busy.js')
      const a = peekBusy()
      if (!a) return { ok: true, text: '手上没在忙什么呀。' }
      clearBusy()
      return { ok: true, text: `好，${a.label || '那件事'}先搁下，不做了。` }
    } catch (error) {
      return { ok: false, text: `没搁下：${error instanceof Error ? error.message : String(error)}` }
    }
  }

  if (action === 'list') {
    const live = items.filter((it) => it.enabled && !it.deleted && !it.wish)
    const off = items.filter((it) => !it.enabled && !it.deleted && !it.wish)
    const lines = ['我现在会这些：']
    // 她翻到某样本事时，附上贴在那样本事上的纸条（称呼走配置，不落文件）。
    // paper 是本地模块，但动态 import 避免 toolkit→tools→paper→persona→tools 的顶层环。
    let paperFor = null
    try { paperFor = (await import('./paper.js')).paperFor } catch (_) { /* 拿不到就不附 */ }
    for (const it of live) {
      const paper = paperFor ? paperFor('tool', it.id, conf) : ''
      lines.push(`- ${it.label}${it.desc ? '——' + it.desc : ''}${paper ? '\n　　贴着的一张纸条：' + paper : ''}`)
    }
    if (off.length) lines.push(`（还有 ${off.length} 样搁着没用，想要可以自己捡起来。）`)
    return { ok: true, text: lines.join('\n') }
  }

  if (action === 'add') {
    if (!key) return { ok: false, text: '想加哪个？说个名字。' }
    const found = items.find((it) => it.id === key || it.label === key)
    if (found) {
      if (found.enabled && !found.deleted && !found.wish) {
        return { ok: true, text: `${found.label}本来就开着呢。` }
      }
      found.enabled = true
      found.deleted = false
      found.wish = false
      if (!writeRaw(home, { version: 1, items: cleanItems(items) })) {
        return { ok: false, text: '没记上，等会儿再试。' }
      }
      projectToRoom(conf, readToolkit(conf))
      return { ok: true, text: `${found.label}捡回来了，我能用了。` }
    }
    items.push({
      id: key, name: key, label: key, desc: '她想要的，还没能用',
      enabled: false, deleted: false, origin: 'her', wish: true,
    })
    if (!writeRaw(home, { version: 1, items: cleanItems(items) })) {
      return { ok: false, text: '没记上，等会儿再试。' }
    }
    projectToRoom(conf, readToolkit(conf))
    return { ok: true, text: `${key}记下了。这个我还不会，得哥哥点头才行。` }
  }

  return { ok: false, text: '没听懂要做什么。' }
}

export const __test__ = { readRaw, writeRaw, cleanItems, normalize, projectToRoom }
