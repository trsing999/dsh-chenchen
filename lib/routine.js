/**
 * 她的作息：面板「作息」页的单一真相源。
 *
 * 存两处，界面上只改一处：
 *   ~/.dsh/chenchen.persona.json  → proactive.quietHours（夜里静默，谁推送都拦）
 *   ~/.dsh/chenchen.json          → wakeTime（什么都不按时，早上几点被叫醒）
 * 顺带把人设 body 里那行「作息：……」改成新时间，她自己说的也跟着变。
 *
 * 不新建第三份配置，避免三处打架。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'
import { readPersona, writePersona } from './persona.js'

const MAIN_FILE = 'chenchen.json'
export const DEFAULT_SLEEP = '23:10'
export const DEFAULT_WAKE = '08:00'

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const valid = (s) => typeof s === 'string' && CLOCK.test(s.trim()) ? s.trim() : ''

function mainPath(home) {
  return join(home, MAIN_FILE)
}

function readMain(home) {
  try {
    const file = mainPath(home)
    if (!existsSync(file)) return {}
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function writeMain(home, next) {
  try {
    const file = mainPath(home)
    const dir = join(home)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 把 body 里那行「作息：」替换掉；没有就补一行。只动这一行，别的一个字不碰。 */
function withRoutineLine(body, sleepAt, wakeAt) {
  const line = `- 作息：晚上 ${sleepAt} 睡下，早上 ${wakeAt} 左右醒；夜里那段时间不主动发消息（哥哥先找除外）。下午两三点容易犯困，会歇一会儿。`
  const text = typeof body === 'string' ? body : ''
  const re = /^- 作息：.*$/mu
  return re.test(text) ? text.replace(re, line) : `${text.trimEnd()}\n${line}`
}

/** 面板读到的作息。 */
export function readRoutine(home = dshHome()) {
  const p = readPersona(home)
  const spans = Array.isArray(p.proactive?.quietHours) ? p.proactive.quietHours : []
  const span = spans[0] || `${DEFAULT_SLEEP}-${DEFAULT_WAKE}`
  const [from, to] = String(span).split('-')
  const main = readMain(home)
  const sleepAt = valid(from) || DEFAULT_SLEEP
  const wakeAt = valid(main.wakeTime) || valid(to) || DEFAULT_WAKE
  return {
    ok: true,
    sleepAt,
    wakeAt,
    quietHours: [`${sleepAt}-${wakeAt}`],
    timeZone: main.timeZone || '',
  }
}

/** 面板保存：写人设静默时段 + 主配置起床时间 + 人设里的作息那行。返回最新视图。 */
export function writeRoutine(payload, home = dshHome()) {
  const sleepAt = valid(payload && payload.sleepAt) || DEFAULT_SLEEP
  const wakeAt = valid(payload && payload.wakeAt) || DEFAULT_WAKE
  const p = readPersona(home)
  writePersona({
    body: withRoutineLine(p.body, sleepAt, wakeAt),
    proactive: { ...p.proactive, quietHours: [`${sleepAt}-${wakeAt}`] },
  }, home)
  const main = readMain(home)
  main.wakeTime = wakeAt
  writeMain(home, main)
  return readRoutine(home)
}

export const __test__ = { valid, withRoutineLine, readMain, writeMain }
