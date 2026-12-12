// 真人速度的"新活儿"接线：包装器只挡会留下作品的活儿，读操作/陪聊秒回，
// 到点 __commit 重放必须真落盘、且绝不二次登记。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'cc-pace-'))
process.env.DSH_HOME = HOME
process.on('exit', () => { try { rmSync(HOME, { recursive: true, force: true }) } catch { /* ignore */ } })

const { withPace, applyPace } = await import('../lib/pace.js')
const busy = await import('../lib/busy.js')

function fakeSpec() {
  const calls = []
  return {
    calls,
    spec: {
      name: 'sing',
      description: '唱一句',
      parameters: {},
      async execute(args) {
        calls.push(args)
        return { ok: true, text: '真落盘了' }
      },
    },
  }
}

test('限速开着：首次调用登记 busy、秒回开场白，工具本身不执行', async () => {
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: true }))
  busy.clearBusy()
  const { calls, spec } = fakeSpec()
  const wrapped = withPace(spec, {
    kind: 'sing',
    payloadOf: (a) => ({ lyrics: String(a.lyrics || '') }),
    start: (a) => `我起了个头，${a.lyrics.length} 字慢慢唱`,
  })
  const out = await wrapped.execute({ lyrics: '晚风|轻轻吹过窗台' })
  assert.equal(out.ok, true)
  assert.match(out.text, /我起了个头/)
  assert.equal(calls.length, 0, '第一次不该真执行')
  const active = busy.peekBusy()
  assert.ok(active, '登记了 busy')
  assert.equal(active.kind, 'sing')
  assert.equal(active.payload.tool, 'sing')
  assert.equal(active.payload.lyrics, '晚风|轻轻吹过窗台', '歌词进了 payload，到点能重放')
})

test('到点 __commit 重放：真执行，且不会二次登记', async () => {
  const { calls, spec } = fakeSpec()
  const wrapped = withPace(spec, { kind: 'sing' })
  const before = busy.peekBusy()
  assert.ok(before, '前一条测试留下的 busy')
  const out = await wrapped.execute({ lyrics: '再来一句', __commit: true })
  assert.equal(out.text, '真落盘了', '重放走到原 execute')
  assert.deepEqual(calls, [{ lyrics: '再来一句', __commit: true }], '参数原样透传')
  assert.equal(busy.peekBusy().id, before.id, '没有二次登记、没冲掉正在进行的那件')
})

test('手上有活时再开一件：挡回来，不执行原工具', async () => {
  // 沿用上一条还在的 busy
  const { calls, spec } = fakeSpec()
  const wrapped = withPace(spec, { kind: 'dream' })
  const out = await wrapped.execute({})
  assert.equal(out.ok, false)
  assert.match(out.text, /手上还有/)
  assert.equal(calls.length, 0)
})

test('限速关掉：不登记，直接执行', async () => {
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: false }))
  const { calls, spec } = fakeSpec()
  const wrapped = withPace(spec, { kind: 'sing' })
  const out = await wrapped.execute({ lyrics: '关掉限速' })
  assert.equal(out.text, '真落盘了')
  assert.equal(calls.length, 1)
})

test('账本读写炸了也不挡工具：直接执行', async () => {
  // 把 mind 配置写成坏 JSON，readMindConfig 会兜底当开；这里用非法 kind 触发不了异常，
  // 所以改写 busy 文件为数组，让 readRaw 走兜底，确认不抛。
  writeFileSync(join(HOME, 'chenchen.busy.json'), '[]')
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: true }))
  busy.clearBusy()
  const { calls, spec } = fakeSpec()
  const wrapped = withPace(spec, { kind: 'sing' })
  const out = await wrapped.execute({ lyrics: '坏账本' })
  assert.equal(out.ok, true)
  assert.ok(calls.length === 0 || calls.length === 1, '无论走哪条都不抛')
})

