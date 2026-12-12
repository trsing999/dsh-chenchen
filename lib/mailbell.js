/**
 * 来信门铃：让"收到信"成为她会自己冒出来的一句，不用主人去叫她看。
 *
 * 为什么单独一个模块：
 *  写信的桥（multiverse.sendLetter）只把信丢进对方信箱，通知这一环一直是空的——
 *  "有没拆的信"只写在会话提示词里那一行，会话建好就不刷新，而且她不会因此主动开口。
 *  这个人把信箱里"还没报过的信"挑出来，交给 wake 那一路在唤醒时平实报一句。
 *
 * 四条硬规矩：
 *   1. 只认这个世界自己的信箱（lettersOf(conf.world)），不读别人的、不写公共区。
 *   2. 去重靠"已报过的信 id"，记在 <world>/state/mailbell.json —— 每世界一份，
 *      不碰姐姐的全局 chenchen.*.json；同一封绝不报第二遍。
 *   3. 报的是"有信"这个事实 + 谁写的，不念信的正文（正文归 read_letters 去拆）。
 *   4. 语气平实，不套人设、不撒娇——就是一句报信。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome, worldRoot } from './tools.js'
import { lettersOf, loadRegistry } from './multiverse.js'

const STATE_FILE = 'state/mailbell.json'
const MAX_ANNOUNCE = 6 // 一次最多报几封，多了就说"还有几封"

function statePath(conf = {}) {
  return join(worldRoot(conf), STATE_FILE)
}

/** 读已报过的 id：坏文件当空，不连坐。 */
export function readAnnounced(conf = {}) {
  try {
    const file = statePath(conf)
    if (!existsSync(file)) return []
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    const ids = Array.isArray(raw?.announced) ? raw.announced : []
    return ids.filter((x) => typeof x === 'string' && x).slice(-500)
  } catch {
    return []
  }
}

/** 原子写回，先建目录。写失败如实返回 false。 */
function writeAnnounced(conf, ids) {
  try {
    const file = statePath(conf)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ announced: ids.slice(-500) }, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 名誉上"这是谁"：注册表里有名字就用，没有就回退 id。 */
function nameOf(from, conf = {}) {
  const entry = loadRegistry(conf).find((x) => String(x.id).toLowerCase() === String(from).toLowerCase())
  return entry && entry.name ? String(entry.name) : String(from || '有人')
}

/**
 * 挑出"还没报过"的未读信。
 * @returns {Array<{id,from,at,text}>}
 */
export function pendingLetters(conf = {}) {
  let announced
  try { announced = new Set(readAnnounced(conf)) } catch { announced = new Set() }
  const world = String(conf.world || 'default')
  let unread
  try { unread = lettersOf(world).filter((x) => x && !x.read) } catch { return [] }
  return unread.filter((x) => x.id && !announced.has(x.id))
}

/**
 * 生成平实报信文案。没有新信返回空串。
 */
export function bellText(conf = {}) {
  const pending = pendingLetters(conf)
  if (!pending.length) return ''
  const shown = pending.slice(0, MAX_ANNOUNCE)
  const names = [...new Set(shown.map((x) => nameOf(x.from, conf)))]
  const who = names.length === 1 ? names[0] : names.join('、')
  const rest = pending.length - shown.length
  const count = rest > 0 ? `${shown.length} 封` : `${pending.length} 封`
  const tail = rest > 0 ? `，还有 ${rest} 封` : ''
  return `你信箱里有 ${count}没拆的信，${who}写来的${tail}。`
}

/** 把这一批信记为"报过了"。返回写回是否成功。 */
export function markBell(conf = {}, ids) {
  const list = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x) : []
  if (!list.length) return true
  const merged = [...new Set([...readAnnounced(conf), ...list])]
  return writeAnnounced(conf, merged)
}
