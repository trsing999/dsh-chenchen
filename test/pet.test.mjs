/**
 * 桌宠通道的离线单测：动作清单读取、名字模糊匹配、连不上时的说法。
 * 不真去动桌宠——这层不是它的测试集。跑法：node test/pet.test.mjs
 *
 * 2026-12-05：改成自包含的沙盘 HOME。以前这几条会读真机 ~/.dsh/chenchen.json
 * （里面写着 petBase=18930，桌宠可能真在跑），于是「端口可以配」和「连不上」
 * 两条断言都跟着真机状态飘，甚至有可能真去点一下桌宠。现在：
 *   - 动作清单用真素材配置的一个**只读副本**；
 *   - petBase 写死成没人听的 127.0.0.1:1；
 *   - 端口断言顺带把「真配置优先于启动快照」这条真规则测了。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const REAL_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const REAL_PROFILES = join(REAL_HOME, 'profiles')

// 找真机那份桌宠素材配置；找不到就留空，下面的用例会明确报出来。
let realConfig = ''
try {
  for (const entry of readdirSync(REAL_PROFILES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(REAL_PROFILES, entry.name, 'node_modules', 'dsh-pet', 'assets', 'config.jsonc')
    if (existsSync(file)) {
      realConfig = file
      break
    }
  }
} catch {
  /* profiles 不存在就走兜底 */
}

const SANDBOX = mkdtempSync(join(tmpdir(), 'cc-pet-'))
const ASSETS_DIR = join(SANDBOX, 'profiles', 'desktop', 'node_modules', 'dsh-pet', 'assets')
mkdirSync(ASSETS_DIR, { recursive: true })
if (realConfig) copyFileSync(realConfig, join(ASSETS_DIR, 'config.jsonc'))
const CFG_FILE = join(SANDBOX, 'chenchen.json')
writeFileSync(CFG_FILE, JSON.stringify({ petBase: 'http://127.0.0.1:1', petId: 'main' }))
process.env.DSH_HOME = SANDBOX

// conf.petAssets 是 findPetAssets 的第一优先，双保险：profiles 扫不到也能认出动作。
const CONF = realConfig ? { petAssets: realConfig } : {}

const petMod = await import('../lib/pet.js')
const { ALIASES, act, animNames, candidatePorts, endpoint, looksLikeWrap, matchAnim, offLimitsWhileBusy, stepName, stripJsonComments, startActivity } = petMod
const { ACTIVITIES } = petMod.__test__

/** 一段活动里所有候选名摊平，方便断言「有没有混进睡觉那套」。 */
const flat = (steps) => steps.flatMap((s) => s.names || (s.name ? [s.name] : []))

test('动作清单读得到，且和菜单里点得到的一致', () => {
  const names = animNames(CONF)
  assert.ok(names.length > 50, `动作太少：${names.length}（真素材配置没找到？${realConfig || '没找到'}）`)
  for (const must of ['待机呼吸休闲', '螃蟹走路', '原地专心玩魔方', '睡觉-开始']) {
    assert.ok(names.includes(must), `清单里应该有「${must}」`)
  }
})

test('名字对不上时按大意找', () => {
  const names = animNames(CONF)
  assert.equal(matchAnim('原地专心玩魔方', names), '原地专心玩魔方')
  assert.equal(matchAnim('跳舞', names), '轻快摇摆舞')
  assert.equal(matchAnim('走两步', names), '螃蟹走路')
  assert.equal(matchAnim('伸个懒腰', names), '超大伸懒腰')
  assert.equal(matchAnim('不存在的动作xyz', names), null)
  assert.equal(matchAnim('', names), null)
})

test('别名表里每个动作都真的存在（配置换了就露馅）', () => {
  const names = animNames(CONF)
  const missing = []
  for (const [word, list] of Object.entries(ALIASES)) {
    if (!list.some((name) => names.includes(name))) missing.push(`${word} → ${list.join(' / ')}`)
  }
  assert.deepEqual(missing, [], `别名表指向了不存在的动作：${missing.join('；')}`)
})

test('jsonc 去注释不碰字符串里的斜杠', () => {
  const text = '{ "a": "http://x//y", // 注释\n "b": 1 /* 块 */ }'
  assert.deepEqual(JSON.parse(stripJsonComments(text)), { a: 'http://x//y', b: 1 })
})

test('端口可以配，chenchen.json 里的 petBase 说了算', () => {
  const live = endpoint({})
  assert.ok(live.endsWith('/dsh-pet-7340'))
  assert.equal(live, 'http://127.0.0.1:1/dsh-pet-7340', '沙盘里写的 petBase 要当场生效')
  // 真配置压过插件启动时的快照 —— 2026-11-24 修过的那个 bug（总控把 petBase 改回去了，
  // 插件还拿着旧 conf.petBase，她就一直叫不动自己）。
  assert.equal(endpoint({ petBase: 'http://127.0.0.1:9000/' }), live)
  assert.equal(endpoint({ petPort: 8080 }), live)
  // 真配置没写的时候，才轮到插件配置说话。
  renameSync(CFG_FILE, `${CFG_FILE}.off`)
  try {
    assert.equal(endpoint({ petBase: 'http://127.0.0.1:9000/' }), 'http://127.0.0.1:9000/dsh-pet-7340')
    assert.equal(endpoint({ petPort: 8080 }), 'http://127.0.0.1:8080/dsh-pet-7340')
  } finally {
    renameSync(`${CFG_FILE}.off`, CFG_FILE)
  }
})

