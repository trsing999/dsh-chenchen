/**
 * 记忆推送：她隔一阵自己「想起来」一句。
 *
 * 和常驻提示词分两路：约定/称呼/边界一直在；偏好/近况/经历从这里偶尔冒出来。
 * 判定与提示词共用 memorysection.tailCandidates —— 同一套分数，两个出口。
 * 一天最多一次，两次之间至少六小时；她不在线就留着，不强制补。
 */

import { readState, writeState } from './memory.js'
import { tailCandidates } from './memorysection.js'
import { readPushConfig } from './push.js'
const GAP_MS = 6 * 3600000

export function recallDue(conf, now, timeZone, formatLocalTime) {
  try {
    const pushConf = readPushConfig(conf)
    if (pushConf.memory === false) return null
    // 一天想起来几次由面板那个数字框定（默认仍是原来的一次）；0 = 关掉。
    const cap = pushConf.caps.memory
    if (!cap) return null
    const state = readState()
    const day = String(formatLocalTime(now, timeZone) || '').slice(0, 10)
    if (state.lastRecallDay === day && (Number(state.recallCount) || 1) >= cap) return null
    const last = Date.parse(state.lastRecallAt || '')
    if (Number.isFinite(last) && now.getTime() - last < GAP_MS) return null

    const list = tailCandidates(now.getTime())
    if (!list.length) return null
    const pick = list.find(({ fact }) => fact.id !== state.lastRecallId) || list[0]
    const content = String(pick.fact.content || '').replace(/\s+/gu, ' ').slice(0, 80)
    if (!content) return null
    return {
      id: pick.fact.id,
      // 原话一起带回：联想层用它锁定「想起的是这条」，不另挑一句。
      content,
      // 原话加引号：content 里带着他的「我」，不引起来就会被读成她自己说的。
      // 称呼走 {{partner}}，换称呼后这句也跟着变。
      text: `（忽然想起{{partner}}说过「${content}」。）`,
    }
  } catch {
    return null
  }
}

export function markRecall(id, now, timeZone, formatLocalTime) {
  try {
    const state = readState()
    const day = typeof formatLocalTime === 'function'
      ? String(formatLocalTime(now, timeZone) || '').slice(0, 10)
      : new Date(now).toLocaleDateString('sv-SE')
    return writeState({
      ...state,
      lastRecallId: String(id || ''),
      lastRecallAt: new Date(now).toISOString(),
      lastRecallDay: day,
      recallCount: state.lastRecallDay === day ? (Number(state.recallCount) || 1) + 1 : 1,
    })
  } catch {
    return false
  }
}
