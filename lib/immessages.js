/**
 * IM 发送消息记录：面板 QQ 栏能看到「发出去的话」。
 *
 * 网关把话送进 say 端点时，正文带来源前缀
 *   （QQ来信）主人：…   （QQ桥在这个会话里回话）
 * 这里按前缀认出 QQ，把「主人发出去的原话」落盘，面板读出来给人看。
 * 旧记录里非 QQ 的来源前缀不再当新通道处理。
 *
 * 只记发出的话，不记她的回复——回复属于会话，不在「发送的消息」这个栏目里。
 * 文件放在 ~/.dsh 根，跟其它痕迹一起，重开走 renew.js 的 logs scope 清掉。
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'

const FILE = 'chenchen.im.messages.json'
const MAX_KEEP = 300 // 每个通道最多留多少条，避免无限长

function filePath() {
  return join(dshHome(), FILE)
}

function readAll() {
  try {
    if (!existsSync(filePath())) return {}
    const j = JSON.parse(readFileSync(filePath(), 'utf8').replace(/^\uFEFF/u, ''))
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
  } catch {
    return {}
  }
}

function writeAll(j) {
  writeFileSync(filePath(), JSON.stringify(j, null, 2) + '\n', 'utf8')
}

/** 从网关正文里认出来源通道；认不出返回 null。 */
export function kindOf(text) {
  const s = String(text || '')
  if (s.includes('（QQ来信）')) return 'qq'
  return null
}

/** 把 QQ 桥加的来源前缀 / 回话标记剥掉，只留主人真正打的那句。 */
function cleanText(text) {
  let s = String(text || '')
  s = s.replace(/^（QQ来信）\s*主人：\s*/u, '')
  s = s.replace(/\n?（QQ桥在这个会话里回话）\s*$/u, '')
  return s.trim()
}

/** say 端点递话成功后调用：记一条「发出去的话」。kind 认不出就不记。 */
export function appendImMessage(text, at = new Date()) {
  const kind = kindOf(text)
  if (!kind) return null
  const entry = {
    at: at.toISOString(),
    text: cleanText(text),
  }
  const all = readAll()
  const list = Array.isArray(all[kind]) ? all[kind] : []
  list.push(entry)
  all[kind] = list.slice(-MAX_KEEP)
  try {
    writeAll(all)
  } catch {
    /* 记录失败不影响递话本身 */
  }
  return { kind, ...entry }
}

/** 面板读取：给某个通道的最近若干条（新在后，原样返回）。 */
export function readImMessages(kind, limit = 60) {
  const all = readAll()
  const list = Array.isArray(all[kind]) ? all[kind] : []
  const n = Math.max(0, Math.min(300, Number(limit) || 60))
  return list.slice(-n)
}

export const __test__ = { kindOf, cleanText, filePath, readAll }
