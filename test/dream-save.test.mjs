// 2026-12-10 19:55：她跑完 dream 工具，去读「昨晚的梦.md」永远是空的，
// 最后自己另写了一份替工具擦屁股。
// 两层 bug：工具那边没传 --save；dream.py 的 CLI 又把 show_only 写死成 True，
// 就算带 --save 也只打印不落盘。这个文件守的是「工具跑完必须有那一页」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const H = mkdtempSync(join(tmpdir(), 'cc-dream-'))
process.env.DSH_HOME = H
process.env.DREAM_STATE = join(H, 'dream.state.json')

const { runPy, roomRoot, toolSpecs } = await import('../lib/tools.js')
process.on('exit', () => { try { rmSync(H, { recursive: true, force: true }) } catch { /* ignore */ } })

const TOOLS_DIR = process.env.CHENCHEN_TOOLS
  || 'D:/HuaweiMoveData/Users/YB198/Documents/deepseek-harness/default-workspace/tools'
const conf = {
  petBase: 'http://127.0.0.1:1', petId: 'smoke', world: 'default',
  toolsDir: TOOLS_DIR, python: process.env.DSH_PYTHON || 'python',
}
const page = join(roomRoot(conf), '昨晚的梦.md')

test('dream.py 带 --save 真写进房间那一页，不带就只打印', async () => {
  // runPy 会按 conf 把 CHENCHEN_ROOM 传给子进程——这是工具真实走的落盘路径。
  const spec = toolSpecs(conf).find((t) => t.name === 'dream')
  assert.ok(spec && spec.parameters.seed, 'dream 工具得在')
  const r = await runPy(conf, 'dream.py', ['--seed', '4242', '--save'], 30000)
  assert.equal(r.ok, true)
  assert.ok(existsSync(page), `工具跑完必须有那一页：${page}`)
  assert.match(readFileSync(page, 'utf8'), /工具从今天的碎片里撞出来的/u)
})

test('dream 工具的 argv 带 --save，且不再返回「还是空的」', async () => {
  const r = await toolSpecs(conf).find((t) => t.name === 'dream').execute({ seed: 999 })
  assert.equal(r.ok, true, r.text)
  assert.doesNotMatch(r.text, /还是空的/u, '不能再让她自己擦屁股')
})
