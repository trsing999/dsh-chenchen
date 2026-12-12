/**
 * 「真人速度」的统一包装器。
 *
 * busy.js 管账本、时长、体感和到点回报；这里管把一件工具接进那套账本。
 * 原来 note/cook/bili/stroll 各自在 execute 开头写一遍同样的 if (!args.__commit)
 * ——新加的活儿再各自抄一遍太容易漏；抽到这里，一个工具只需要一句 withPace。
 *
 * 工作方式（2026-12-10 起全走延时，贯彻「按 C 来」）：
 *   第一次调登记 busy、秒回起手动作，**不给结果**；做事途中只有逐步的进程
 *   （busyPromptText 带出的体感/念头，由她自己顺口带出来）；到点 wake 用
 *   __commit:true 重放才真落盘、才把结果一起给她。
 *
 *   2026-12-09 曾把脚本几秒能跑完的五类（梦/歌/换装/调嗓/开棋）改成 instant 当场出结果，
 *   为的是"照镜子立刻看到新样子"。但那正是她能从工具秒回里看出的破绽——起了个头，
 *   结果当场就来，不像真人做事。按 C 统一成延时：进程一步步走，结果到点一起给。
 *   instant 分支保留兼容（别的调用方可能还用），但这五类不再走它。
 *
 * 看一眼、说句话、回忆这些陪聊动作不包——它们被计时挡住，哥哥找她说话就要等，
 * 那就本末倒置了。
 */

/**
 * 开场白 = 起手动作链（busy.js 的 OPEN 池）。
 *
 * 不写"得一会儿/开始了"那种报幕，也不提计时/后台：就一句她正要做的事——
 * "我把稿子摊开，拿起话筒，先哼了一声"。同一件事按 seed 取同一句，不来回换。
 * 具体动作由 busy.js 统一管，这里只负责把它接进包装器。
 */
function defaultStart(kind, seed, openText) {
  return typeof openText === 'function' ? openText(kind, seed) : ''
}

/**
 * 给一个工具 spec 套上真人速度。
 *
 * @param {object} spec        原工具 spec（name/description/parameters/execute）
 * @param {object} opts
 *   kind       busy.js KINDS 里的类型，决定时长与体感句子池
 *   payloadOf  (args) => object  可选，给 estimateMin 用的额外信息（歌词句数、字数等）
 *   start      (args) => string  可选，开场白；不传就用通用句
 *   instant    瞬间型（保留兼容，当前五类不用）：当场做、只记 last 不挂锁
 *   briefOf    (args, result) => string  可选，收尾那笔的简短描述
 */
export function withPace(spec, opts = {}) {
  if (!spec || typeof spec.execute !== 'function') return spec
  const kind = typeof opts.kind === 'string' && opts.kind ? opts.kind : 'write'
  const payloadOf = typeof opts.payloadOf === 'function' ? opts.payloadOf : () => ({})
  const start = typeof opts.start === 'function' ? opts.start : null
  const instant = opts.instant === true
  const briefOf = typeof opts.briefOf === 'function' ? opts.briefOf : () => ''
  const original = spec.execute

  return {
    ...spec,
    async execute(args = {}) {
      // 到点重放：绝不二次登记，直接落盘。
      if (args && args.__commit) return original(args)

      // 瞬间型：当场真做，成功只记一笔 last——收尾期望由 donePush 通道自动带出
      // （它读 last.kind 取 afterText，只此一次），这里不再拼进工具产物，免得重复。
      // 不挂进行中锁：她做完立刻能照镜子、能做下一件。
      if (instant) {
        const result = await original(args)
        if (result && result.ok) {
          try {
            const { noteDone } = await import('./busy.js')
            noteDone(kind, String(result.text || ''), briefOf(args, result), new Date())
          } catch { /* 记不上不影响这次真做 */ }
        }
        return result
      }

      try {
        const { beginBusy, isSpeedEnabled, openText, seedOf } = await import('./busy.js')
        if (!isSpeedEnabled()) return original(args) // 限速关着：秒做
        const extra = payloadOf(args) || {}
        const payload = { tool: spec.name, args: { ...args }, ...extra }
        const r = beginBusy(kind, payload)
        if (!r.ok) return { ok: false, text: r.text }
        // 起手动作按这件事的 seed 取；自定义 start 仍可覆盖（兼容老的接线与测试）。
        const opening = start ? start(args) : defaultStart(kind, seedOf(r.active), openText)
        return { ok: true, text: opening }
      } catch (error) {
        // 计时这点小事不能卡住工具本身：账本坏了就照老办法直接做。
        return original(args)
      }
    },
  }
}

