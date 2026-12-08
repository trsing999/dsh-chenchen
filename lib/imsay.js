/**
 * IM 递话桥：给 QQ 直连桥用的本机 say 端点。
 *
 * 原来的 dsh-world 插件和 bridge.json 都没了，soulmate 的
 * /dsh-soulmate/api/say 又没挂进当前 DSH。但我们的面板路由是活的，
 * 所以把「把话送进她的家会话」这件事搬到我们自己的插件里，完全可控。
 *
 * 分工（关键，别搞混）：
 *   - 这个模块只负责【送进去】：POST {text} → 找到她的家 agent → steer/followup。
 *   - 【捞回她的回复】由 qq_direct.py 读会话 jsonl.zstd 完成，跟这里无关。
 *
 * origin 端口每次 DSH 重启会变，所以插件挂上 webServer 时自动把当前端口写进
 * ~/.dsh/chenchen.say.json；桥通过 local_http.bridge_info() 读它，不写死端口。
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'
import { readLifeState } from './life.js'
import { findHomeAgent, deliverToAgent } from './wake.js'
import { herRef } from './name.js'

const SAY_FILE = 'chenchen.say.json'
export const SAY_PATH = '/dsh-chenchen/room-view/api/say'

export function sayBridgeFile() {
  return join(dshHome(), SAY_FILE)
}

/** 读递话桥配置；没写过就返回空 token（本机回环，空 token 时不校验）。 */
export function readSayBridge() {
  try {
    const j = JSON.parse(readFileSync(sayBridgeFile(), 'utf8').replace(/^\uFEFF/u, ''))
    return {
      origin: String(j.origin || ''),
      token: String(j.token || ''),
      sayPath: String(j.sayPath || SAY_PATH),
    }
  } catch {
    return { origin: '', token: '', sayPath: SAY_PATH }
  }
}

/**
 * 插件挂上 webServer 时写一次：刷新 origin，token 沿用（换了会让在跑的桥全部失效）。
 * 返回写进去的配置；写不了返回 null（不影响面板）。
 */
export function writeSayBridge(port) {
  const prev = readSayBridge()
  const bridge = {
    origin: `http://127.0.0.1:${Number(port) || 0}`,
    token: prev.token || randomUUID().replace(/-/g, ''),
    sayPath: SAY_PATH,
  }
  try {
    writeFileSync(sayBridgeFile(), `${JSON.stringify(bridge, null, 2)}\n`, 'utf8')
    return bridge
  } catch {
    return null
  }
}

/**
 * say 端点的一次递话。token 来自请求头 x-dsh-world-token（和老桥同款）。
 * 返回 { ok, delivered, how, error }。
 */
export async function sayIntoHome(ctx, conf, text, token) {
  if (!text || typeof text !== 'string') return { ok: false, error: '没给 text' }
  const expected = readSayBridge().token
  if (expected && String(token || '') !== expected) return { ok: false, error: '令牌不对' }
  let state
  try {
    state = readLifeState(conf)
  } catch {
    state = undefined
  }
  const agent = findHomeAgent(ctx, conf, state)
  if (!agent) return { ok: false, error: `${herRef(conf)}的会话没在线` }
  const result = await deliverToAgent(ctx, agent, text)
  return {
    ok: Boolean(result && result.ok),
    delivered: Boolean(result && result.ok),
    how: result && result.how ? result.how : '',
  }
}

export const __test__ = { SAY_FILE, readSayBridge, writeSayBridge, sayIntoHome }
