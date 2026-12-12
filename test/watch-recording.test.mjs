// 录屏抽帧工具（2026-12-11）：主人电脑录屏给她看，她抽成图自己读。
// 锁三件容易回退的事：
//   1. watch_recording 工具在册、参数可选、走 cv2 那份 python、收 stdout；
//   2. 称呼走 callUserOf 不写死；
//   3. video_frames.py 真能从本地视频抽帧、落进当前世界房间、写说明。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
const TOOLS = join(ROOT, '..', 'tools')
const TMP = join(HERE, '.tmp-watchrec')

const code = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .split(/\r?\n/u).map((line) => line.replace(/\/\/.*$/u, '')).join('\n')

test('watch_recording 在工具清单里，参数可选，用 Python311 收 stdout', () => {
  const src = code('../lib/tools.js')
  const start = src.indexOf("name: 'watch_recording'")
  assert.ok(start > 0, '工具已注册')
  const end = src.indexOf("name: 'at_desk'", start)
  const block = src.slice(start, end)
  assert.match(block, /runPyCapture/u, '收脚本 stdout 回给模型')
  assert.match(block, /Python311/u, 'cv2 那份 python')
  assert.match(block, /file/u, '能接视频路径参数')
  assert.match(block, /--n/u, '能指定抽几帧')
  assert.match(block, /\$\{he\}/u, '称呼用 he（函数顶部由 callUserOf 赋值），不写死')
  assert.doesNotMatch(block, /哥哥/u, '工具代码里不写死称呼')
})

test('抽帧脚本存在，收件说明页称呼是哥哥', () => {
  assert.equal(existsSync(join(TOOLS, 'video_frames.py')), true)
  const notePath = join(homedir(), '.dsh', 'soulmate', 'plugin-sessions', '房间', '录屏收件', '放这里.md')
  assert.equal(existsSync(notePath), true, '收件说明页在姐姐房间里')
  const note = readFileSync(notePath, 'utf8')
  assert.match(note, /哥哥/u, '房间里的收件说明用哥哥')
  assert.match(note, /看录屏/u, '告诉哥哥说这一句')
})

test('端到端：本地视频抽帧落进指定房间、写说明、不重抽', () => {
  const py = 'D:/Python311/python.exe'
  const ffmpeg = 'D:/ffmpeg/ffmpeg.exe'
  if (!existsSync(py) || !existsSync(ffmpeg)) return  // 环境不齐就跳过，不 fals 掉整套
  mkdirSync(TMP, { recursive: true })
  const room = join(TMP, 'room')
  const video = join(TMP, 'sample.mp4')
  mkdirSync(room, { recursive: true })
  const mk = spawnSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=15',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore' })
  assert.equal(mk.status, 0, '测试视频生成成功')

  const run = (args) => spawnSync(py, [join(TOOLS, 'video_frames.py'), ...args], {
    encoding: 'utf8', env: { ...process.env, CHENCHEN_ROOM: room },
  })
  const first = run(['--file', video, '--n', '4'])
  assert.equal(first.status, 0, first.stderr || first.stdout)
  const dir = join(room, '录屏', 'sample')
  assert.equal(existsSync(join(dir, '说明.txt')), true)
  assert.equal(readdirSync(dir).filter((x) => x.endsWith('.jpg')).length, 4, '抽出 4 帧')
  assert.match(readFileSync(join(dir, '说明.txt'), 'utf8'), /0[14]\.jpg/u)

  // 第二次不指定 --force：不重抽，直接报已有
  const second = run(['--file', video, '--n', '4'])
  assert.equal(second.status, 0)
  assert.match(second.stdout, /抽过了/u)
})
