/**
 * 窗外的后台值守：到时段边界自动换一次「早/午/晚/夜」，并把状态落盘。
 *
 * 为什么要有它：以前 window 是被动的——她调用时才算一次，没有定时器，
 * 面板上也无从知道现在是什么时段。现在每分钟看一眼（TICK_MS=60_000，很轻，纯本地），
 * 到点切段就写 ~/.dsh/chenchen.window.json 的 band 字段并记日志，
 * 面板和工具读同一份，不会各说各话。
 *
 * 日出日落跟着天气一起缓存（30 分钟刷新），拿不到就退回固定钟点。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome } from './tools.js'
import { bandAt, dayBounds, nextBandAt } from './windowtime.js'

const STATE = 'chenchen.window.json'
const LOG = 'chenchen.window.log'
const TICK_MS = 60_000 // 一分钟看一次足够——时段以小时计，不必更密

const stamp = () => {
  const d = new Date()
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function statePath(home) {
  return join(home, STATE)
}

export function readWindowState(home = dshHome()) {
  const base = { band: '', bandAt: '', date: '' }
  try {
    const raw = JSON.parse(readFileSync(statePath(home), 'utf8').replace(/^\uFEFF/u, ''))
    return {
      band: typeof raw.band === 'string' ? raw.band : '',
      bandAt: typeof raw.bandAt === 'string' ? raw.bandAt : '',
      date: typeof raw.date === 'string' ? raw.date : '',
    }
  } catch {
    return base
  }
}

export function writeWindowState(next, home = dshHome()) {
  try {
    const file = statePath(home)
    if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true })
    const old = (() => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } })()
    const merged = { ...old, ...next }
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

function log(home, line) {
  try {
    const file = join(home, LOG)
    if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${stamp()}  ${line}\n`, 'utf8')
  } catch {
    /* 日志写不了不影响时段 */
  }
}

/** 跑一次：算出当前时段，变了就写盘 + 记日志。纯逻辑，导出给测试。 */
export function tickOnce(home, now = new Date()) {
  let bounds = null
  try {
    const raw = JSON.parse(readFileSync(statePath(home), 'utf8').replace(/^\uFEFF/u, ''))
    bounds = dayBounds(raw.weather)
  } catch {
    /* 没有天气缓存，退回钟点 */
  }
  const band = bandAt(now, bounds)
  const state = readWindowState(home)
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  if (state.band === band && state.date === date) return { changed: false, band }
  writeWindowState({ band, bandAt: stamp(), date }, home)
  log(home, `窗外切到「${band}」${bounds ? '（按真实日出日落）' : '（没天文数据，按钟点兜底）'}`)
  return { changed: true, band }
}

/** 挂定时器。用固定 tick 而不是 setTimeout 排下一次：天气缓存更新会改日出日落，重排反而容易错。 */
export function installWindowWatch(ctx, conf, options = {}) {
  const home = dshHome()
  const tickMs = Number.isFinite(options.tickMs) ? options.tickMs : TICK_MS
  let busy = false
  const tick = () => {
    if (busy) return
    busy = true
    try {
      tickOnce(home, new Date())
    } catch (error) {
      log(home, `值守出错：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      busy = false
    }
  }
  tick() // 装上就先定一次，不等一分钟
  const timer = setInterval(tick, tickMs)
  timer.unref?.()
  const dispose = () => { clearInterval(timer) }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: window watch')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}

export const __test__ = { readWindowState, writeWindowState, tickOnce, statePath, log }