test('候选端口去重，明说的排最前', () => {
  const ports = candidatePorts({ petPort: 12345 })
  assert.equal(ports[0], 12345)
  assert.equal(new Set(ports).size, ports.length)
  assert.ok(ports.every((port) => Number.isInteger(port) && port > 0 && port < 65536))
})

test('桌宠没起来时，act 不装作成功', async () => {
  // 沙盘 petBase 就是 127.0.0.1:1，连接被拒，走「连不上」那条路，不会真去点桌宠。
  const r = await act({}, '跳舞')
  assert.equal(r.ok, false)
  assert.match(r.text, /连不上|没动成/u)
})

test('没有的那种活动直接拒绝，不会装作安排上了', () => {
  const r = startActivity({}, '跑马拉松')
  assert.equal(r.ok, false)
  assert.match(r.text, /没有这种活动/u)
})

test('收工是单独一段，不是睡觉——她收手时不该说「我睡啦」', () => {
  assert.ok(ACTIVITIES.wrap, 'wrap 得在活动表里')
  assert.equal(ACTIVITIES.wrap.label, '收工')
  const names = flat(ACTIVITIES.wrap.steps)
  assert.equal(names.includes('睡觉-开始'), false, '收工不许用睡觉那套动画')
  assert.equal(names.includes('sleep'), false, '英文那套的 sleep 也不许用')
  assert.ok(names.includes('stand'), '演完回站好待机，人还醒着')
  for (const w of ['收工', '歇一会儿', '歇会', '歇一下', '告一段落', '不折腾了']) {
    assert.equal(looksLikeWrap(w), true, `${w} 该认成收工`)
  }
  for (const w of ['跳舞', '收红包', '散步', '睡啦']) {
    assert.equal(looksLikeWrap(w), false, `${w} 不该认成收工`)
  }
})

// 桌宠身上那套动作换过好几回：素材包是 109 个中文名，现在跑着的 2D 身体只有 37 个英文名。
// 编排里写死名字的话，换一套就整段白演（2026-12-08：'idle' 还被按字配成了 'surprised'）。
test('两套身体：每段活动的每一步都落得下，且不会配到不相干的动作', () => {
  const chinese = animNames(CONF) // 素材包那套
  const english = ['stand', 'jump', 'hop', 'look', 'turn', 'nod', 'shake', 'spin', 'sit', 'sleep', 'dizzy',
    'walk', 'run', 'wave', 'bow', 'shiver', 'flap', 'dance', 'neutral', 'happy', 'wink', 'love', 'shy',
    'surprised', 'angry', 'sad', 'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered',
    'scared', 'excited', 'cry', 'confused']
  for (const [kind, plan] of Object.entries(ACTIVITIES)) {
    for (const step of plan.steps) {
      if (step.go) continue
      const cn = stepName(step, chinese)
      const en = stepName(step, english)
      assert.ok(cn, `${kind} 在中文那套上没落下：${JSON.stringify(step.names)}`)
      assert.ok(en, `${kind} 在英文那套上没落下：${JSON.stringify(step.names)}`)
      assert.notEqual(en, 'surprised', `${kind} 落在了震惊脸上：${JSON.stringify(step.names)}`)
      assert.notEqual(en, 'cry', `${kind} 落在了哭脸上：${JSON.stringify(step.names)}`)
    }
  }
  // 英文名不再走按字母重合那条兜底
  assert.equal(matchAnim('idle', english), null)
  assert.equal(matchAnim('stretch', english), null)
})

// 2026-12-08：她一边写一边睡下了——「两件事不能同时登记」只挡住了另一件"活儿"，
// 身体动作（睡、收工、跑开）根本没算在里头。这里把那条边界钉住。
test('手上有事没收尾时，睡下 / 收工 / 走开都不做，说话和看自己不受影响', () => {
  for (const action of ['sleep', 'wrap', 'come', 'go', 'stroll', 'dance']) {
    assert.ok(offLimitsWhileBusy(action, ''), `${action} 该被拦下来`)
  }
  // 用 act 说一个词也一样：睡觉、打盹、歇一会儿都算"像已经歇了"
  assert.ok(offLimitsWhileBusy('act', '睡觉'))
  assert.ok(offLimitsWhileBusy('act', '歇一会儿'))
  assert.ok(offLimitsWhileBusy('act', '收工'))
  // 表情、说话、看自己这些不改变"我在干什么"，照常可用
  for (const action of ['say', 'look', 'wake', 'list']) {
    assert.equal(offLimitsWhileBusy(action, ''), '', `${action} 不该拦`)
  }
  // 另起一件事的（跳舞、出去逛）也算，在屋里挪两步不算
  assert.ok(offLimitsWhileBusy('act', '跳舞'))
  assert.ok(offLimitsWhileBusy('act', '出去逛一圈'))
  for (const name of ['开心', '害羞', '走两步', '收红包']) {
    assert.equal(offLimitsWhileBusy('act', name), '', `act「${name}」不该拦`)
  }
})
