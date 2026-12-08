/**
 * B站链路（借鉴 soulmate 的 soulmate-bili，接到我们自己的工具链上）。
 *
 * 我们的 B 站是「她自己用 bili_look.py 去看」，不是后台代看。所以这里只接住
 * 「看完之后」那一段，做成三件事：
 *   1. 理解沉淀：她看完一条，用 note 写进 B站/看过的.md 的一条 takeaway。
 *      这里负责把那种笔记解析成结构化条目（bvid / worth / date / 想说那句）。
 *   2. 受控分享：借鉴 soulmate 的 SHARE_LIMITS——worth 不够不分享、7 天同 BV 去重、
 *      每天至多 N 次、两次之间要有冷却。够格才把那条 takeaway 变成一句她自己的话。
 *   3. 递话文本：只把她**真的写下来**的「想说」那句原样递出去，不编、不无中生有、
 *      不提「后台刷到」「worthScore」这类后台参数。
 *
 * 所有内容来自她房间里的文件；读不到、格式不对就安静跳过，绝不让插件起不来。
 */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome, roomRoot } from './tools.js'

const DIGEST = 'B站/看过的.md'
const STATE = 'chenchen.bili.share.json'

// 借鉴 soulmate SHARE_LIMITS：门槛、去重窗口、每日上限、冷却。
export const SHARE_LIMITS = Object.freeze({
  minWorth: 13,        // worthScore < 13 不值得主动说
  perBvidCooldownMs: 7 * 24 * 3600 * 1000,
  minGapMs: 120 * 60 * 1000,   // 两次主动分享至少隔 2 小时
  maxPerDay: 2,
})

const nowIso = () => new Date().toISOString()
const todayKey = () => nowIso().slice(0, 10)

function digestPath(conf = {}) {
  // 房间根目录统一走 roomRoot(conf)，和 note / 面板一致，避免深深世界拿到琛琛的家底。
  return join(roomRoot(conf), ...DIGEST.split('/'))
}

function statePath() {
  return join(dshHome(), STATE)
}

/**
 * 她的 B站笔记最近有没有被写过。
 * 「刚看到的」才算新鲜素材——两条星期前的笔记也能分享，但那不该成为提前开口的理由，
 * 否则她天天拿旧账本来找你说话。
 */
export function digestFresh(conf = {}, now = Date.now(), withinMs = 2 * 3600_000) {
  try {
    const s = statSync(digestPath(conf))
    return now - s.mtimeMs <= withinMs
  } catch {
    return false
  }
}

function readState() {
  const base = { lastAt: '', todayKey: todayKey(), todayCount: 0, shared: [] }
  try {
    if (!existsSync(statePath())) return base
    const j = JSON.parse(readFileSync(statePath(), 'utf8').replace(/^\uFEFF/u, ''))
    const shared = Array.isArray(j.shared) ? j.shared.filter((x) => x && typeof x === 'object') : []
    return {
      lastAt: typeof j.lastAt === 'string' ? j.lastAt : '',
      todayKey: typeof j.todayKey === 'string' ? j.todayKey : todayKey(),
      todayCount: Number.isFinite(Number(j.todayCount)) ? Number(j.todayCount) : 0,
      shared,
    }
  } catch {
    return base
  }
}

