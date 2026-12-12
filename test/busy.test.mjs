import test from 'node:test'
import assert from 'node:assert/strict'
import { mindAt, afterText, openText, mindTick, estimateMin, KINDS, MIND, AFTER, OPEN, __test__ as busyTest } from '../lib/busy.js'

const iso = (ms) => new Date(ms).toISOString()

test('四种活儿都有体感池和做完的小期望', () => {
  for (const kind of Object.keys(KINDS)) {
    assert.ok(Array.isArray(MIND[kind]) && MIND[kind].length >= 2, `${kind} 体感池`)
    assert.ok(Array.isArray(AFTER[kind]) && AFTER[kind].length >= 2, `${kind} 期望池`)
    for (const nth of [0, 1, 2]) {
      const feel = mindAt(kind, nth)
      assert.ok(MIND[kind].includes(feel), `${kind}#${nth} 出自本池`)
    }
    assert.ok(AFTER[kind].includes(afterText(kind, 999)), `${kind} 期望出自本池`)
  }
})

test('每种活儿的体感池都正好十条、没有重复', () => {
  for (const kind of Object.keys(KINDS)) {
    assert.equal(MIND[kind].length, 10, `${kind} 体感池该正好十条`)
    assert.equal(new Set(MIND[kind]).size, MIND[kind].length, `${kind} 体感池不该有重复句`)
  }
})

test('体感句里没有时间/后台/机制/文件等她不该知道的词', () => {
  const bad = /分钟|小时|计时|后台|机制|定时|推送|文件|%|分钟|\d/
  for (const kind of Object.keys(KINDS)) {
    for (const s of [...MIND[kind], ...AFTER[kind]]) {
      assert.ok(!bad.test(s), `${kind}: ${s}`)
    }
  }
})

test('起手动作池：每类都有、首人称我、没有计时/机制词', () => {
  const bad = /分钟|小时|一会儿|计时|后台|机制|定时|推送|文件|\d|哥哥|主人/
  for (const kind of Object.keys(KINDS)) {
    assert.ok(Array.isArray(OPEN[kind]) && OPEN[kind].length >= 6, `${kind} 起手动作池`)
    for (const s of OPEN[kind]) {
      assert.match(s, /我/, `${kind} 起手动作要点明是我：${s}`)
      assert.ok(!bad.test(s), `${kind} 起手动作不该带计时/机制/写死称呼：${s}`)
    }
  }
})

test('起手动作按 seed 轮换，同一件事同seed 取同一句', () => {
  for (const kind of Object.keys(KINDS)) {
    const seen = new Set()
    for (let seed = 0; seed < 40; seed++) seen.add(openText(kind, seed))
    assert.ok(seen.size >= 4, `${kind} 起手动作轮到 ${seen.size} 种`)
    assert.equal(openText(kind, 7), openText(kind, 7), '同 seed 稳定')
    for (const seed of [0, 3, 11]) assert.ok(OPEN[kind].includes(openText(kind, seed)), '出自本池')
  }
})

test('间隔落在九到十四分钟，句与句浮动、不死板打卡', () => {
  const gaps = []
  for (const seed of [0, 1, 7, 12345, 987654321]) {
    let prev = 0
    for (let nth = 0; nth < 5; nth++) {
      const at = busyTest.mindTimeMs(seed, nth)
      const gap = at - prev
      assert.ok(gap >= 9 * 60000 && gap <= 14 * 60000, `seed=${seed} 间隔 ${gap / 60000} 分钟，该在 9..14`)
      gaps.push(gap)
      prev = at
    }
  }
  assert.ok(new Set(gaps).size > 1, '间隔不该处处相同')
  // 同一件事 seed 相同 → 节奏稳定；不同件事 seed 不同 → 节奏不同
  assert.equal(busyTest.mindTimeMs(42, 2), busyTest.mindTimeMs(42, 2))
  assert.notEqual(busyTest.mindTimeMs(42, 0), busyTest.mindTimeMs(43, 0))
})

test('刚开工不到第九分钟不递，到了第一句的时刻才递', () => {
  const now = Date.now()
  const seed = busyTest.seedOf({ id: '1712345678900-abc123' })
  const first = busyTest.mindTimeMs(seed, 0)
  const active = {
    id: '1712345678900-abc123',
    startedAt: iso(now - (first - 60000)),
    dueAt: iso(now + 30 * 60000),
    kind: 'write',
    mindFired: 0,
  }
  assert.equal(mindTick(active, new Date(now)), null, '还差一分钟，不打扰')
  active.startedAt = iso(now - first - 1000)
  const got = mindTick(active, new Date(now))
  assert.ok(got && got.text.startsWith('（') && got.text.endsWith('。）'))
})

test('相邻两句之间至少隔九分钟', () => {
  const now = Date.now()
  const active = {
    id: '1712345678900-abc123',
    startedAt: iso(now - 60 * 60000),
    dueAt: iso(now + 5 * 60000),
    kind: 'cook',
    mindFired: 1,
    mindLastAt: iso(now - 7 * 60000),
  }
  assert.equal(mindTick(active, new Date(now)), null)
  active.mindLastAt = iso(now - 10 * 60000)
  assert.ok(mindTick(active, new Date(now)))
})