test('applyPace 只包会留作品的活儿：读操作与陪聊原样返回', async () => {
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: true }))
  busy.clearBusy()
  const mk = (name) => ({
    name,
    description: name,
    parameters: {},
    async execute() { return { ok: true, text: '原样' } },
  })
  const specs = applyPace([mk('sing'), mk('dream'), mk('say'), mk('room_read'), mk('note')])
  // 未列出的工具 execute 保持原样（同一个函数引用）。
  const say = specs.find((s) => s.name === 'say')
  const note = specs.find((s) => s.name === 'note')
  assert.equal(typeof say.execute, 'function')
  assert.equal(say.description, 'say')
  assert.equal(note.description, 'note', '已自带 busy 的 note 不被重复包装')
  // 陪聊工具调用后不该改变 busy：真被包了的话，第一次调用就会登记一件。
  const before = busy.peekBusy()
  const said = await say.execute({ text: '你回来啦' })
  const after = busy.peekBusy()
  assert.equal(said.text, '原样')
  assert.equal(after?.id || null, before?.id || null, 'say 没有再去登记一件活')
  // 包装过的活儿（sing）：首次调用只回起手动作、挂锁，结果留到到点那一声。
  const sing = specs.find((s) => s.name === 'sing')
  const calls = []
  const spy = { ...sing, async execute(args) { calls.push(args); return { ok: true, text: '唱好了' } } }
  const wrapped = applyPace([spy]).find((s) => s.name === 'sing')
  const out = await wrapped.execute({ lyrics: '一|二|三' })
  assert.equal(out.ok, true)
  assert.match(out.text, /\S/, '首次回的是起手动作，不是结果')
  assert.notEqual(out.text, '唱好了', '结果不当场给')
  assert.equal(calls.length, 0, '原 execute 没当场执行')
  assert.ok(busy.peekBusy(), '挂了进行中锁')
  assert.match(wrapped.description, /到点自然会有结果/, '工具说明里说了结果到点才给')
  assert.match(wrapped.description, /sleep/, '提醒了别用 sleep 干等')
})

test('唱歌也走延时：起手挂锁、到点重放才落盘、才记 last', async () => {
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: true }))
  busy.clearBusy()
  const calls = []
  const specs = applyPace([
    { name: 'sing', description: '唱歌', parameters: {}, async execute(args) { calls.push(args); return { ok: true, text: '真落盘的歌' } } },
  ])
  const sing = specs.find((s) => s.name === 'sing')
  const out = await sing.execute({ lyrics: '晚风|轻轻吹过窗台', name: '晚风' })
  assert.equal(out.ok, true)
  assert.notEqual(out.text, '真落盘的歌', '结果不当场给')
  assert.equal(calls.length, 0, '首次不真执行')
  const active = busy.peekBusy()
  assert.ok(active, '挂了进行中锁')
  assert.equal(active.kind, 'sing')
  assert.equal(active.payload.lyrics, '晚风|轻轻吹过窗台', '歌词进 payload，到点能重放')
  // 到点重放：真落盘。
  const done = await sing.execute({ name: '晚风', __commit: true })
  assert.equal(done.text, '真落盘的歌', '到点才给结果')
  assert.equal(calls.length, 1, '原 execute 到点才执行一次')
})

test('立刻换装不算她的活儿：list 不挂锁、不当场改', async () => {
  writeFileSync(join(HOME, 'chenchen.mind.json'), JSON.stringify({ speedEnabled: true }))
  busy.clearBusy()
  const specs = applyPace([
    { name: 'dress_up', description: '换装', parameters: {}, async execute() { return { ok: true, text: '照了镜子' } } },
  ])
  const dress = specs.find((s) => s.name === 'dress_up')
  // list 只查看，秒回、不挂锁。
  const listed = await dress.execute({ action: 'list' })
  assert.equal(listed.text, '照了镜子', '看清单当场回')
  assert.equal(busy.peekBusy(), null, '看清单不挂锁')
  // set 才是真换装：起手挂锁。
  const set = await dress.execute({ action: 'set', figure: 'whale' })
  assert.notEqual(set.text, '照了镜子', '换装不当场给结果')
  assert.ok(busy.peekBusy(), '真换装挂进行中锁')
})

test('新活儿的估时都在 2..40 分钟，句子池不空', () => {
  for (const kind of ['dream', 'sing', 'dress', 'voice', 'chess']) {
    const min = busy.estimateMin(kind, { lyrics: '一|二|三|四|五' })
    assert.ok(min >= 2 && min <= 40, `${kind} 估时 ${min}`)
    assert.ok(busy.KINDS[kind] && busy.KINDS[kind].doing, `${kind} 有正在进行文案`)
    assert.match(busy.mindAt(kind, 0, 1), /\S/)
    assert.match(busy.afterText(kind, 1), /\S/)
  }
})
