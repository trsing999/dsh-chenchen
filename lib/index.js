/**
 * dsh-chenchen：琛琛的身体层。
 *
 * 把 ai-companion-dsh 里那排零成本 python 脚本包成 DSH 工具：
 *   呼吸 / 听歌 / 看屏幕 / 做梦 / 做菜 / 说话 / 读房间 / 叫停
 *
 * 它**不负责拉起常驻服务**——那些照旧独立启动（理由见 README：
 * 宿主 job object 会连带杀掉子进程，插件里起服务反而更脆）。
 *
 * 任何初始化意外都只记一条 warn，绝不把宿主拖下水。
 */

import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { defineTool } from '@deepseek-ai/dsh-tools'
import { dshHome, appendActivity, loadConfig, toolSpecs, roomRoot } from './tools.js'
import { startTreeLoop, stopTreeLoop } from './treeloop.js'
import { mountRoomView } from './roomview.js'
import { writeSayBridge } from './imsay.js'
import { installRoomDigest } from './roomdigest.js'
import { installPersonaSection } from './persona.js'
import { installProactive } from './proactive.js'
import { installWorldPrompt } from './worldprompt.js'
import { installArchive } from './archive.js'
import { installPetBubble } from './petbubble.js'
import { lifeSpecs } from './life.js'
import { installWake } from './wake.js'
import { installHomeBorn } from './homeborn.js'
import { installWindowWatch } from './windowwatch.js'
import { worldIdOfAgent } from './world.js'
import { disabledToolNames } from './toolkit.js'
import { installBusySection } from './busysection.js'
import { installPaperSection } from './paper.js'
import { installMemoryCapture } from './memory.js'
import { installIntentCapture } from './intent.js'
import { installMemorySection } from './memorysection.js'
import { installMultiverseSection, multiverseToolSpecs } from './multiverse.js'
import { installNeighbors } from './neighbor.js'

export const name = 'chenchen'

/** 加载痕迹落盘：桌面端会把宿主 stdout 收走，出问题时只能靠这个文件。 */
function note(message) {
  try {
    appendFileSync(join(dshHome(), 'chenchen.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 写不了就算了 */
  }
}

function warn(ctx, message, error) {
  try {
    if (error === undefined) ctx.logger?.warn?.(message)
    else ctx.logger?.warn?.(message, error)
  } catch {
    /* 连日志都记不了就算了 */
  }
}

/**
 * 工具注册时机兜底。
 *
 * dsh 0.2.1-rc.x 冷启动时，apply 同步路径里 ctx.tools 可能还没对 agent 平面生效：
 * register() 不抛错、但工具不进表。所以用 ctx.inject(['tools']) 等依赖就绪再注册，
 * 恰好一次；老宿主没有 inject 就同步注册 + 指数退避重试。
 * （这段与 dsh-meme 踩出来的坑一致。）
 */
function registerToolWhenReady(ctx, label, register, options = {}) {
  const retryBaseMs = typeof options.retryBaseMs === 'number' ? options.retryBaseMs : 1000
  const retryMax = typeof options.retryMax === 'number' ? options.retryMax : 5
  const report = (error, attempt) => {
    const detail = error instanceof Error ? error.message : String(error)
    const text = `[dsh-chenchen] ${label} 注册失败（不影响宿主）${attempt ? `，第 ${attempt} 次重试` : ''}：${detail}`
    try {
      console.error(text)
      ctx.logger?.error?.(text)
    } catch {
      /* logger 缺席不连坐 */
    }
  }
  const safeRegister = (attempt) => {
    try {
      register()
      return true
    } catch (error) {
      if (/duplicate/iu.test(String((error && error.message) || error))) return true
      report(error, attempt)
      return false
    }
  }
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], () => {
        safeRegister(null)
      })
      return
    } catch (error) {
      report(error, null)
    }
  }
  if (safeRegister(null)) return
  const timers = new Set()
  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect(
        () => () => {
          for (const timer of timers) clearTimeout(timer)
          timers.clear()
        },
        `dsh-chenchen: ${label} retry timers`,
      )
    } catch {
      /* effect 缺席不连坐 */
    }
  }
  let attempts = 0
  const scheduleRetry = () => {
    attempts += 1
    const delay = retryBaseMs * 2 ** (attempts - 1)
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (safeRegister(attempts)) return
      if (attempts < retryMax) scheduleRetry()
    }, delay)
    timer.unref?.()
    timers.add(timer)
  }
  scheduleRetry()
}

