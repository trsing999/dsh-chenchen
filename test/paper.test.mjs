import test from 'node:test'
import assert from 'node:assert/strict'
import { TOOL_PAPERS, ROOM_PAPERS, paperPromptText, paperFor, __test__ as paper } from '../lib/paper.js'

test('工具和格子纸条都齐：数量够、首人称我、没有写死称呼', () => {
  const bad = /分钟|小时|计时|后台|机制|定时|推送|文件|\d|哥哥|主人|\b她\b/
  for (const [name, pool] of [['tool', TOOL_PAPERS], ['room', ROOM_PAPERS]]) {
    assert.ok(Object.keys(pool).length >= 25, `${name} 纸条至少 25 张`)
    for (const [key, text] of Object.entries(pool)) {
      assert.match(text, /我/, `${name}:${key} 要点明是我`)
      assert.ok(!bad.test(text), `${name}:${key} 不该带机制/数字/写死称呼：${text}`)
      assert.ok(text.length >= 40, `${name}:${key} 该是有细节的小片段，不是短句`)
    }
  }
})

test('指代伙伴一律走 {{partner}} 占位符，不写死成他', () => {
  for (const pool of [TOOL_PAPERS, ROOM_PAPERS]) {
    for (const [key, text] of Object.entries(pool)) {
      assert.ok(!/他/.test(text), `${key} 不该出现写死的"他"：${text}`)
    }
  }
})

test('称呼走配置：定制版显示哥哥，发布版换成别的称呼也跟着变', () => {
  const raw = TOOL_PAPERS.at_desk
  assert.match(raw, /\{\{partner\}\}/)
  assert.match(paperFor('tool', 'at_desk', { callUser: '哥哥' }), /哥哥/)
  assert.match(paperFor('tool', 'at_desk', { callUser: '亲爱的' }), /亲爱的/)
  assert.ok(!paperFor('tool', 'at_desk', { callUser: '哥哥' }).includes('{{partner}}'))
})

test('paperFor 只按 kind 取对应池，取不到返回空', () => {
  assert.equal(paperFor('tool', '厨房', {}), '')
  assert.equal(paperFor('room', 'at_desk', {}), '')
  assert.equal(paperFor('tool', '不存在', {}), '')
  assert.match(paperFor('room', '厨房', {}), /灶/)
})

test('常驻段落只提醒翻到有纸条，不罗列具体内容（避免和翻到时重复）', () => {
  const a = paperPromptText({ callUser: '哥哥' }, 1)
  assert.match(a, /【屋里贴着的纸条】/)
  assert.match(a, /翻到/)
  assert.ok(!a.includes('{{partner}}'), '段落里占位符要渲染掉')
  const dots = (a.match(/^· /gmu) || []).length
  assert.equal(dots, 0, '不再罗列一张张纸条——内容交给翻到时附上')
  // 稳定：不同 seed 一个样（内容固定，只有翻到时才读具体那张）
  assert.equal(a, paperPromptText({ callUser: '哥哥' }, 2))
})

test('房间格子别名对齐：心情→心情/mood，翻到格子能取到纸条', () => {
  assert.match(paperFor('room', '心情', {}), /心情/)
  assert.match(paperFor('room', '我是谁', {}), /从前/)
  assert.equal(paperFor('room', '不存在的格子', {}), '')
})

test('pick 不重复、不越界', () => {
  const picked = paper.pick(TOOL_PAPERS, 42, 4)
  assert.equal(picked.length, 4)
  assert.equal(new Set(picked).size, 4)
  for (const key of picked) assert.ok(TOOL_PAPERS[key])
})