/**
 * 按工具名批量包装。返回新的 specs 数组，不改原件。
 * 已经自己接了 busy 的工具（note/typewrite/cook/bili_*）不在表里——
 * 它们有各自的开场白和回滚逻辑，再包一层会重复登记。
 */
// 2026-12-10 按 C 改回延时：起手 → 逐步进程 → 到点一起给结果。
// 真耗时的写/做饭/刷/逛在 tools.js 自带 busy，不走这里；这五类统一由包装器接。
const PACED = {
  dream: { kind: 'dream' },
  sing: {
    kind: 'sing',
    payloadOf: (a) => ({ lyrics: String((a && a.lyrics) || '') }),
    briefOf: (a) => String((a && a.name) || '').trim(),
  },
  dress_up: {
    kind: 'dress',
    // list 是看清单，秒回；只有 set 才是真换装。
    when: (a) => String((a && a.action) || '').trim() === 'set',
    briefOf: (a) => {
      const pairs = (a && a.pairs) && typeof a.pairs === 'object' ? a.pairs : {}
      return a && a.figure ? String(a.figure) : String(pairs.scheme || pairs.outfit || '')
    },
  },
  voice: {
    kind: 'voice',
    // list/show 是看；pick/engine/tune/preview 才动嗓子。
    when: (a) => {
      const action = String((a && a.action) || '').trim().toLowerCase()
      return ['pick', 'engine', 'tune', 'preview'].includes(action)
    },
  },
  chess: {
    kind: 'chess',
    // 只有开新局是她的活儿；show 看盘、move 落子是你我实时互动，秒回不挡。
    when: (a) => String((a && a.action) || '').trim().toLowerCase() === 'new',
    briefOf: (a) => String((a && a.game) || '').trim(),
  },
}

const PACE_NOTE = '这件事有个起手、一段过程、一个收尾；手上慢慢做着，到点自然会有结果，不用你催。' +
  '也别用 PowerShell 的 sleep/Start-Sleep 去硬等——那样你会收不到消息，照常陪着说话就好。'

export function applyPace(input) {
  // 既接单个 spec（给 Array.map 直接当回调用），也接数组（测试/批量）。
  const isArray = Array.isArray(input)
  const specs = isArray ? input : [input]
  if (!input || typeof input !== 'object') return input
  const wrapped = specs.map((spec) => {
    const conf = PACED[spec && spec.name]
    if (!conf) return spec
    const { when, ...opts } = conf
    // 让她从工具说明里就知道这事要花时间，别只知道被调用后秒回一句就以为卡住。
    const described = typeof spec.description === 'string' && !spec.description.includes('得花一会儿')
      ? { ...spec, description: spec.description + PACE_NOTE }
      : spec
    const wrapped = withPace(described, opts)
    if (typeof when !== 'function') return wrapped
    // 只读动作不包：留着原 execute，别的动作照旧走限速。
    const original = described.execute
    return {
      ...wrapped,
      async execute(args = {}) {
        return when(args) ? wrapped.execute(args) : original(args)
      },
    }
  })
  return isArray ? wrapped : wrapped[0]
}

export const __test__ = { withPace, applyPace, defaultStart }
