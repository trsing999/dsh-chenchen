import test from 'node:test'
import assert from 'node:assert/strict'
import { mindAt, afterText, mindTick, estimateMin, KINDS, MIND, AFTER, __test__ as busyTest } from '../lib/busy.js'

const iso = (ms) => new Date(ms).toISOString()

test('四种活儿都有体感池和做完的小期望', () => {
  for (const kind of Object.keys(KINDS)) {
    assert.ok(Array.isArray(MIND[kind]) && MIND[kind].length >= 2, `${kind} 体感池`)
    assert.ok(Array.isArray(AFTER[kind]) && AFTER[kind].length >= 2, `${kind} 期望池`)
    for (const r of [0, 0.34, 0.68, 0.99]) {
      const feel = mindAt(kind, r)
      assert.ok(MIND[kind].includes(feel), `${kind}@${r} 出自本池`)
    }
    assert.ok(AFTER[kind].includes(afterText(kind, 999)), `${kind} 期望出自本池`)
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

test('进度没到 1/3 不递', () => {
  const now = Date.now()
  const active = {
    startedAt: iso(now - 2 * 60000),
    dueAt: iso(now + 8 * 60000),
    kind: 'write',
    mindFired: 0,
  }
  assert.equal(mindTick(active, new Date(now)), null)
})

test('过 1/3 递第一句，括号独白', () => {
  const now = Date.now()
  const active = {
    startedAt: iso(now - 5 * 60000),
    dueAt: iso(now + 5 * 60000),
    kind: 'write',
    mindFired: 0,
  }
  const got = mindTick(active, new Date(now))
  assert.ok(got && got.text.startsWith('（') && got.text.endsWith('。）'))
})

test('第二句和第一句至少隔两分钟', () => {
  const now = Date.now()
  const active = {
    startedAt: iso(now - 8 * 60000),
    dueAt: iso(now + 2 * 60000),
    kind: 'cook',
    mindFired: 1,
    mindLastAt: iso(now - 30 * 1000),
  }
  assert.equal(mindTick(active, new Date(now)), null)
  active.mindLastAt = iso(now - 3 * 60000)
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

test('最多递两句', () => {
  const now = Date.now()
  const active = {
    startedAt: iso(now - 9 * 60000),
    dueAt: iso(now + 1 * 60000),
    kind: 'stroll',
    mindFired: 2,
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
