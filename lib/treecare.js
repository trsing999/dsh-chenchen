/**
 * 浇水 / 修剪：面板上那两个按钮真去动她的树。
 *
 * 树自己的账本在 room/窗台/小树/小树.json（种下 + 浇水 + 修剪），
 * 页在 room/窗台/小树/小树.md，画在 room/窗台/小树.html。
 * 这里只做两件事：往账本里记一笔、再让树自己把两页重写出来。
 * 不碰别的东西，也不替她说话——那句话是主人写的，原样存。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { roomRoot } from './tools.js'

export const TREE_DIR_REL = join('窗台', '小树')
export const TREE_STATE_REL = join(TREE_DIR_REL, '小树.json')
export const TREE_PAGE_REL = join('窗台', '小树.md')
export const TREE_LOOK_REL = join('窗台', '小树.html')

/** 最早能剪的次数：一株芽没什么可剪的，剪了就是拔了。 */
const PRUNE_FROM = 3

export function treePaths(conf = {}) {
  const room = roomRoot(conf)
  const dir = join(room, TREE_DIR_REL)
  return {
    room,
    dir,
    state: join(room, TREE_STATE_REL),
    page: join(room, TREE_PAGE_REL),
    look: join(room, TREE_LOOK_REL),
    script: join(dir, '小树.py'),
    view: join(conf.toolsDir || '', 'tree_view.py'),
  }
}

function dayOf(now) {
  const d = now instanceof Date ? now : new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function asList(v) {
  return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []
}

export function readTreeState(conf = {}, now = new Date()) {
  const p = treePaths(conf)
  let raw = {}
  try {
    raw = JSON.parse(readFileSync(p.state, 'utf8'))
  } catch {
    raw = {}
  }
  const water = asList(raw.浇水)
  const prunes = asList(raw.修剪)
  const planted = String(raw.种下 || '')
  let day = 1
  if (planted) {
    const t = Date.parse(planted + 'T00:00:00')
    if (Number.isFinite(t)) {
      day = Math.floor((Number(now) - t) / 86400000) + 1
      if (day < 1) day = 1
    }
  }
  return { planted, day, water, prunes, path: p.state, hasFile: existsSync(p.state) }
}

function writeState(conf, planted, water, prunes) {
  const p = treePaths(conf)
  const body = JSON.stringify({ 种下: planted, 浇水: water, 修剪: prunes }, null, 2) + '\n'
  const tmp = p.state + '.tmp'
  writeFileSync(tmp, body, 'utf8')
  renameSync(tmp, p.state)
}

/** 让树把 md 和 html 重写一遍。跑不动不算失败——账已经记上了。 */
function redraw(conf) {
  const p = treePaths(conf)
  const bins = [conf.python, process.env.DSH_PYTHON, 'python', 'py'].filter(Boolean)
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', CHENCHEN_ROOM: p.room }
  const troubles = []
  const run = (bin, script, cwd) => {
    try {
      execFileSync(bin, [script], { cwd, timeout: 20000, stdio: 'pipe', windowsHide: true, env })
      return true
    } catch (error) {
      troubles.push((error && (error.code || error.message)) || String(error))
      return false
    }
  }
  let md = false
  if (existsSync(p.script)) {
    for (const bin of bins) {
      if (run(bin, '小树.py', p.dir)) {
        md = true
        break
      }
    }
  }
  let html = false
  if (existsSync(p.view)) {
    for (const bin of bins) {
      try {
        execFileSync(bin, [p.view, '--out', p.look], {
          cwd: join(p.view, '..'),
          timeout: 20000,
          stdio: 'pipe',
          windowsHide: true,
          env,
        })
        html = true
        break
      } catch (error) {
        troubles.push((error && (error.code || error.message)) || String(error))
      }
    }
  }
  return { md, html, troubles }
}

/** 浇一次水。一天只长一次；同一天再浇只把那句话记上去。 */
export function waterTree(conf = {}, note = '', now = new Date()) {
  const p = treePaths(conf)
  if (!existsSync(p.state)) {
    return { ok: false, error: '窗台上还没有这棵树（小树.json 不在）' }
  }
  const st = readTreeState(conf, now)
  const today = dayOf(now)
  const said = String(note || '').trim()
  const last = st.water[st.water.length - 1]
  const wateredToday = Boolean(last && String(last.日子 || '') === today)

  if (wateredToday) {
    if (said) {
      const joined = [String(last.话 || '').trim(), said].filter(Boolean).join(' ')
      last.话 = joined
    }
    writeState(conf, st.planted, st.water, st.prunes)
    const r = redraw(conf)
    return {
      ok: true,
      grew: false,
      n: st.water.length,
      day: st.day,
      said: '今天已经浇过了，长不了啦。不过这句话我记在它身上了。',
      redraw: r,
    }
  }

  st.water.push({ 日子: today, 话: said })
  writeState(conf, st.planted, st.water, st.prunes)
  const r = redraw(conf)
  return {
    ok: true,
    grew: true,
    n: st.water.length,
    day: st.day,
    said: said ? '浇下去了，这句话挂在今天那片叶子上。' : '浇下去了。',
    redraw: r,
  }
}

/** 剪一次：只剪枝、不动浇水记录。一天一次，芽太小不让剪。 */
export function pruneTree(conf = {}, note = '', now = new Date()) {
  const p = treePaths(conf)
  if (!existsSync(p.state)) {
    return { ok: false, error: '窗台上还没有这棵树（小树.json 不在）' }
  }
  const st = readTreeState(conf, now)
  if (st.water.length < PRUNE_FROM) {
    return { ok: false, error: `它还只是一株芽（浇了 ${st.water.length} 次），没什么可剪的——剪了就是拔了。` }
  }
  const today = dayOf(now)
  const last = st.prunes[st.prunes.length - 1]
  if (last && String(last.日子 || '') === today) {
    return { ok: false, error: '今天已经剪过一次了，再剪就秃了。' }
  }
  st.prunes.push({ 日子: today, 话: String(note || '').trim() })
  writeState(conf, st.planted, st.water, st.prunes)
  const r = redraw(conf)
  return {
    ok: true,
    pruned: st.prunes.length,
    n: st.water.length,
    day: st.day,
    said: '剪了。往外伸的枝短了，叶子跟着往里收了收。',
    redraw: r,
  }
}

/** 面板上那行小字要的东西：到没到能浇、能剪。 */
export function treeCare(conf = {}, now = new Date()) {
  const st = readTreeState(conf, now)
  const today = dayOf(now)
  const lastWater = st.water[st.water.length - 1] || null
  const lastPrune = st.prunes[st.prunes.length - 1] || null
  const wateredToday = Boolean(lastWater && String(lastWater.日子 || '') === today)
  const prunedToday = Boolean(lastPrune && String(lastPrune.日子 || '') === today)
  const tooYoung = st.water.length < PRUNE_FROM
  return {
    ok: true,
    n: st.water.length,
    day: st.day,
    pruned: st.prunes.length,
    planted: st.planted,
    wateredToday,
    prunedToday,
    canWater: !wateredToday,
    canPrune: !tooYoung && !prunedToday,
    pruneWhy: tooYoung
      ? `浇到 ${PRUNE_FROM} 次以后才能剪（现在 ${st.water.length} 次）`
      : prunedToday ? '今天剪过了' : '',
    lastWater,
    lastPrune,
    hasFile: st.hasFile,
    page: existsSync(treePaths(conf).look),
  }
}

export const __test__ = { dayOf, PRUNE_FROM, writeState }
