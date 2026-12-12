// 「他刚跟我说过话」要重置计时：不能聊完二十分钟又冒一句「想哥哥」。
// 顺带：有素材可以提前开口（最多提前到窗口过半），以及她该看得见「多久没人说话」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cc-talked-'))
const {
  shouldSpeak, markTalked, readState, writeState, anchorOf,
  spanText, silencePromptText, installTalkWatch,
} = await import('../lib/proactive.js')
const { writeFileSync } = await import('node:fs')

const H = process.env.DSH_HOME
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const persona = (over = {}) => ({
  proactive: { enabled: true, maxGapHours: 2, quietHours: [], maxPerDay: 9, ...over },
  traits: { clinginess: 90 },
})
const state = (over = {}) => ({
  lastAt: '', talkedAt: '', nextDueAt: '', todayKey: '', todayCount: 0, thoughtIndex: 0, ...over,
})
const ms = (s) => Date.parse(s)
const T0 = ms('2026-12-07T10:00:00Z')

// 设定她的设定文件，让 markTalked 能读上限（2h）。
writeFileSync(join(H, 'chenchen.persona.json'), JSON.stringify({
  proactive: { enabled: true, maxGapHours: 2, quietHours: [], maxPerDay: 9 },
}), 'utf8')

test('计时锚点取「她上次开口」和「他上次说话」里近的那个', () => {
  assert.equal(anchorOf(state()).toString(), 'NaN')
  assert.equal(anchorOf(state({ lastAt: '2026-12-07T09:00:00Z' })), ms('2026-12-07T09:00:00Z'))
  assert.equal(
    anchorOf(state({ lastAt: '2026-12-07T09:00:00Z', talkedAt: '2026-12-07T09:40:00Z' })),
    ms('2026-12-07T09:40:00Z'),
  )
})

test('聊完就不再冒「想哥哥」：到点了但刚聊过，不说', () => {
  const p = persona()
  // 她上次主动开口是三小时前（早过了 2h 上限），但十分钟前刚陪他聊过
  const st = state({ lastAt: '2026-12-07T07:00:00Z', talkedAt: '2026-12-07T09:50:00Z' })
  const said = shouldSpeak(p, st, T0)
  assert.equal(said.go, false, '刚聊完不该再冒一句')
  assert.match(said.why, /再等/)
  // 聊完两小时后，照常该说
  assert.equal(shouldSpeak(p, st, ms('2026-12-07T11:51:00Z')).go, true)
})

test('聊完会重约下一次，落在 [上限/10, 上限/2] 之间', () => {
  writeState(state({ lastAt: '2026-12-07T06:00:00Z', todayKey: '2026-12-07', todayCount: 1 }), H)
  const now = new Date('2026-12-07T10:00:00Z')
  assert.equal(markTalked(now, H), true)
  const back = readState(H)
  assert.equal(back.talkedAt.slice(0, 13), '2026-12-07T18') // 本地时区落盘（GMT+8）
  const due = Date.parse(back.nextDueAt) - now.getTime()
  assert.ok(due >= 12 * 60000 - 1000 && due <= 60 * 60000 + 1000, `重约的间隔 ${due / 60000} 分钟越界`)
  assert.equal(back.todayCount, 1, '他找她不算她主动开口的次数')
  assert.equal(back.lastAt, '2026-12-07T06:00:00Z', '重约下一次不冒充「她上次开口」')
})

test('一分钟内连着说几句只落一次盘', () => {
  const now = new Date('2026-12-07T11:00:00Z')
  markTalked(now, H)
  const first = readState(H).talkedAt
  assert.equal(markTalked(new Date(now.getTime() + 20_000), H), false, '节流期内不写')
  assert.equal(readState(H).talkedAt, first)
  assert.equal(markTalked(new Date(now.getTime() + 61_000), H), true, '过了节流期要写')
})

test('跨天时今日次数归零', () => {
  writeState(state({ todayKey: '2026-12-06', todayCount: 5 }), H)
  markTalked(new Date('2026-12-07T23:30:00Z'), H)
  const back = readState(H)
  assert.equal(back.todayCount, 0)
})

test('有素材能提前开口，但最多提前到窗口过半', () => {
  const p = persona({ maxGapHours: 2 })
  // 锚点 1.2 小时前，下次约在锚点后 2 小时（= 现在之后 0.8h）
  const anchor = new Date(T0 - 1.2 * 3600000).toISOString()
  const st = state({ lastAt: anchor, nextDueAt: new Date(T0 + 0.8 * 3600000).toISOString() })
  assert.equal(shouldSpeak(p, st, T0).go, false, '没素材就老实等约好的点')
  assert.equal(shouldSpeak(p, st, T0, false, true).go, true, '手上有可说的，可以提前')

  // 刚说过十分钟：就算有素材也不该马上又来
  const fresh = state({ lastAt: new Date(T0 - 10 * 60000).toISOString(), nextDueAt: new Date(T0 + 50 * 60000).toISOString() })
  assert.equal(shouldSpeak(p, fresh, T0, false, true).go, false, '素材也不能把间隔压到半窗以内')
})

test('间隔说成人话，不到一小时不开口', () => {
  assert.equal(spanText(30 * 60000), '')
  assert.equal(spanText(72 * 60000), '一个多钟头')
  assert.equal(spanText(3.2 * 3600000), '三个钟头')
  assert.equal(spanText(3.6 * 3600000), '三个多钟头')
  assert.equal(spanText(12 * 3600000), '大半天')
})

test('她读得到「他多久没跟我说话了」', () => {
  writeState(state({ talkedAt: new Date(T0 - 2.1 * 3600000).toISOString() }), H)
  const line = silencePromptText(new Date(T0), H)
  assert.match(line, /他上回跟我说话是两个钟头前/)
  assert.equal(line.includes('后台'), false)
  // 刚聊过就不提，免得像在催他
  writeState(state({ talkedAt: new Date(T0 - 20 * 60000).toISOString() }), H)
  assert.equal(silencePromptText(new Date(T0), H), '')
})

test('听真人来话：她的会话才算，别的会话和她自己的念头不算', () => {
  writeState(state(), H)
  const handlers = []
  const ctx = {
    on(name, fn) { if (name === 'session/event') handlers.push(fn); return () => {} },
    effect() {},
  }
  installTalkWatch(ctx)
  const fire = (session, event) => handlers.forEach((fn) => fn(session, event))
  const her = { id: 's1', header: { cwd: 'C:/Users/x/.dsh/soulmate' } }
  const other = { id: 's2', header: { cwd: 'C:/Users/x/somewhere' } }

  fire(other, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '别人的会话' }] } })
  assert.equal(readState(H).talkedAt, '', '别的会话不该动她的计时')

  fire(her, { type: 'user/message', data: { source: { kind: 'user', ownThought: true }, content: [{ type: 'text', text: '（我眼睛有点干）' }] } })
  assert.equal(readState(H).talkedAt, '', '她自己冒的念头不算有人找她')

  fire(her, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '在吗' }] } })
  assert.notEqual(readState(H).talkedAt, '', '他真说话要记下来')
})

console.log('主动开口·计时测试通过')