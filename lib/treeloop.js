/**
 * 窗台那棵树，谁在画：插件自己。
 *
 * 以前的做法是主人敲一句 `python tree_view.py --detach --loop 20` 起一个后台进程：
 * 会话一收，进程被连带收掉；隔天打开页面，看见的还是前天那张图。
 * 现在插件加载时自己把生成器挂上，插件停它就停——
 * 不用谁记得起来，也不会有「没人管但还挂着」的僵尸进程。
 *
 * 只有一个实例：重复调用返回同一个孩子，不会两个进程抢着写同一个文件。
 */

import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { roomRoot } from './tools.js'

/** 那张画在哪：房间窗台上，跟本子并排。 */
export const TREE_PAGE_REL = join('窗台', '小树.html')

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

function spawnOnce(conf, interval) {
  const script = join(conf.toolsDir, 'tree_view.py')
  if (!existsSync(script)) return { ok: false, why: `没找到 ${script}` }
  const page = treePageOf(conf)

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
    child = spawn(conf.python || 'python', [script, '--loop', String(interval), '--out', page], {
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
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

  return { ok: true, pid: child.pid, page }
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
