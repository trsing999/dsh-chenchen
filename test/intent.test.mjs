import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-intent-test-'))
process.env.DSH_HOME = HOME

const {
  extractIntents, rememberIntents, readIntents, intentPromptText, installIntentCapture,
} = await import('../lib/intent.js')
const { lifeStatePath } = await import('../lib/life.js')

const NOW = new Date('2026-12-08T20:00:00+08:00')

test('只认「我 + 时间词 + 具体动作」，别的一句话都不记', () => {
  const yes = [
    '我再玩一会儿就写日记。',
    '我等会儿把那两行改好。',
    '我明天把短词查询重新查一遍。',
    '睡前我想把今天记的东西整理一下。',
  ]
  for (const line of yes) {
    const got = extractIntents(line)
    assert.equal(got.length, 1, `该记下：${line}`)
    assert.ok(got[0].includes('我'), line)
  }
  const no = [
    '我一会儿就回来。', // 没有具体动作
    '你等会儿记得吃饭。', // 是他交代的，不是她许的
    '我一会儿就好。', // 没事做
    '这个我明天再看情况吧。', // 模糊
    '我一会儿就走，路上小心。', // 不是要做的事
  ]
  for (const line of no) {
    assert.deepEqual(extractIntents(line), [], `不该记：${line}`)
  }
})

test('录屏四点教训：动作旁白和对话里的半句不当成打算', () => {
  // 2026-12-09 录屏指出的四条脏素材——都是「她正在跟你说话」，不是「她记下的打算」。
  const dialogue = [
    '（回头看了眼厨房）昨天那盘太酸的黄瓜，我自己收拾掉', // 括号动作旁白 + 转述
    '我在下面再补一行，把哥哥尝过以后说的那句也记上', // 答应/转述对方的话
    '（认真补一句）还有，我刚才在窗边看见的都记着，你回头问我也说得出来', // 对话半句 + 对话标记
    '我回头问你也说得出来', // 冲着对方说的
    '我帮你把那两行改好', // 答应替对方做，不是自己的打算
  ]
  for (const line of dialogue) {
    assert.deepEqual(extractIntents(line), [], `不该把对话当打算：${line}`)
  }
  // 收紧之后，真正的打算还得进得来——尤其是「想歇会儿/想玩」这类她自己的念头。
  assert.equal(extractIntents('我再玩一会儿就写日记。').length, 1)
  assert.equal(extractIntents('睡前我想把今天记的东西整理一下。').length, 1)
  assert.equal(extractIntents('我想歇一会儿，看会窗外。').length, 1, '她想放松的念头也算打算，别误杀')
})

test('同一句只留一条；顶多五条；不攒成待办表', () => {
  rememberIntents(['我再玩一会儿就写日记', '我再玩一会儿就写日记'], NOW)
  assert.equal(readIntents(NOW).length, 1)
  rememberIntents(['我等会儿改那两行', '我明天背十个词', '我今晚扫一遍地', '我回头把图画完', '我下午整理桌面', '我睡前读两页'], NOW)
  const all = readIntents(NOW)
  assert.equal(all.length, 5)
  assert.equal(all[all.length - 1].text, '我睡前读两页', '最新的一句在最后')
})

test('过了八小时就当翻篇，不再提', () => {
  const later = new Date(NOW.getTime() + 9 * 3600_000)
  assert.equal(readIntents(later).length, 0)
})

test('提示词里只浮最近一条，说清「想不想做随我」', () => {
  const text = intentPromptText(NOW)
  assert.match(text, /【我说过的事】/)
  assert.match(text, /我刚才说过「睡前读两页」/)
  assert.match(text, /不想做就算了/)
  assert.equal(text.includes('闹钟'), false, '不能让她看见机制')
  assert.equal(text.split('\n').length, 2)
})

test('她已经定过时间了就不再念叨', () => {
  const lifeFile = lifeStatePath({})
  mkdirSync(join(lifeFile, '..'), { recursive: true })
  writeFileSync(lifeFile, JSON.stringify({
    alarm: { at: new Date(NOW.getTime() + 3600_000).toISOString(), note: '写日记', setAt: NOW.toISOString(), source: 'plan' },
  }))
  assert.equal(intentPromptText(NOW), '')
})

test('只听她自己会话里的 assistant 消息，别的会话不记', () => {
  const offs = []
  const ctx = { on(_n, fn) { offs.push(fn); return () => {} }, effect() {} }
  const dispose = installIntentCapture(ctx, { world: 'default' })
  const fire = (event, session) => offs.forEach((fn) => fn(session, event))
  const mine = { header: { cwd: join(HOME, '.dsh', 'soulmate') } }
  const other = { header: { cwd: join(HOME, 'somewhere-else') } }
  const before = readIntents(new Date()).length
  fire({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '我再坐一会儿就去写日记。' }] } } }, other)
  assert.equal(readIntents(new Date()).length, before, '别的世界的话不许记进来')
  fire({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '我等会儿把这段抄一遍。' }] } } }, mine)
  const all = readIntents(new Date()).map((it) => it.text)
  assert.equal(all.includes('我再坐一会儿就去写日记'), false)
  assert.equal(all.includes('我等会儿把这段抄一遍'), true)
  dispose()
})
