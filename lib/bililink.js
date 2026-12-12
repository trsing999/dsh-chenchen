/**
 * B站链路（借鉴 soulmate 的 soulmate-bili，接到我们自己的工具链上）。
 *
 * 2026-12-09 定调：**刷视频是她自己的事，不自动推**。所以这里只做两件事：
 *   1. 理解沉淀：她看完一条，用 note 写进 B站/看过的.md 的 takeaway。
 *      这里把那种笔记解析成结构化条目（bvid / worth / 想说那句），
 *      面板读它、联想层读它——但不再有谁拿它去主动开口。
 *   2. 刷的节奏：她用 bili_browse 去翻一趟要记时间，隔够一段才再去，
 *      免得一坐下就刷个没完。间隔面板可调，没到点只劝一句、不硬拦。
 *
 * 早先这里的「受控分享」（worth 门槛 / 7 天去重 / 每天上限）已随自动推送一起摘掉；
 * 相关状态文件 chenchen.bili.share.json 也改存刷的节奏，字段不兼容时按默认值走。
 * 所有内容来自她房间里的文件；读不到、格式不对就安静跳过，绝不让插件起不来。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { roomRoot } from './tools.js'
import { biliConfig, lastBrowseAt, markBrowsedAt } from './biliauth.js'

const DIGEST = 'B站/看过的.md'
// 刷的节奏沿用面板上那个「多久刷一次」（chenchen.bili.json 的 config.scanEveryMin，
// 5~720 分钟，默认 30），上次刷的时间也存同一份文件的 lastBrowseAt。
// 早先那套自动分享状态 chenchen.bili.share.json 不再用，留着无害。

function digestPath(conf = {}) {
  // 房间根目录统一走 roomRoot(conf)，和 note / 面板一致，避免深深世界拿到琛琛的家底。
  return join(roomRoot(conf), ...DIGEST.split('/'))
}

/**
 * 刷的节奏 = 面板上那个「多久刷一次」（config.scanEveryMin）+ 上次真刷的时间。
 * 两样都在 biliauth 管的 chenchen.bili.json 里，这里只组合、不另存一份。
 */
export function readBrowseState() {
  let everyMin = 30
  let lastAt = ''
  try {
    const cfg = biliConfig()
    if (Number.isFinite(Number(cfg.scanEveryMin))) everyMin = Math.min(720, Math.max(5, Math.round(Number(cfg.scanEveryMin))))
    lastAt = lastBrowseAt()
  } catch { /* 配置读不出来就按默认间隔、当作没刷过 */ }
  return { lastBrowseAt: lastAt, everyMin }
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

/**
 * 现在能不能去刷一趟。纯逻辑，间隔按 state.everyMin（分钟）算。
 * 返回 { ok, minLeft, everyMin }——没到点时不硬拦，调用方拿 minLeft 劝一句。
 */
export function browseVerdict(state = { lastBrowseAt: '', everyMin: 30 }, now = Date.now()) {
  const everyMin = Number.isFinite(Number(state.everyMin))
    ? Math.min(720, Math.max(5, Math.round(Number(state.everyMin))))
    : 30
  const last = Date.parse(state.lastBrowseAt)
  if (!Number.isFinite(last)) return { ok: true, minLeft: 0, everyMin }
  const elapsed = now - last
  const need = everyMin * 60_000
  if (elapsed >= need) return { ok: true, minLeft: 0, everyMin }
  return { ok: false, minLeft: Math.ceil((need - elapsed) / 60_000), everyMin }
}

/** 真刷完一趟才记时间；失败那趟不记，隔会儿还能再试。 */
export function markBrowsed(now = Date.now()) {
  try { return markBrowsedAt(now) } catch { return false }
}

/** 面板读：当前间隔 + 上次刷的时间 + 现在能不能刷。间隔本身面板已有输入框（config）。 */
export function browseView(now = Date.now()) {
  const state = readBrowseState()
  const verdict = browseVerdict(state, now)
  return { ok: true, everyMin: state.everyMin, lastBrowseAt: state.lastBrowseAt, canBrowse: verdict.ok, minLeft: verdict.minLeft }
}

export const __test__ = { parseDigest, readDigest, browseVerdict, readBrowseState }
