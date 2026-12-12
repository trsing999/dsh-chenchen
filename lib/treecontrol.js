/**
 * 长势面板的「暂停 / 删除」：让还在长的东西真能按住、真能清掉。
 *
 * 两个真相源：
 *   1. ~/.dsh/chenchen.tree-pause.json —— 哪些文件被按住了（不再算「还在长」）；
 *   2. ~/.dsh/chenchen.busy.json 的 active —— 手上正进行、到点会把文件写回来的那件事。
 *
 * 为什么删除非销账不可：重开把文件挪走/删掉了，可 busy.active 还挂着，
 * 到点 wake 用 __commit 重放，又把文件写回来——主人看到的「重开了也还会在长」就是这么来的。
 * 所以清一个东西，得连它背后那笔账一起销，还得把持续写它的后台进程停掉。
 *
 * 暂停 = 记住不算在长 + 停掉背后写入（销掉指向它的账、停小树循环）；文件本身留着。
 * 删除 = 真删文件（不进回收站，和重开 purge 一样）+ 销账 + 停后台，干净利落。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { dshHome } from './tools.js'
import { clearBusy, peekBusy } from './busy.js'
import { stopTreeLoop } from './treeloop.js'

const FILE = 'chenchen.tree-pause.json'
const fileOf = (home = dshHome()) => join(home, FILE)

/** 清单里 key 的形状：file:相对路径 / thing:账本 id。 */
export const keyOf = (kind, id) => `${kind}:${String(id || '')}`

function blank() {
  return { version: 1, items: {} }
}

/** 读暂停清单。坏文件当空，不让面板因为一份配置崩掉。 */
export function readPause(home = dshHome()) {
  try {
    const f = fileOf(home)
    if (!existsSync(f)) return blank()
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/u, ''))
    if (!j || typeof j !== 'object') return blank()
    const items = {}
    if (j.items && typeof j.items === 'object') {
      for (const [k, v] of Object.entries(j.items)) {
        if (/^(file|thing):/u.test(k) && k.length <= 320) {
          items[k] = v && typeof v === 'object' ? v : { at: v }
        }
      }
    }
    return { version: 1, items }
  } catch {
    return blank()
  }
}

function writePause(next, home = dshHome()) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const f = fileOf(home)
    const tmp = `${f}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, f)
    return true
  } catch {
    return false
  }
}

/** 所有被按住的 key —— 传给 scanRoom 用来把暂停的文件从「还在长」里摘出去。 */
export function pausedKeys(home = dshHome()) {
  return Object.keys(readPause(home).items)
}

/** 按住 / 放开一个文件。按住时顺手停掉背后写它的东西。 */
export function setFilePause(rel, paused, home = dshHome()) {
  const key = keyOf('file', rel)
  const next = readPause(home)
  if (paused) {
    next.items[key] = { at: new Date().toISOString(), rel: String(rel || '') }
    stopWriters(rel, peekBusy())
  } else {
    delete next.items[key]
  }
  if (!writePause(next, home)) return { ok: false, error: '暂停清单没写进去' }
  return { ok: true, paused: Boolean(paused), key }
}

/**
 * 停掉「还在写这个文件」的后台：
 *   - 小树那几样（窗台/小树.md、小树.json、小树.html）由 tree_view.py --serve 每 20 秒重画，停掉循环；
 *   - busy.active 的 payload 指向这个文件 —— 销账，到点的 __commit 就不会把它写回来。
 */
export function stopWriters(rel, active) {
  const relStr = String(rel || '').replace(/\\/g, '/')
  const base = basename(relStr)
  let treeStopped = false
  let busied = false
  if (/小树/u.test(relStr) || ['小树.md', '小树.json', '小树.html'].includes(base)) {
    try {
      const r = stopTreeLoop()
      treeStopped = Boolean(r && r.ok)
    } catch {
      /* 本来就没在画，无所谓 */
    }
  }
  const target = active && active.payload && active.payload.args && active.payload.args.file
  if (target && String(target).replace(/\\/g, '/') === relStr) {
    busied = clearBusy()
  }
  return { treeStopped, busied }
}

/**
 * 真删一个文件，并把它背后的账、后台一起清掉。
 *
 * 路径安全由调用方（roomview 的 drawerResolve）把关；这里只认已经定好的绝对路径。
 * 不进 .trash —— 主人要的是「真的删掉」，回收站里的旧版迟早会被她逛到。
 */
export function removeFile(absPath, rel, home = dshHome()) {
  const active = peekBusy()
  const stopped = stopWriters(rel, active)
  let removed = false
  let error = ''
  try {
    unlinkSync(absPath)
    removed = true
  } catch (e) {
    error = (e && e.code) || (e && e.message) || String(e)
  }
  // 删掉了才从暂停清单里摘掉这条，留着没用的 key 会让面板显示一个不存在的文件。
  if (removed) {
    const next = readPause(home)
    delete next.items[keyOf('file', rel)]
    writePause(next, home)
  }
  return { ok: removed, removed, rel, ...stopped, error }
}

/**
 * 销掉手上这件事的账：clearBusy 让到点的 __commit 不再落盘。
 * 进行中的活儿多数还没写出文件（note/cook 到点才写），所以这里只销账、不动文件；
 * 真要连已写出来的那半篇一起删，走 removeFile。
 */
export function removeThing(busyId, home = dshHome()) {
  const active = peekBusy()
  if (!active || active.id !== busyId) {
    return { ok: false, error: '这件事已经不在手上了' }
  }
  const next = readPause(home)
  delete next.items[keyOf('thing', busyId)]
  writePause(next, home)
  const cleared = clearBusy(home)
  return { ok: cleared, id: busyId, label: active.label || '', kind: active.kind || '' }
}

/** 进行中的事 → 面板上的一行。只给面板看的字段，不碰账本结构。 */
export function activeThing() {
  const a = peekBusy()
  if (!a) return null
  return {
    id: a.id,
    key: keyOf('thing', a.id),
    kind: a.kind || '',
    label: a.label || '做事',
    startedAt: a.startedAt || '',
    dueAt: a.dueAt || '',
    file: (a.payload && a.payload.args && a.payload.args.file) || '',
  }
}

export const __test__ = {
  FILE, fileOf, blank, readPause, writePause, pausedKeys,
  keyOf, setFilePause, stopWriters, removeFile, removeThing, activeThing,
}
