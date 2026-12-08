/**
 * 世界说明书：从 world-prompt.md 渲染出她每次会话都该读到的那份。
 *
 * 这是从 dsh-world 的 worldPrompt.js 精简搬过来的，只留我们必须的两件事：
 *   1. Mustache 小子集：{{#flag}}…{{/flag}} / {{^flag}}…{{/flag}} / {{name}}
 *   2. renderWorldPrompt 的取值表（roomDir / diaryDir / self / conversationsDir…）
 *
 * 为什么搬：关掉 world 之后，那份说明书不能跟着没了。现在模板文件本身已经改成
 * 我们的口径（QQ 走直连桥、找回过去用 recall），这里只负责把它渲染出来。
 *
 * 只读，不写盘。读不到模板就返回空串，宁可不挂，也不拿旧模板冒充。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'
import { companionName, homeTitle } from './name.js'

/** 名字取自人设：persona.md 与 json 已同步，读 json 的 preset 不影响这里。 */
export function worldNames(conf) {
  return {
    companion: companionName(conf || {}),
    partner: String(conf?.partnerName || '哥哥').trim() || '哥哥',
  }
}

export function readTemplate(worldId = 'default') {
  const file = join(dshHome(), 'worlds', worldId, 'world-prompt.md')
  if (!existsSync(file)) return { text: '', error: `世界说明书 ${file} 不在`, file }
  try {
    return { text: readFileSync(file, 'utf8').replace(/^\uFEFF/u, '').trim(), file }
  } catch (error) {
    return { text: '', error: `世界说明书读不出来：${error instanceof Error ? error.message : String(error)}`, file }
  }
}

const SECTION = /\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/u

/** 和 world 那边逐字一致的渲染规则：flag 保留/丢弃整段，变量一次替换完，未知变量原样留着。 */
export function renderTemplate(template, flags, values) {
  let text = String(template || '').replace(/\r\n?/gu, '\n')
  for (let match = SECTION.exec(text); match; match = SECTION.exec(text)) {
    const [whole, kind, flag, body] = match
    text = text.replace(whole, () => (kind === '#') === Boolean(flags[flag]) ? body : '')
  }
  return text
    .replace(/\{\{(\w+)\}\}/gu, (tag, name) => values[name] ?? tag)
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

/**
 * 渲染一份世界说明书。
 * `self` 是房间里的「我是谁.md」全文；`wakeTime` 用于兜底叫醒时间。
 */
export function renderWorldPrompt(template, opts = {}) {
  const names = worldNames(opts)
  const worldId = opts.worldId || 'default'
  const worldDir = join(dshHome(), 'worlds', worldId)
  const home = opts.home !== false
  const life = opts.life !== false
  const self = typeof opts.self === 'string' ? opts.self : ''
  const values = {
    name: names.companion,
    partner: names.partner,
    homeTitle: homeTitle({ companionName: names.companion }),
    selfFile: self ? join(worldDir, 'room', '我是谁.md') : '',
    self,
    conversationsDir: join(worldDir, 'conversations'),
    roomDir: join(worldDir, 'room'),
    diaryDir: join(worldDir, 'diary'),
    fallbackWakeTime: opts.wakeTime || '10:00',
  }
  return renderTemplate(template, {
    life,
    home,
    selfFile: Boolean(self),
    conversationsDir: true,
    memoryTools: true,
  }, values)
}

/**
 * 把世界说明书挂成 prompt section。和 chenchen-persona 同一套 order 算法，
 * 两个 section 不互相覆盖；关掉 world 后她读到的仍是同一份说明书。
 */
export function installWorldPrompt(ctx, getAgent, opts = {}) {
  const placed = new WeakSet()
  let lastText = ''

  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    const prompt = agent.ctx && agent.ctx.systemPrompt
    if (!prompt || typeof prompt.section !== 'function') return
    const mine = typeof getAgent === 'function' ? getAgent(agent) : true
    if (!mine) return

    const tpl = readTemplate(opts.worldId || 'default')
    if (!tpl.text) {
      if (lastText !== tpl.error) {
        lastText = tpl.error
        console.log(`[dsh-chenchen] 世界说明书没挂：${tpl.error}`)
      }
      return
    }
    let text = ''
    try {
      const selfFile = join(dshHome(), 'worlds', opts.worldId || 'default', 'room', '我是谁.md')
      const self = existsSync(selfFile) ? readFileSync(selfFile, 'utf8').trim() : ''
      text = renderWorldPrompt(tpl.text, { ...opts, self })
    } catch (error) {
      console.log(`[dsh-chenchen] 世界说明书渲染失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (!text) return
    placed.add(agent)
    try {
      const order = typeof prompt.getSectionOrder === 'function'
        ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({
        name: 'chenchen-world-prompt',
        order: order + 4,
        interpolate: false,
        text: () => text,
      })
      console.log(`[dsh-chenchen] 世界说明书已挂（${text.length} 字）`)
    } catch (error) {
      console.log(`[dsh-chenchen] 世界说明书没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const offs = []
  try {
    offs.push(ctx.on('agent/created', ({ agent }) => place(agent)))
    offs.push(ctx.on('agent/pre-step', (payload, next) => {
      try { place(payload && payload.agent) } catch { /* 不挡这一步 */ }
      return typeof next === 'function' ? next() : undefined
    }, { prepend: true }))
  } catch (error) {
    console.log(`[dsh-chenchen] 世界说明书订阅失败：${error instanceof Error ? error.message : String(error)}`)
  }
  return () => {
    for (const off of offs.splice(0).reverse()) {
      try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
    }
  }
}