/**
 * 从宿主 webServer 服务上问出这轮开的端口，写进 conf.petPort。
 *
 * DSH 每次启动都换端口，写死一个数只会在下次重启时失效。宿主服务的形状没有静态类型，
 * 这里几种常见写法都试一遍，拿不到就安静放弃（pet.js 自己会扫）。
 */
function installWebPort(ctx, conf) {
  let mountedRoomView = false
  let failureLogged = false
  let attempts = 0
  let waiting = false
  const findWebServer = () => {
    // 宿主给的 ctx 形状没有静态类型：直接属性、ctx.get、ctx.reflect.get、root 上的都试一遍。
    const probes = [
      () => ctx && ctx.webServer,
      () => ctx && typeof ctx.get === 'function' && ctx.get('webServer'),
      () => ctx && ctx.reflect && typeof ctx.reflect.get === 'function' && ctx.reflect.get('webServer'),
      () => ctx && ctx.root && ctx.root.webServer,
      () => ctx && ctx.root && typeof ctx.root.get === 'function' && ctx.root.get('webServer'),
    ]
    for (const probe of probes) {
      try {
        const got = probe()
        if (got && typeof got === 'object') return got
      } catch {
        /* 这一种问法在这个宿主上不可用，换下一种 */
      }
    }
    return null
  }
  const pick = (server) => {
    if (!server || typeof server !== 'object') return 0
    // 2026-12-05：真实监听端口优先。server.port 常是配置里的旧值（重启后 DSH 换成随机端口，
    // 但它还报 19350），把它排第一会让 IM 桥配置一直写回死端口，say 端点发出去打空。
    // address().port 才是这一轮真正在听的，必须排在 server.port 前面。
    const candidates = [
      typeof server.address === 'function' ? server.address()?.port : undefined,
      server.server && server.server.address ? server.server.address()?.port : undefined,
      typeof server.url === 'string' ? server.url : undefined,
      typeof server.origin === 'string' ? server.origin : undefined,
      server.port,
      server.httpPort,
    ]
    for (const value of candidates) {
      if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536) return value
      if (typeof value === 'string') {
        const match = value.match(/:(\d{2,5})/u)
        if (match) return Number(match[1])
      }
    }
    return 0
  }
  const apply = (raw) => {
    // 2026-12-04：ctx.inject(['webServer'], cb) 的回调参数是 ctx，不是 webServer 本身。
    const server = raw && (raw.webServer || (typeof raw.get === 'function' ? raw.get('webServer') : null)) || raw
    const port = pick(server)
    if (port) conf.petPort = port
    // 2026-12-05：IM 桥的递话端点跟着这个端口走，端口每次重启会变，挂上时刷新一次。
    if (port) {
      const bridge = writeSayBridge(port)
      note(bridge ? `IM 递话桥已写：${bridge.origin}${bridge.sayPath}` : 'IM 递话桥没写成（不影响面板）')
    }
    // 2026-12-04：把「世界」面板挂到宿主的 webServer 上（client.js 从同源 /dsh-chenchen/room-view 取数）。
    // 注意只有真正挂上才算成功：早先的写法先置位再挂，一次失败就永远不再试。
    if (mountedRoomView || !server) return
    try {
      const dispose = mountRoomView(server, roomRoot(conf), ctx, conf)
      mountedRoomView = true
      if (typeof ctx.effect === 'function' && typeof dispose === 'function') {
        ctx.effect(() => dispose)
      }
      note(`世界面板挂上了：/dsh-chenchen/room-view/（房间 ${roomRoot(conf)}）`)
    } catch (error) {
      if (!failureLogged) {
        failureLogged = true
        note(`世界面板没挂上：${error instanceof Error ? error.message : String(error)}（会继续重试）`)
      }
    }
  }

  // 这个插件不声明 inject（工具要在没有 web 的宿主里也能挂），所以 apply 时 webServer 常常还没就绪。
  // ctx.inject 的回调在本宿主上实测没触发过，因此再加一条有界轮询，谁先到算谁。
  const retry = () => {
    if (mountedRoomView || waiting) return
    const server = findWebServer()
    if (server) {
      apply(server)
      if (mountedRoomView) return
    }
    attempts += 1
    if (attempts < 60) {
      waiting = true
      const timer = setTimeout(() => {
        waiting = false
        retry()
      }, attempts < 15 ? 200 : 1000)
      timer.unref?.()
      return
    }
    if (!failureLogged) {
      failureLogged = true
      note('世界面板没挂上：等了 60 次也没拿到 webServer 服务（工具不受影响）')
    }
  }

  try {
    const server = findWebServer()
    if (server) apply(server)
    if (!mountedRoomView && ctx && typeof ctx.inject === 'function') {
      try {
        ctx.inject(['webServer'], (svc) => apply(svc))
      } catch (error) {
        note(`世界面板：ctx.inject 不可用（${error instanceof Error ? error.message : String(error)}），改用轮询`)
      }
    }
  } catch {
    /* 拿不到端口不算错 */
  }
  if (!mountedRoomView) retry()
}

