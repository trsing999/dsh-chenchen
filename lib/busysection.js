/**
 * 把她"手上正在做的事"挂成 prompt section（会话级实时读）。
 *
 * 目的就一个：她做事要花时间，这期间哥哥找她，她会自然带一句在忙、
 * 不会谎称已经做完——但不提计时/后台/文件名这些她不该知道的东西。
 *
 * 和 persona section 同一个挂载范式：agent/created + agent/pre-step 补挂，
 * text() 每次渲染都现读状态，所以"开始/结束"下一句话就生效，不用重启。
 */

import { busyPromptText, donePromptText } from './busy.js'
import { intentPromptText } from './intent.js'
import { silencePromptText } from './proactive.js'
import { renderAddressee } from './persona.js'

export function installBusySection(ctx, conf, isHer) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  const placed = new WeakSet()

  const place = (agent) => {
    if (!agent || placed.has(agent)) return
    if (typeof isHer === 'function') {
      let mine = false
      try { mine = Boolean(isHer(agent)) } catch { /* 认不出就不挂 */ }
      if (!mine) return
    }
    const prompt = agent.ctx && agent.ctx.systemPrompt
    if (!prompt || typeof prompt.section !== 'function') return
    try {
      const order = typeof prompt.getSectionOrder === 'function'
        ? (prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0) : 0
      prompt.section({
        name: 'chenchen-busy',
        order: order + 3, // 紧跟性格之后
        interpolate: false,
        text: () => {
          try {
            // 四段都是「我这边的情况」，合成一处挂：正在做的、刚收尾的、我说过还没做的、
            // 他多久没跟我说话了。各自没有内容就返回空串，整段自然消失，不占地方。
            return renderAddressee(
              [busyPromptText(), donePromptText(), intentPromptText(), silencePromptText()]
                .filter(Boolean).join('\n'),
            )
          } catch { return '' }
        },
      })
      placed.add(agent)
    } catch (error) {
      console.log(`[dsh-chenchen] 忙状态没挂上：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const offs = []
  try {
    offs.push(ctx.on('agent/created', ({ agent }) => place(agent)))
    offs.push(ctx.on('agent/pre-step', (payload, next) => {
      try { place(payload && payload.agent) } catch { /* 补挂失败不影响这步 */ }
      return typeof next === 'function' ? next() : undefined
    }))
  } catch {
    /* 宿主没这层事件就算了 */
  }
  const dispose = () => {
    for (const off of offs.splice(0).reverse()) {
      try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
    }
  }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'dsh-chenchen: busy section')
  } catch {
    /* 收集不到就算了 */
  }
  return dispose
}
