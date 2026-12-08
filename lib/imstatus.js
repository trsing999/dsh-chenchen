/**
 * QQ 直连桥的连接开关后端。
 *
 * 2026-12-08：微信通路已删除，这里只留 QQ。
 * QQ 走 qq_direct.py（botpy 官方 SDK，WebSocket 常驻），没有 /health 端点，
 * 靠桥自己写的 PID 文件 + 凭据文件判断连接状态。
 *   - status：进程活着且凭据在，才算连上。
 *   - connect：spawn 脚本把桥拉起来。不写任何开机启动项、不做守护常驻，
 *     进程 detached + unref，宿主退出它就是孤儿，重启机器后不会自己回来。
 *   - disconnect：结束桥进程，不碰其它程序。
 *
 * 旧日志一个字都不读、不回放。
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadConfig, dshHome } from './tools.js'

const STATE_FILE = 'chenchen.im.status.json'
const BRIDGES = {
  qq: { label: 'QQ', script: 'qq_direct.py', direct: true },
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 直连桥是否活着：读桥自己写的 PID 文件，用 process.kill(pid, 0) 探活。
 * 不依赖 PowerShell 命令行查询（转义脆弱），也不认端口（它没有 /health）。
 */
function bridgePids() {
  try {
    const pid = Number(readFileSync(join(dshHome(), 'qq_direct.pid'), 'utf8').trim())
    if (!Number.isInteger(pid) || pid <= 0) return []
    process.kill(pid, 0) // 活着不抛错；死了抛 ESRCH
    return [pid]
  } catch {
    return []
  }
}

/** 从配置的 python 路径推出 pythonw（无窗口，适合常驻桥）。 */
function pythonwOf(py) {
  const p = String(py || 'python')
  if (/pythonw(\.exe)?$/i.test(p)) return p
  if (/python\.exe$/i.test(p)) return p.replace(/python\.exe$/i, 'pythonw.exe')
  if (/[\\/]python$/i.test(p)) return p.replace(/python$/i, 'pythonw.exe')
  return 'pythonw'
}

function statePath() {
  return join(dshHome(), STATE_FILE)
}

function readOwned() {
  try {
    const j = JSON.parse(readFileSync(statePath(), 'utf8').replace(/^\uFEFF/u, ''))
    return j && typeof j === 'object' ? j : {}
  } catch {
    return {}
  }
}

function writeOwned(next) {
  try {
    writeFileSync(statePath(), JSON.stringify(next, null, 2) + '\n', 'utf8')
  } catch {
    /* 记不住就记不住，不影响开关本身 */
  }
}

/** 探测 QQ 直连桥：进程活着 + 凭据在，才算连上。 */
async function probe(kind) {
  const b = BRIDGES[kind]
  if (!b) return { connected: false, busy: false }
  if (b.direct) {
    const bound = existsSync(join(dshHome(), 'qq_direct.json'))
    const alive = bridgePids().length > 0
    return { connected: bound && alive, busy: false }
  }
  return { connected: false, busy: false }
}

/** 面板视图：QQ 的真实状态。 */
export async function imView() {
  const qq = await probe('qq')
  return {
    ok: true,
    platforms: {
      qq: { label: BRIDGES.qq.label, ...qq },
    },
  }
}

/**
 * 拉起 QQ 直连桥。detached 让它在宿主退出后继续把这一轮回完；
 * unref 让插件不等它。PID 记进状态文件，供 disconnect 精确结束。
 */
export async function connectBridge(kind, conf = {}) {
  const b = BRIDGES[kind]
  if (!b) return { ok: false, error: '没有这个通道' }
  const current = await probe(kind)
  if (current.connected) return { ok: true, already: true, label: b.label }

  const cfg = loadConfig(conf)
  if (!existsSync(join(dshHome(), 'qq_direct.json'))) {
    return { ok: false, error: '还没绑定 QQ：先扫码绑定（qq_direct.json 不在）' }
  }
  const candidates = [
    join(cfg.toolsDir, b.script),
    join(dirname(dirname(cfg.toolsDir)), 'tools', b.script),
  ]
  const script = candidates.find((p) => existsSync(p))
  if (!script) return { ok: false, error: `脚本不在：${b.script}` }
  try {
    const child = spawn(pythonwOf(cfg.python), [script], {
      cwd: dirname(dirname(script)),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref?.()
    const owned = readOwned()
    owned[kind] = { pid: child.pid, at: new Date().toISOString() }
    writeOwned(owned)
    for (let i = 0; i < 20; i += 1) {
      await sleep(250)
      if (bridgePids().length > 0) return { ok: true, label: b.label }
    }
    return { ok: false, error: '桥起了但还没上线，看 qq_direct.log' }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * 断开 QQ 直连桥：按 PID 文件找到真实进程结束掉。
 */
export async function disconnectBridge(kind) {
  const b = BRIDGES[kind]
  if (!b) return { ok: false, error: '没有这个通道' }
  const pids = bridgePids()
  if (!pids.length) return { ok: false, error: '桥没在跑' }
  try {
    for (const pid of pids) {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        detached: true, stdio: 'ignore', windowsHide: true,
      }).unref?.()
    }
    const owned = readOwned()
    delete owned[kind]
    writeOwned(owned)
    await sleep(400)
    const now = await probe(kind)
    return { ok: true, label: b.label, stillConnected: now.connected }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export const __test__ = { BRIDGES, probe, readOwned, writeOwned }
