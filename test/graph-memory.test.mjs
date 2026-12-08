import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-graph-test-'))
process.env.DSH_HOME = HOME
const ROOM = join(HOME, 'worlds', 'default', 'room')
const MEM = join(HOME, 'soulmate', 'memory')
mkdirSync(ROOM, { recursive: true })
mkdirSync(join(MEM, 'facts'), { recursive: true })
mkdirSync(join(MEM, 'episodes'), { recursive: true })
writeFileSync(join(ROOM, '小记.md'), '---\ntype: 心情\ndate: 2026-12-07\n---\n\n今天写了一点。')
writeFileSync(join(MEM, 'facts', 'facts.jsonl'), JSON.stringify({
  id: 'cc-ab12', kind: 'semantic', topic: '偏好', content: '我最喜欢你安静地待着',
  text: '偏好：我最喜欢你安静地待着', t: '2026-12-07T13:30:00.000Z', importance: 3,
  provenance: { source: 'chat', sessionId: 'home-1' },
}) + '\n')
writeFileSync(join(MEM, 'episodes', '2026-12-07-home-1.md'), [
  '---', 'kind: session', 'sessionId: home-1', 'title: 2026-12-07 · 聊过一阵',
  'date: 2026-12-07', '---', '', '# 记下来的话', '', '- 我最喜欢你安静地待着', '',
].join('\n'))

const { buildGraph } = await import('../lib/roomview.js')
const NOW = Date.parse('2026-12-07T22:00:00+08:00')

test('记忆库进了图：事实和经历都在，且能追到同一场对话', () => {
  const graph = buildGraph(ROOM, NOW)
  const ids = graph.nodes.map((n) => n.id)
  assert.equal(ids.includes('memory:fact:cc-ab12'), true)
  assert.equal(ids.includes('memory:episode:2026-12-07-home-1.md'), true)
  assert.equal(graph.types.includes('记忆'), true)
  const source = graph.links.find((l) => l.kind === 'source')
  assert.ok(source, '事实到经历该有一条硬连线')
  const fact = graph.nodes.find((n) => n.id === source.s)
  const ep = graph.nodes.find((n) => n.id === source.t)
  assert.equal(fact.source, 'facts')
  assert.equal(ep.source, 'episodes')
  assert.equal(fact.sessionId, ep.sessionId)
})

test('记忆超过上限时报出未显示条数，不静默截断', () => {
  const lines = []
  for (let i = 1; i <= 63; i += 1) {
    lines.push(JSON.stringify({
      id: `cc-x${i}`, topic: '偏好', content: `第 ${i} 句喜欢`, text: `偏好：第 ${i} 句喜欢`,
      t: '2026-12-07T13:30:00.000Z', provenance: { sessionId: `s${i}` },
    }))
  }
  writeFileSync(join(MEM, 'facts', 'facts.jsonl'), lines.join('\n') + '\n')
  const graph = buildGraph(ROOM, NOW)
  assert.equal(graph.hidden, 3)
  assert.equal(graph.nodes.filter((n) => n.source === 'facts').length, 60)
})

test('前端手账渲染出纸条、图钉和虚线，不依赖宿主', () => {
  const text = readFileSync(join(import.meta.dirname, '..', 'client.js'), 'utf8')
  const start = text.indexOf("__def('./graph.mjs', function (module) {")
  const end = text.indexOf("__def('./entry.mjs'", start)
  assert.ok(start >= 0 && end > start)
  const body = text.slice(text.indexOf('{', start) + 1, text.lastIndexOf('})', end))
  const module = { exports: {} }
  new Function('module', body)(module)
  const graph = module.exports
  const nodes = [
    { id: 'memory:fact:cc-ab12', label: '我最喜欢你安静地待着', type: '记忆', date: '2026-12-07',
      chars: 12, life: 0.9, mtime: NOW, memory: true, topic: '偏好', excerpt: '原话' },
    { id: '小记.md', label: '小记', type: '心情', date: '2026-12-07', chars: 40, life: 0.8, mtime: NOW },
  ]
  const links = [{ s: nodes[0].id, t: nodes[1].id, weight: 0.55, a: null, b: null }]
  const out = graph.render({ nodes, links, types: ['记忆', '心情'] }, 720, 460)
  assert.match(out.svg, /cc-n-card/)
  assert.match(out.svg, /cc-n-pin/)
  assert.match(out.svg, /stroke-dasharray="4 4"/)
  assert.match(out.svg, /记忆手账/)
  assert.equal(out.nodes.length, 2)
})
