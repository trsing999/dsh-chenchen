// 2026-12-11：重开只换人，不换家具、不删功能记账。
// 1) 房间里的家具 md（书架的书、零食单、画画教材）是屋子的陈设，重开原样留着；
//    但日记/梦/钱包这些「这一世写的字」照旧清。
// 2) 世界 state/mailbell.json 记着「哪些信已经报过」，清掉会让同一封信重开后又报一遍——保留。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-renew-keep-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const { surveyWorld, resetWorld } = await import('../lib/renew.js')
const WORLD = join(HOME, 'worlds', 'meimei')
const ROOM = join(WORLD, 'room')

function put(rel, text) {
  const f = join(ROOM, rel)
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, text, 'utf8')
}

function seed() {
  // 家具：应当在重开后原地保留
  put('书架/飞鸟集.md', '星星不怕看起来像萤火虫。')
  put('书架/_书架总目.md', '# 书架')
  put('零食/零食单.md', '# 零食单')
  put('抽屉/画画课/_开始这里.md', '# 画画课')
  put('抽屉/画画课/1-线怎么走.md', '# 第1讲')
  put('我是谁.md', '# 我是顾汐回')
  put('朋友/想认识谁，写在这儿.md', '# 想认识谁')
  // 这一世的字：应当被清走
  put('日记/2026-12-11.md', '今天的事')
  put('昨晚的梦.md', '梦里的事')
  put('钱包.md', '余额')
  // 功能记账：应当保留
  const state = join(WORLD, 'state')
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, 'mailbell.json'), JSON.stringify({ announced: ['letter-1'] }))
  writeFileSync(join(state, 'mood.json'), JSON.stringify({ 心情: '烦' }))
  writeFileSync(join(WORLD, 'life.json'), JSON.stringify({ version: 1, homeSessionId: 'mei-1' }))
}

test('清点：家具与门铃记账不算进要清的条目', () => {
  seed()
  const rows = surveyWorld(ROOM)
  const notes = rows.find((r) => r.id === 'notes')
  const life = rows.find((r) => r.id === 'life')
  assert.ok(notes.count >= 3, `日记/梦/钱包该算进本子，数到 ${notes.count}`)
  assert.ok(notes.count <= 3, `家具不该算进本子，数到 ${notes.count}`)
  // life 里 state 目录逐份算：mood.json 算，mailbell.json 不算，life.json 算 → 2
  assert.equal(life.count, 2, `life 该算 life.json + mood.json，数到 ${life.count}`)
})

test('重开：家具原地留着，这一世的字进存档，门铃记账不清', () => {
  seed()
  const out = resetWorld(ROOM, {
    scope: ['notes', 'things', 'life'],
    mode: 'archive',
    localOnly: true,
    now: Date.parse('2026-12-11T16:00:00Z'),
  })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.failed.length, 0, JSON.stringify(out.failed))

  // 家具还在，原样没动
  assert.equal(readFileSync(join(ROOM, '书架/飞鸟集.md'), 'utf8'), '星星不怕看起来像萤火虫。')
  for (const f of ['书架/_书架总目.md', '零食/零食单.md', '抽屉/画画课/_开始这里.md', '抽屉/画画课/1-线怎么走.md', '我是谁.md', '朋友/想认识谁，写在这儿.md']) {
    assert.equal(existsSync(join(ROOM, f)), true, `${f} 是家具，重开该留着`)
  }

  // 这一世的字清走了，进了存档
  for (const f of ['日记/2026-12-11.md', '昨晚的梦.md', '钱包.md']) {
    assert.equal(existsSync(join(ROOM, f)), false, `${f} 该清走`)
  }
  assert.ok(existsSync(join(out.archive, 'notes', '日记', '2026-12-11.md')), '日记该进存档')

  // 门铃记账留着、内容不变；mood.json（这一世状态）清走
  const bell = join(WORLD, 'state', 'mailbell.json')
  assert.equal(existsSync(bell), true, '门铃记账该留着')
  assert.deepEqual(JSON.parse(readFileSync(bell, 'utf8')), { announced: ['letter-1'] })
  assert.equal(existsSync(join(WORLD, 'state', 'mood.json')), false, 'mood 是这一世状态，该清')
})
