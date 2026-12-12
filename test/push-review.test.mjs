// 2026-12-08 主人问的两句：「回顾不是 22 点整吗」「自定义推送怎么还删不掉」。
// 回顾那半句是真 bug：面板写 22:00，实际按 life.json 里早先排下的 23:00 响——
// 改设置只动了 chenchen.push.json，没碰排期。这里把「改了就重排」「面板报真的那次」钉住。
// 顺带钉住兜底闹钟：晚上清掉闹钟不该把兜底排到凌晨四点后。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-review-'))
const life = await import('../lib/life.js')
const push = await import('../lib/push.js')
const wake = await import('../lib/wake.js')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const TZ = 'Asia/Shanghai'
const conf = () => ({ world: 'default', wakeTime: '09:30', timeZone: TZ })
const at = (h, m = 0, day = 8) => new Date(2026, 11, day, h, m, 0, 0)
const localOf = (iso) => life.formatLocalTime(new Date(iso), TZ)

function seed({ reviewAt, reviewTime = '22:00' }) {
  const c = conf()
  mkdirSync(join(H, 'worlds', 'default'), { recursive: true })
  life.writeLifeState(c, { version: 1, review: { at: reviewAt, day: '2026-12-08' } })
  push.writePushConfig(c, { reviewTime, items: [], thoughts: ['（想做点别的。）'], memory: true })
  return c
}

test('回顾时间改到 22:00，排期当场跟着走——不是等下一次响过才生效', () => {
  // 排期是早先按 23:00 排下的（15:00Z = 23:00 本地）
  const c = seed({ reviewAt: '2026-12-08T15:00:00.000Z' })
  const r = life.rescheduleReview(c, '22:00', at(21, 50))
  assert.equal(r.changed, true)
  const local = localOf(life.readLifeState(c).review.at)
  assert.equal(local.slice(11, 16), '22:00', '落在新钟点上')
  assert.equal(local.slice(0, 10), '2026-12-08', '还没过点，就排今晚这一次')
})

test('今天那顿已经发过了：改时间不许把排期倒回去再补一遍', () => {
  const c = seed({ reviewAt: '2026-12-08T06:00:00.000Z' }) // 14:00 本地，早过了
  const r = life.rescheduleReview(c, '22:00', at(21, 50))
  assert.equal(r.changed, false)
  assert.equal(life.readLifeState(c).review.at, '2026-12-08T06:00:00.000Z')
})

test('面板报的是真会响的那一次，不是按设置算出来的理想值', () => {
  const c = seed({ reviewAt: '2026-12-08T15:00:00.000Z', reviewTime: '22:00' })
  const v = push.pushView(c, at(21, 50))
  assert.equal(v.nextReview.at, '2026-12-08T15:00:00.000Z', '23:00 那次才是排上的')
  assert.equal(v.reviewPending, true, '和设置对不上，得让主人看见')
})

test('面板显示按时区换算：UTC 的 14:00 要写成亚洲上海 22:00，不是「明天中午」', () => {
  const c = seed({ reviewAt: '2026-12-08T14:00:00.000Z', reviewTime: '22:00' })
  const v = push.pushView(c, at(21, 50))
  assert.equal(v.nextReview.at, '2026-12-08T14:00:00.000Z')
  assert.equal(v.nextReviewLabel, '2026-12-08 22:00')
})

test('排期和设置一致时不标「待重排」', () => {
  const c = seed({ reviewAt: '2026-12-08T14:00:00.000Z', reviewTime: '22:00' })
  const v = push.pushView(c, at(21, 50))
  assert.equal(v.reviewPending, false)
  assert.equal(v.nextReview.at, '2026-12-08T14:00:00.000Z')
})

test('晚上清掉闹钟，兜底排在明早起床点，不是「四小时后」的凌晨', () => {
  const c = seed({ reviewAt: '2026-12-08T15:00:00.000Z' })
  life.panelSetAlarm({ action: 'clear' }, c, at(21, 48))
  const local = localOf(life.readLifeState(c).alarm.at)
  assert.equal(local.slice(0, 10), '2026-12-09', '是明天')
  assert.equal(local.slice(11, 16), '09:30', '就是她自己那个起床点')
})

test('life.json 没有排期时按面板钟点补一条，已有的排期不覆盖', () => {
  const c = conf()
  mkdirSync(join(H, 'worlds', 'default'), { recursive: true })
  life.writeLifeState(c, { version: 1 })
  assert.equal(wake.__test__.ensureReviewScheduled(c), true)
  const plan = life.readLifeState(c).review
  assert.ok(plan, '补上了 review')
  assert.equal(localOf(plan.at).slice(11, 16), '22:00', '按 push 面板的钟点')
  const before = plan.at
  assert.equal(wake.__test__.ensureReviewScheduled(c), false, '再跑一次不重复写')
  assert.equal(life.readLifeState(c).review.at, before)
})

test('world.json 的钟点跟着面板同步，别的字段原样留着', () => {
  const c = conf()
  mkdirSync(join(H, 'worlds', 'default'), { recursive: true })
  const file = join(H, 'worlds', 'default', 'world.json')
  writeFileSync(file, JSON.stringify({ running: true, reviewTime: '23:00', wakeTime: '10:00', dailyBudget: 2.5 }))
  assert.equal(life.syncWorldSchedule(c, { reviewTime: '22:00', wakeTime: '09:30' }), true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    running: true, reviewTime: '22:00', wakeTime: '09:30', dailyBudget: 2.5,
  })
})