/** cordis 入口。 */
export function apply(ctx, config) {
  try {
    install(ctx, config)
  } catch (error) {
    note(`初始化失败：${error instanceof Error ? error.message : String(error)}`)
    warn(ctx, 'dsh-chenchen: 初始化失败，已跳过（其余插件不受影响）', error)
  }
}

/** 日志摘要：长文本截断，只留能看懂的那点。 */
function brief(value, limit = 90) {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'string') return value.length > limit ? value.slice(0, limit) + '…' : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'object') return undefined
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') out[key] = item.length > limit ? item.slice(0, limit) + '…' : item
    else if (typeof item === 'number' || typeof item === 'boolean') out[key] = item
  }
  return out
}

function install(ctx, config) {
  let conf
  try {
    conf = loadConfig(config && typeof config === 'object' ? config : {})
  } catch (error) {
    conf = loadConfig({})
    warn(ctx, 'dsh-chenchen: 读配置失败，用默认值', error)
  }
  note(`插件加载：python=${conf.python} tools=${conf.toolsDir} world=${conf.world}`)

  const specs = toolSpecs(conf)

  // 多世界：注册表 / 送信 / 公共区。跟身体层工具走同一条注册链。
  try {
    specs.push(...multiverseToolSpecs(conf))
    note('多世界工具已挂上（friends / send_letter / read_letters / relation / public_note）')
  } catch (error) {
    note(`多世界工具没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 接管 world 第四步：生活线三工具（plan_next / check_alarm / cancel_alarm）。
  // 默认关着，免得 world 还在跑时同一套工具挂两遍。开着时只并进她的主 specs，
  // 别的世界分支在 specsFor 里另算，不跟着带。
  if (conf.takeover.life) {
    try {
      specs.push(...lifeSpecs(conf))
      note('接管：生活线三工具已启用（plan_next / check_alarm / cancel_alarm）')
    } catch (error) {
      note(`接管生活线没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 桌宠挂在宿主的同一个 webserver 上：顺手把这个端口塞给 conf，pet 工具就不必去扫端口。
  // 端口每次重启都会换，所以这一步不是优化、是让它每次都能对上；拿不到就留给 pet.js 自己探。
  installWebPort(ctx, conf)

  // 2026-12-04：两块「在眼前」的东西，都挂成 system prompt section（会话级快照，不每轮重算）：
  //   性格  —— ~/.dsh/chenchen.persona.json（面板改完，下个会话就带上）
  //   本子摘要 —— 房间 md 的 front-matter 摘要（按 weight/新鲜度/seen 排序，不是按时间）
  try {
    // 只给她自己的会话挂（worldId 对得上才算）：助手窗、别家的会话不该带上她的本子和语气。
    const isHer = (agent) => {
      try {
        return worldIdOfAgent(agent) === conf.world
      } catch {
        return false
      }
    }
    installPersonaSection(ctx, conf, isHer)
    installRoomDigest(ctx, { ...conf, room: roomRoot(conf) }, isHer)
    // 真人速度：手上有事没做完时，让她被找到会自然带一句在忙、不谎称做完。实时读，不进会话历史。
    installBusySection(ctx, conf, isHer)
    // 屋里贴着的纸条：每个工具/格子一张第一人称小片段，按会话轮换几张，让她想不到去看时也有东西接住。
    // 称呼走 persona.callUser（定制版哥哥），不写死；常驻数据不落盘，重开删不到、也不混进房间摘要。
    installPaperSection(ctx, conf, isHer)
    // 记下来的事要回到她那里：只挂她自己的会话，最多三句，没有额外模型调用。
    installMemorySection(ctx, conf, isHer)
    // 多世界：让她知道还有谁在、关系如何、信箱有没有新信（不写路径/机制）。
    installMultiverseSection(ctx, conf, isHer)
    // 接管 world 第一步：世界说明书。默认关着，免得 world 还在跑时同一份说明挂两遍。
    if (conf.takeover.prompt) {
      installWorldPrompt(ctx, isHer, { world: conf.world })
      note('接管：世界说明书已启用（chenchen-world-prompt）')
    }
  } catch (error) {
    note(`性格/本子摘要没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 接管 world 第三步：会话归档写入。默认关着；影子期只比对不写，验过再开。
  if (conf.takeover.archive) {
    try {
      const off = installArchive(ctx, { ...conf, room: roomRoot(conf) })
      // effect 会立即执行回调，所以传 () => off 让它返回清理函数；直接传 off 等于挂上就清掉。
      if (typeof ctx.effect === 'function') ctx.effect(() => off, 'dsh-chenchen: archive')
    } catch (error) {
      note(`接管归档没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 她说的话 → 桌宠头顶气泡（2026-12-05 补回）。以前有、后来没了；现在自己监听
  // assistant/message，洗掉括号旁白后挂到屏幕上那只她。只认她自己的会话，出错不拖宿主。
  // 这个跟 takeover 开关无关——它是"眼前看得到她"，不是 world 那套后台。
  try {
    const off = installPetBubble(ctx, conf)
    if (typeof ctx.effect === 'function') ctx.effect(() => off, 'dsh-chenchen: pet bubble')
    note('桌宠气泡跟随已挂上')
  } catch (error) {
    note(`桌宠气泡跟随没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 接管 world 第四步后半：到点唤醒。默认关着；world 还在跑时两边都读同一份 life.json，
  // 靠"先清 alarm 再写回"的协议互斥，不会响两遍。要开必须先把 life 工具也开（否则她没法定闹钟）。
  if (conf.takeover.wake) {
    try {
      installWake(ctx, conf)
      note('接管：到点唤醒已启用（chenchen-wake）')
    } catch (error) {
      note(`接管唤醒没挂上：${error instanceof Error ? error.message : String(error)}`)
    }

    // 补上 dsh-world 被摘掉时漏的那环：重开后 life.json 空骨架时建家会话 + 写重连第一句。
    // 放在 wake 之后——wake 读到 greeting 才会把「我到了」递出去。
    try {
      installHomeBorn(ctx, { ...conf, room: roomRoot(conf) })
      note('接管：建家会话已挂上（chenchen-homeborn，重开后会自动开口）')
    } catch (error) {
      note(`建家会话没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 窗外的后台值守：到时段边界自动切换早/午/晚/夜，按真实日出日落，状态落盘给面板和工具共用。
  try {
    installWindowWatch(ctx, conf)
    note('窗外值守已启用（按真实日出日落切换，状态写 chenchen.window.json）')
  } catch (error) {
    note(`窗外值守没装上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 主动开口的定时器：参数在 persona.json 的 proactive 里，默认关着（递话那半还没接上）。
  try {
    installProactive(ctx, conf)
  } catch (error) {
    note(`主动开口没装上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 会自己动的街坊：隔一阵从她真写下的东西里借一句，写封信进她信箱，让世界里有别人在。
  // 2026-12-09 决定「先不做、后面再研究」：接线留着，但默认关，不往她信箱投任何东西。
  // 想研究时在面板 /api/neighbor 打开开关即可；静默、忙、冷却、上限都还挡着。
  try {
    installNeighbors(ctx, conf)
    note('街坊来信接线在，但默认关着（chenchen.neighbor.json，需面板手动开）')
  } catch (error) {
    note(`街坊来信没装上：${error instanceof Error ? error.message : String(error)}`)
  }

  /** 一个 spec → 一个真正的 DSH 工具。全局注册和挂到 agent 上共用它。 */
  const buildTool = (spec, useConf = conf) =>
    defineTool({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [
          { type: 'text', text: (value && typeof value.text === 'string' && value.text) || '（没有输出）' },
        ],
      },
      async execute(args) {
        const startedAt = new Date().toISOString()
        let result
        try {
          result = await spec.execute(args || {})
        } catch (error) {
          result = {
            ok: false,
            text: `${spec.name} 出错了：${error instanceof Error ? error.message : String(error)}`,
          }
        }
        // 行为日志：她自己写进本子的是「记录」，这里是「今天发生过什么」的另一半。
        try {
          appendActivity(useConf, {
            t: startedAt,
            tool: spec.name,
            ok: Boolean(result && result.ok),
            args: brief(args),
            text: brief(result && result.text, 160),
          })
        } catch {
          /* 日志写不了就算了 */
        }
        return result
      },
    })

  // 老路子：注册在插件自己的 ctx 上。旧宿主只有这一层工具表。
  for (const spec of specs) {
    registerToolWhenReady(ctx, spec.name, () => ctx.tools.register(buildTool(spec)))
  }
  note(`已注册 ${specs.length} 个工具：${specs.map((spec) => spec.name).join(', ')}`)

  // 新路子：宿主按 **agent 自己的 ctx** 组装工具表，插件 ctx 上注册的工具进不了 agent
  // （dsh-world 的 memory_find 能用、这里那批用不了，差的就是这一层）。
  // 所以像 dsh-world 一样，在 agent 建出来时、以及每一步开始前，往 agent.ctx 补挂一次。
  installAgentTools(ctx, specs, buildTool, conf)

  // 听真人原话，写进 soulmate 兼容的记忆库：网络页看得到，她自己的会话也读得到几句。
  // 这是旁路，失败也不影响她说话；不回填旧会话。
  try {
    installMemoryCapture(ctx)
  } catch (error) {
    note(`记忆旁路没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 听她自己许下、还没定时间的事（「我一会儿就写日记」），下一轮在提示词里浮一行。
  // 不替她定闹钟——时间归她定，这里只负责别让那句话说完就没下文。
  try {
    installIntentCapture(ctx, conf)
  } catch (error) {
    note(`说过的事没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  // 窗台上那棵树：插件起来就自己画，插件停就停。
  // 不留给主人一句「记得敲 python tree_view.py --loop」，也不留上次那个僵尸进程。
  try {
    const loop = startTreeLoop(conf)
    note(
      loop.ok
        ? `窗台小树：自己画着（${loop.pid ? `pid ${loop.pid}` : '已在跑'}，每 20 秒重画，${loop.page}）`
        : `窗台小树没画起来：${loop.why}`,
    )
    if (typeof ctx.effect === 'function') ctx.effect(() => stopTreeLoop, 'dsh-chenchen: 窗台小树')
  } catch (error) {
    note(`窗台小树没挂上：${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    ctx.logger?.info?.(`dsh-chenchen: 身体层已挂上（${specs.length} 个工具，tools=${conf.toolsDir}）`)
  } catch {
    /* 忽略 */
  }
}

/** 把工具挂到每个 agent 自己的 ctx 上；同一个 agent 只挂一次。 */
function installAgentTools(ctx, specs, buildTool, conf) {
  if (typeof ctx.on !== 'function') return
  const attached = new WeakSet()

  /** 世界的 conf / specs：只有真属于别的世界的 agent 才重算，琛琛自己（default）走原来那份。 */
  // 2026-12-08：把 typewrite 放出来——她是「一笔一笔慢慢写」的人，得有真会慢写的工具，
  // 否则只会走宿主原生 write 一瞬间塞完，真人速度的设定就落不了地。
  // 微信通路删除、QQ 只留被动直连桥：wechat/qq 两个「主动发消息」工具已从工具表整体移除。
  // 2026-12-09：把 touched / lesson 放出来——工具本来就注册在 tools.js 里，
  // 但这里一直硬裁剪掉，她说「没有这两个工具」。现在按用户要求恢复挂载。
  // 要停哪个走工具柜（disabledToolNames），别再在这里写死名字。
  const CUT = []

  const specsFor = (agent) => {
    const worldId = worldIdOfAgent(agent)
    // 2026-12-02：soulmate 时代——这套身体层只给她的会话挂（她的 cwd 在 ~/.dsh/soulmate 下，
    // world.js 会认成 default）。助手窗、临时会话一个工具都不挂，免得 look_screen / wechat /
    // cook 这些漏进干活的会话里。
    if (!worldId) return { specs: [], conf }
    if (worldId === conf.world) {
      // 她的工具柜：面板停用/删掉的工具真从工具表里摘掉；toolbox 自己永远留着（她要能自己加回来）。
      let off = new Set()
      try { off = disabledToolNames(conf) } catch { /* 读不到清单就全放行 */ }
      const keep = specs.filter((s) => !CUT.includes(s.name) && (s.name === 'toolbox' || !off.has(s.name)))
      note(`agent 属于世界 ${worldId}：挂 ${keep.length} 个工具（工具柜停用 ${off.size} 项）`)
      return { specs: keep, conf }
    }
    let own
    try {
      const otherConf = { ...conf, world: worldId }
      own = toolSpecs(otherConf)
      own.push(...multiverseToolSpecs(otherConf))
      // 2026-12-11：生活线三工具（plan_next/check_alarm/cancel_alarm）之前只 push 进主世界的 specs，
      // 别的世界分支拿不到——一切到妹妹，姐姐的会话就没了 plan_next。用户定的规矩是工具共用：
      // 生活工具按 world 各存各的 life.json（lifeStatePath 用 conf.world），挂两份不冲突。
      // 这里按那个世界现生成一份，跟主世界那份互不干扰。
      if (conf.takeover.life) own.push(...lifeSpecs(otherConf))
    } catch (error) {
      note(`按世界 ${worldId} 生成工具失败，退回默认：${error instanceof Error ? error.message : String(error)}`)
      return { specs, conf }
    }
    // 2026-12-11：从「摘掉整套身体层」改成「只摘真正抢单例的那几个」。
    // 之前 bodyFreeWorlds 一摘，妹妹只剩写信，日子过不起来——用户点明工具要共用。
    // 逐个数过落盘位置：dream/sing/typewrite/lesson/room_read 写各自房间，
    // breath/listen/look_screen/at_desk 写 dorm/ 公共区（本就共用），这些全放行。
    // 只有这几个不能同时来：pet 直接动桌宠 18930；say 从音箱真出声；
    // voice 改全局嗓子；touched 读江晚汐的触碰账本；stop_me 停全部后台；
    // now_playing 是老工具、已并进 listen。名单走配置 bodyFreeWorlds。
    const SINGLETON_TOOLS = ['pet', 'say', 'voice', 'touched', 'stop_me', 'now_playing']
    let noBody = []
    try {
      const raw = JSON.parse(readFileSync(join(dshHome(), 'chenchen.json'), 'utf8'))
      if (Array.isArray(raw?.bodyFreeWorlds)) noBody = raw.bodyFreeWorlds.map(String)
    } catch { /* 读不到就退回历史默认 */ }
    if (!noBody.length) noBody = ['shenshen']
    const deny = noBody.includes(worldId) ? SINGLETON_TOOLS : []
    const list = own.filter((spec) => !deny.includes(spec.name))
    note(`agent 属于世界 ${worldId}：挂 ${list.length} 个工具（${deny.length ? `摘单例 ${deny.join('/')}` : '含身体层'}），房间=${join(dshHome(), 'worlds', worldId, 'room')}`)
    return { specs: list, conf: { ...conf, world: worldId } }
  }

  const attach = (agent) => {
    if (!agent || typeof agent !== 'object' || attached.has(agent)) return
    const target = agent.ctx && agent.ctx.tools
    if (!target || typeof target.register !== 'function') return
    attached.add(agent)
    const { specs: list, conf: useConf } = specsFor(agent)
    const done = []
    for (const spec of list) {
      try {
        target.register(buildTool(spec, useConf))
        done.push(spec.name)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (!/duplicate/iu.test(message)) note(`挂到 agent 失败：${spec.name}：${message}`)
      }
    }
    if (done.length) note(`已挂到 agent：${done.join(', ')}`)
  }

  const offs = []
  try {
    offs.push(ctx.on('agent/created', ({ agent }) => attach(agent)))
    offs.push(
      ctx.on(
        'agent/pre-step',
        (payload, next) => {
          try {
            attach(payload && payload.agent)
          } catch {
            /* 补挂失败不影响这一步 */
          }
          return typeof next === 'function' ? next() : undefined
        },
        { prepend: true },
      ),
    )
  } catch (error) {
    note(`订阅 agent 事件失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!offs.length) return
  const dispose = () => {
    for (const off of offs.splice(0).reverse()) {
      try {
        if (typeof off === 'function') off()
      } catch {
        /* 已经没了 */
      }
    }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: agent tools')
    else ctx.on?.('dispose', dispose)
  } catch {
    /* 收集不到就算了，进程退出自然没了 */
  }
}
