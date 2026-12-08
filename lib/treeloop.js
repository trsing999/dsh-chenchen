/**
 * 窗台那棵树，谁在管：插件自己。
 *
 * 以前是 `tree_view.py --loop 20` 一个死循环重画，页面每 20 秒 reload 一次。
 * 但「画出来」和「能浇能剪」是两件事：静态 html 里放按钮点不出结果，浏览器不许它写盘。
 * 所以改成 `tree_view.py --serve`——一个小服务同时端页面和接口，
 * 页面上那两个按钮（浇一次 / 剪一次）就是打到它的；点完它自己调 小树.py、自己重画。
 *
 * 插件加载时把它挂上，插件停它就停；已经有一个（主人从互动菜单起的）就认它，不重复起。
 * 只有一个实例：两个进程抢同一个端口，后起的只会报错。
 */

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome, roomRoot } from './tools.js'

/** 那张画在哪：房间窗台上，跟本子并排。 */
export const TREE_PAGE_REL = join('窗台', '小树.html')

/** 本机小服务的端口：页面上那两个按钮（浇水/修剪）打到这儿来。 */
export const TREE_PORT = 17872

/** 生成了就停在这儿等被看见。 */
const MAX_RETRY = 3
const RETRY_MS = 30000

let kid = null
let stopped = false
let tried = 0
let lastConf = null
let lastInterval = 20

export function treePageOf(conf) {
  return join(roomRoot(conf), TREE_PAGE_REL)
}

/** 服务是不是已经在跑了（主人可能从互动菜单起过一个）。有空隙也别再起第二个。 */
function serveAlive(conf) {
  try {
    const p = join(dshHome(), 'report', 'tree-serve.pid')
    if (!existsSync(p)) return 0
    const pid = parseInt(readFileSync(p, 'utf8').trim(), 10)
    if (!pid) return 0
    process.kill(pid, 0)
    return pid
  } catch {
    return 0
  }
}

function spawnOnce(conf, interval) {
  const script = join(conf.toolsDir, 'tree_view.py')
  if (!existsSync(script)) return { ok: false, why: `没找到 ${script}` }
  const page = treePageOf(conf)

  // 已经有一个在端页面了：直接认它，别起第二个（两个进程抢同一个端口，后起的只会报错）。
  const live = serveAlive(conf)
  if (live) return { ok: true, already: true, serving: live, port: TREE_PORT, page }

  // 上次 --detach 起的那个可能还活着：两个进程写同一个文件会一页一页地互相覆盖。
  try {
    execFileSync(conf.python || 'python', [script, '--stop'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 8000,
    })
  } catch {
    /* 本来就没有残留，--stop 报错不用管 */
  }

  let child
  try {
    child = spawn(conf.python || 'python',
      [script, '--serve', '--port', String(TREE_PORT), '--out', page], {
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        CHENCHEN_TREE_PORT: String(TREE_PORT),
        // 脚本按这个推房间，免得 DSH_HOME 和 ~/.dsh 对不上时画到别处去
        CHENCHEN_ROOM: roomRoot(conf),
      },
    })
  } catch (error) {
    return { ok: false, why: (error && error.message) || String(error) }
  }

  kid = child
  tried += 1
  child.on('error', () => {
    if (kid === child) kid = null
  })
  child.on('exit', () => {
    if (kid !== child) return
    kid = null
    // python 半路退了（没装、脚本坏了、被杀）：隔 30 秒再试，最多三次，不无限起。
    if (stopped || tried >= MAX_RETRY) return
    const timer = setTimeout(() => {
      if (!stopped && !kid && lastConf) spawnOnce(lastConf, lastInterval)
    }, RETRY_MS)
    if (typeof timer.unref === 'function') timer.unref()
  })

  return { ok: true, pid: child.pid, port: TREE_PORT, page }
}

/** 挂着。已经在跑就直接回话，不再起第二个。 */
export function startTreeLoop(conf, interval = 20) {
  lastConf = conf
  lastInterval = interval
  stopped = false
  if (kid) return { ok: true, already: true, pid: kid.pid, page: treePageOf(conf) }
  tried = 0
  return spawnOnce(conf, interval)
}

/** 撤了。插件卸载、进程退出时调用。 */
export function stopTreeLoop() {
  stopped = true
  const child = kid
  kid = null
  if (!child) return { ok: true, why: '本来就没在画' }
  try {
    child.kill()
    return { ok: true }
  } catch (error) {
    return { ok: false, why: (error && error.message) || String(error) }
  }
}

export function treeLoopState() {
  return { running: Boolean(kid), pid: kid ? kid.pid : 0, tried, stopped }
}

process.once('exit', () => {
  try {
    stopTreeLoop()
  } catch {
    /* 退出路上别再抛 */
  }
})

export const __test__ = { MAX_RETRY, RETRY_MS }
