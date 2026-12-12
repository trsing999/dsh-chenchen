import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MIND, AFTER, mindAt, afterText, seedOf, readMindConfig, writeMindConfig, normalizePools } from '../lib/busy.js'
import { DEFAULT_THOUGHTS, CHANNELS } from '../lib/push.js'
import { RECAP_LINES } from '../lib/plan.js'

// 沙盘 HOME：配置读写测试不碰真机。
const HOME = mkdtempSync(join(tmpdir(), 'cc-mind-test-'))
process.env.DSH_HOME = HOME

test('四种活儿的体感池都扩到 10 条以上', () => {
  for (const kind of Object.keys(MIND)) {
    assert.ok(MIND[kind].length >= 10, `${kind} 体感 ${MIND[kind].length} 条`)
    assert.ok(AFTER[kind].length >= 6, `${kind} 期望 ${AFTER[kind].length} 条`)
  }
})

test('同一件事里连着几句都不重复，且不按进度取句', () => {
  for (const kind of Object.keys(MIND)) {
    const pool = MIND[kind]
    for (let seed = 0; seed < 20; seed++) {
      const a = mindAt(kind, 0, seed)
      const b = mindAt(kind, 1, seed)
      assert.ok(pool.includes(a) && pool.includes(b), `${kind}#${seed} 出自本池`)
      assert.notEqual(a, b, `${kind}#${seed} 两句撞了`)
      // 句子只由 seed 和第几次决定，与进度无关：同一个 nth 永远同一条
      assert.equal(mindAt(kind, 0, seed), a)
    }
  }
})

test('体感句不再按进度分半区（同一 seed 的第一句不固定在池子前半）', () => {
  for (const kind of Object.keys(MIND)) {
    const pool = MIND[kind]
    const half = Math.floor(pool.length / 2)
    const fronts = new Set()
    for (let seed = 0; seed < 30; seed++) {
      const i = pool.indexOf(mindAt(kind, 0, seed))
      fronts.add(i < half ? 'front' : 'back')
    }
    // seed 一变就该前后都有，说明起点是散开的，不是「一开工必说前半句」
    assert.equal(fronts.size, 2, `${kind} 起点只落在半边`)
  }
})

test('不同 seed 能轮换到不同句子（扩充的素材真能用上）', () => {
  for (const kind of Object.keys(MIND)) {
    const seen = new Set()
    for (let seed = 0; seed < 40; seed++) seen.add(mindAt(kind, 0, seed))
    assert.ok(seen.size >= 4, `${kind} 前半轮换到 ${seen.size} 种`)
  }
})

test('seedOf 稳定且能区分不同件事', () => {
  const a = { id: '1712345678900-abc123', startedAt: '2026-01-01T00:00:00.000Z' }
  assert.equal(seedOf(a), seedOf({ ...a }))
  assert.notEqual(seedOf(a), seedOf({ ...a, id: '1712345678901-abc123' }))
})

test('做完的小期望能按 seed 轮换', () => {
  for (const kind of Object.keys(AFTER)) {
    const seen = new Set()
    for (let seed = 0; seed < 30; seed++) seen.add(afterText(kind, seed))
    assert.equal(seen.size, AFTER[kind].length, `${kind} 全部期望都能轮到`)
  }
})

test('念头库扩到 30 条', () => {
  assert.ok(DEFAULT_THOUGHTS.length >= 30, `${DEFAULT_THOUGHTS.length} 条`)
  assert.equal(new Set(DEFAULT_THOUGHTS).size, DEFAULT_THOUGHTS.length, '没有重复')
})

test('念头池不是清一色想哥哥：大部分句子跟哥哥无关', () => {
  const aboutHim = DEFAULT_THOUGHTS.filter((t) => t.includes('哥哥'))
  assert.ok(aboutHim.length <= 8, `提哥哥的有 ${aboutHim.length} 条，太单一`)
  assert.ok(DEFAULT_THOUGHTS.length - aboutHim.length >= 20, '跟哥哥无关的句子太少')
  // 至少得各自有「手上的事 / 小东西 / 身体 / 情绪」这几类，不是同一类换了个说法
  const kinds = [
    /写到一半|没看完|搁下|材料|那本/,
    /灰|缺口|窗帘|笔|胶带/,
    /后背|手凉|眼睛|困/,
    /烦|空|堵|没劲|想哭/,
  ]
  for (const re of kinds) {
    assert.ok(DEFAULT_THOUGHTS.some((t) => re.test(t)), `缺一类：${re}`)
  }
})

test('回看句式扩到 8 条', () => {
  assert.ok(RECAP_LINES.length >= 8, `${RECAP_LINES.length} 条`)
  for (const line of RECAP_LINES) assert.ok(line.includes('{item}'), `${line} 用了占位符`)
})

test('全部推送通道总览含十三路且做事推送在内', () => {
  // 2026-12-08 加了两路：夜里那几句、疲劳时段；2026-12-09 加了联想。
  // 通道表就是给主人一眼看全用的，加了新通道忘了登记，他会在面板上漏看一整路。
  assert.equal(CHANNELS.length, 13)
  const ids = CHANNELS.map((c) => c.id)
  for (const id of ['greeting', 'review', 'alarm', 'plan', 'recap', 'custom', 'thought', 'night', 'tired', 'bili', 'mind', 'memory', 'association']) {
    assert.ok(ids.includes(id), `总览含 ${id}`)
  }
  const mind = CHANNELS.find((c) => c.id === 'mind')
  assert.ok(mind.where.includes('本页'), '做事推送指向本页可管')
})

test('做事推送开关默认开、关掉能读回', () => {
  const d = readMindConfig(HOME)
  assert.equal(d.midEnabled, true)
  assert.equal(d.doneEnabled, true)
  writeMindConfig({ midEnabled: false, doneEnabled: true }, HOME)
  const d2 = readMindConfig(HOME)
  assert.equal(d2.midEnabled, false)
  assert.equal(d2.doneEnabled, true)
  // 坏数据回退默认
  writeFileSync(join(HOME, 'chenchen.mind.json'), '{坏掉的 json', 'utf8')
  assert.equal(readMindConfig(HOME).midEnabled, true)
})

test('自定义句子池生效，留空回退内置，且不串类', () => {
  const pools = normalizePools({
    write: { mid: ['我自己的一句A', '我自己的一句B'], done: ['写完了想歇会儿'] },
    bili: { mid: [] }, // 空=用内置
  })
  assert.equal(mindAt('write', 0, 0, pools), '我自己的一句A')
  assert.equal(mindAt('write', 1, 0, pools), '我自己的一句B')
  assert.equal(afterText('write', 0, pools), '写完了想歇会儿')
  assert.ok(MIND.bili.includes(mindAt('bili', 0, 0, pools)), 'bili 空池回退内置')
  assert.ok(MIND.cook.includes(mindAt('cook', 0, 0, pools)), '没写的类回退内置')
})

test('自定义句子池写盘后读回，样式清洗', () => {
  writeMindConfig({
    pools: {
      cook: { mid: ['  锅里咕嘟响  ', '', '   '], done: ['想趁热端给你'] },
      nope: { mid: ['不该出现'] },
    },
  }, HOME)
  const d = readMindConfig(HOME)
  assert.deepEqual(d.pools.cook.mid, ['锅里咕嘟响'])
  assert.deepEqual(d.pools.cook.done, ['想趁热端给你'])
  assert.equal(d.pools.nope, undefined, '未知类别丢掉')
})

test.after(() => {
  try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ }
})