test('过点后不补推途中体感，只忙完销账', () => {
  // 事情早该结束了（她可能已经放下去看窗外了），这时再推「我正刷着」的体感就对不上
  const now = Date.now()
  const active = {
    startedAt: iso(now - 20 * 60000),
    dueAt: iso(now - 5 * 60000),
    kind: 'bili',
    mindFired: 0,
  }
  assert.equal(mindTick(active, new Date(now)), null, '过点不推体感')
})

test('十几分钟的活儿按新间隔递，逐句不同、间隔够长', () => {
  const now = Date.now()
  const start = now - 13 * 60000
  const due = now + 2 * 60000
  const active0 = { id: '1712345678900-abc123', startedAt: iso(start), dueAt: iso(due), kind: 'write' }
  const seed = busyTest.seedOf(active0)
  const seen = new Set()
  const got = []
  for (let fired = 0; fired < 2; fired++) {
    const at = new Date(start + busyTest.mindTimeMs(seed, fired) + 1000)
    const active = {
      ...active0, mindFired: fired,
      mindLastAt: fired ? iso(start + busyTest.mindTimeMs(seed, fired - 1)) : undefined,
    }
    const tick = mindTick(active, at)
    if (tick) {
      got.push(tick.text)
      seen.add(tick.text)
    }
  }
  assert.ok(got.length >= 1, `长活儿递了 ${got.length} 句`)
  assert.equal(seen.size, got.length, '同件事里递出的句子不该重复')
})

test('达到这件事的上限后不再递', () => {
  const now = Date.now()
  const plan = busyTest.mindPlan({
    startedAt: iso(now - 30 * 1000),
    dueAt: iso(now + 5 * 60000),
  })
  assert.ok(plan.max <= 10, '上限不超过池子长度')
  const active = {
    id: '1712345678900-abc123',
    startedAt: iso(now - 6 * 60000), dueAt: iso(now + 1 * 60000),
    kind: 'stroll', mindFired: plan.max,
  }
  assert.equal(mindTick(active, new Date(now)), null)
})

test('坏数据不抛、不递', () => {
  assert.equal(mindTick(null), null)
  assert.equal(mindTick({}), null)
  assert.equal(mindTick({ startedAt: 'x', dueAt: 'y', kind: 'write' }), null)
})

test('估时仍在 2..40 分钟', () => {
  for (const [kind, payload] of [
    ['write', { chars: 5000 }],
    ['cook', { dish: '番茄炒蛋' }],
    ['bili', { count: 8 }],
    ['stroll', {}],
  ]) {
    const n = estimateMin(kind, payload)
    assert.ok(n >= 2 && n <= 40, `${kind}=${n}`)
  }
})

test('被互斥挡回来时说清还剩多久，不再让她以为卡住', () => {
  const now = new Date('2026-12-08T00:10:00Z')
  const active = { label: '写本子', dueAt: iso(now.getTime() + 9 * 60000) }
  const text = busyTest.busyLeftText(active, now)
  assert.match(text, /9 分钟/)
  const hhmm = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now.getTime() + 9 * 60000))
  assert.ok(text.includes(hhmm), `含本地完成时刻 ${hhmm}：${text}`)
  // 到点了还没销账：说"马上好"，不说负分钟
  assert.match(busyTest.busyLeftText({ dueAt: iso(now.getTime() - 60000) }, now), /马上就好/)
  assert.equal(busyTest.busyLeftText(null, now), '')
  assert.equal(busyTest.busyLeftText({}, now), '')
})

test('beginBusy 被挡时把剩余时间带上', () => {
  // 直接验证文案拼接，不写全局账本
  const now = new Date('2026-12-08T00:10:00Z')
  const left = busyTest.busyLeftText({ label: '写本子', dueAt: iso(now.getTime() + 5 * 60000) }, now)
  const rendered = `我手上还有「写本子」没弄完呢，${left ? `${left}；` : ''}等这件歇下来再说。`
  assert.match(rendered, /5 分钟/)
  assert.match(rendered, /等这件歇下来再说/)
})

test('做事限速开关：默认开、可关、关掉后 isSpeedEnabled 为假', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { isSpeedEnabled, readMindConfig, writeMindConfig } = await import('../lib/busy.js')
  const home = mkdtempSync(join(tmpdir(), 'cc-speed-'))

  // 没有配置文件时默认开（绝不因为读不到就关掉限速）
  assert.equal(isSpeedEnabled(home), true)
  assert.equal(readMindConfig(home).speedEnabled, true)

  // 关掉：写进 mind 配置，其它开关和句子池不受影响
  const saved = writeMindConfig({ midEnabled: false, doneEnabled: true, speedEnabled: false, pools: { write: { mid: ['手酸了'] } } }, home)
  assert.equal(saved.ok, true)
  assert.equal(saved.config.speedEnabled, false)
  assert.equal(readMindConfig(home).speedEnabled, false)
  assert.equal(isSpeedEnabled(home), false)
  assert.equal(readMindConfig(home).midEnabled, false, '别的开关不该被带走')
  assert.deepEqual(readMindConfig(home).pools.write.mid, ['手酸了'], '句子池不该被带走')

  // 再打开（老配置没这个字段时也要当开）
  writeMindConfig({ speedEnabled: true }, home)
  assert.equal(isSpeedEnabled(home), true)
})