function writeState(next) {
  try {
    writeFileSync(statePath(), JSON.stringify(next, null, 2) + '\n', 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 递话前净化「想说」那句，让它读起来是她自己当下的念头，而不是外部塞进来的台词。
 * 去掉的东西：
 *   1. （括号动作旁白）——那是舞台提示，不是心里话；她会当成"别人写的台词"。
 *   2. "想起你那天写的 / 你之前说过 / 想起那天"这类虚假记忆句——她没经历过，
 *      递过去会被当场戳穿"哪来的那天"。整句删掉，不保留半句。
 * 净化后没剩东西 → 返回空串，这条就不递。
 */
export function cleanSay(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw
  // 括号动作旁白：（……）/（……）整段去掉（含中文全角与半角）
  text = text.replace(/[（(][^）)]*[）)]/g, ' ')
  // 虚假记忆/外部来源的整句：以句末标点为界，含这些短语的整句删掉
  const BAD = /想起你|想起那天|你(那天|之前|刚才|上次|说过|写的|提到)|你写的|你之前|那天写的|你教(我|的)|像你(说的|写的)/
  text = text.split(/(?<=[。！？!?；;])/).map((s) => (BAD.test(s) ? '' : s)).join('')
  // 清掉多余空白与行首旁白残留
  text = text.replace(/[\t ]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return text
}

/**
 * 解析「看过的.md」里的一条条 takeaway。约定她按这个格式写（bili_note 工具的说明里也这么写）：
 *
 *   ## BV1xxxx —— 标题
 *   worth: 14
 *   想说：那帧被逼到墙角还在笑，我看着有点心疼。
 *
 * `想说` 那行就是会递出去的话（可带多句，直到下一个 ## 或文件末尾）。
 * 兼容更松的写法：没有 worth 时按 0 算（不会够格分享）。
 */
export function parseDigest(text) {
  const out = []
  if (typeof text !== 'string' || !text.trim()) return out
  const blocks = text.split(/^##\s+/mu).slice(1)
  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    const head = (lines.shift() || '').trim()
    const bv = head.match(/BV[0-9A-Za-z]{10}/)?.[0] || ''
    // 按实际匹配到的 bvid 切片取标题，别再用写死长度的正则——格式怪时才不会吃错字。
    const title = bv
      ? head.slice(head.indexOf(bv) + bv.length).replace(/^\s*(?:[—–-]+\s*)?/u, '').trim()
      : head.trim()
    const worthMatch = block.match(/^worth:\s*(\d+)\s*$/mu)
    const worth = worthMatch ? Number(worthMatch[1]) : 0
    const sayMatch = block.match(/^想说[：:]\s*([\s\S]*?)(?=^\s*$|^\S|$)/mu)
    const rawSay = sayMatch ? sayMatch[1].trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join('\n') : ''
    // 递出去前先净化：去括号旁白、去虚假记忆句，别让她一眼看出是外部塞的台词
    const say = cleanSay(rawSay)
    if (!say) continue
    out.push({ bvid: bv, title, worth: Number.isFinite(worth) ? worth : 0, say })
  }
  return out
}

/** 读她写下的 takeaway 列表。 */
export function readDigest(conf = {}) {
  const file = digestPath(conf)
  if (!existsSync(file)) return []
  try {
    return parseDigest(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
}

/** 该不该分享某条。纯函数，方便单测。 */
export function eligible(entry, state, now = Date.now(), limits = SHARE_LIMITS) {
  if (!entry || !entry.say) return { ok: false, why: '没有「想说」那句' }
  if (!Number.isFinite(entry.worth) || entry.worth < limits.minWorth) {
    return { ok: false, why: `worth ${entry.worth} < ${limits.minWorth}` }
  }
  const today = todayKey()
  const count = state.todayKey === today ? state.todayCount : 0
  if (count >= limits.maxPerDay) return { ok: false, why: `今天已经 ${count} 次` }
  const since = Date.parse(state.lastAt)
  if (Number.isFinite(since) && now - since < limits.minGapMs) {
    return { ok: false, why: '离上次太近' }
  }
  if (entry.bvid && (state.shared || []).some((s) => s.bvid === entry.bvid && now - Date.parse(s.at || 0) < limits.perBvidCooldownMs)) {
    return { ok: false, why: '这条 7 天内说过' }
  }
  return { ok: true, why: '够格' }
}

/**
 * 从她的笔记里挑一条够格、还没说过的 takeaway。
 * 只返回她写下的原话（say），派谁去说、怎么说由调用方（proactive 的递话通道）决定。
 */
export function pickShare(conf = {}, now = Date.now()) {
  const state = readState()
  const entries = readDigest(conf)
  for (const entry of entries) {
    if (eligible(entry, state, now).ok) return { ok: true, entry }
  }
  return { ok: false, why: '没有够格又没说过的' }
}

/** 标记一条已分享（成功递出去之后才调）。 */
export function markShared(entry) {
  const state = readState()
  const next = {
    lastAt: nowIso(),
    todayKey: todayKey(),
    todayCount: (state.todayKey === todayKey() ? state.todayCount : 0) + 1,
    shared: [...(state.shared || []), { bvid: entry.bvid || '', at: nowIso() }]
      .filter((s) => Date.now() - Date.parse(s.at || 0) < SHARE_LIMITS.perBvidCooldownMs * 2)
      .slice(-100),
  }
  return writeState(next)
}

export const __test__ = { parseDigest, eligible, SHARE_LIMITS, readDigest, pickShare, digestFresh }
