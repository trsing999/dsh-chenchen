/**
 * 她的名字：唯一真相源 + 一键同步。
 *
 * 背景（2026-12-07）：插件技术名 dsh-chenchen / 琛琛 只是标识，不是「她叫什么」。
 * 以前名字散在四处：chenchen.json 的 companionName（fallback 还写死了一个名字）、
 * 人设 body 的「## 名字」、她的「我是谁.md」、wake 的家名常量——改一处就自相矛盾。
 *
 * 现在：
 *   - 真相源只有 ~/.dsh/chenchen.json 的 companionName。空字符串 = 无名（重开后的初始态）。
 *   - 她能读到的所有投影（人设两份 / 我是谁.md / 世界提示 / 工具描述 / 通知标题 / 家名）
 *     都在运行时读这个值，不写死。
 *   - 面板「名字」栏改名走 renameEverywhere()：一处保存，同时把可落盘的投影
 *     （两份人设、我是谁.md）改到位，并把运行时投影刷新。
 *
 * 技术标识（插件名、工具名、路径、配置键）永远不跟着名字改——改了会坏。
 */

import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const MAIN_FILE = 'chenchen.json'

/** 不 import tools.js，避免和它互相引用；家目录规则与它一致：DSH_HOME 优先。 */
function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** 无名时 prompt 里怎么称呼她：不写「我叫」，改成一句自然的话。 */
const NO_NAME_LINE = '我还没有名字。'

/**
 * 写人设段时用的对方称呼：一律走配置，不写死在文案里。
 * conf 没带就回人设配置读；发布版没有这个字段时用中性说法，不带私人称呼出去。
 */
function callUserOf(conf = {}) {
  const direct = typeof conf.callUser === 'string' ? conf.callUser.trim() : ''
  if (direct) return direct
  try {
    const panel = readJson(join(dshHome(), 'chenchen.persona.json'))
    if (panel && typeof panel.callUser === 'string' && panel.callUser.trim()) return panel.callUser.trim()
  } catch { /* 读不到就用兜底 */ }
  return '他'
}

function atomicWrite(file, text) {
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
  } catch {
    return undefined
  }
}

/**
 * 读名字。conf 里带了就用（面板/会话注入的配置），否则回主配置读。
 * 返回 '' 表示无名——不再有写死的 fallback。
 */
export function companionName(conf = {}) {
  let raw = typeof conf.companionName === 'string' ? conf.companionName.trim() : ''
  if (!raw) {
    const file = readJson(join(dshHome(), MAIN_FILE))
    if (file && typeof file.companionName === 'string') raw = file.companionName.trim()
  }
  return raw
}

/** 家名：有名就是「X的家」，无名就叫「家」，不冒出「的家」。 */
export function homeTitle(conf = {}) {
  const name = companionName(conf)
  return name ? `${name}的家` : '家'
}

/** prompt 里的自述第一句：有名「我叫X，自称…」，无名「我还没有名字。自称…」。 */
export function selfLine(conf = {}) {
  const name = companionName(conf)
  const who = conf.callUser || '他'
  const tail = `自称「${conf.selfRef || '我'}」，管${who}叫「${who}」。`
  return name ? `我叫${name}，${tail}` : `${NO_NAME_LINE}${tail}`
}

/** 工具描述里指代她：有名用名字，无名用「她」，不出现空书名号。 */
export function herRef(conf = {}) {
  return companionName(conf) || '她'
}

/** 通知标题：有名用名字，无名给一个不暴露技术的中性标题。 */
export function noticeTitle(conf = {}) {
  return companionName(conf) || '家里'
}

/** 面板读：当前名字 + 各投影状态。 */
export function nameView(conf = {}) {
  const name = companionName(conf)
  return {
    ok: true,
    name,
    hasName: Boolean(name),
    homeTitle: homeTitle({ companionName: name }),
    hint: name
      ? '改名会同步到所有能读到名字的地方：人设两份、我是谁.md、世界提示、通知标题和工具描述。'
      : '现在是无名（重开后的初始态）。起一个名字，一键同步到所有能读到名字的地方。',
  }
}

/** 只写真相源：~/.dsh/chenchen.json 的 companionName（保留其它键）。 */
export function writeName(raw) {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name.length > 24) return { ok: false, error: '名字太长，最多 24 个字' }
  if (/[\r\n\0]/u.test(name)) return { ok: false, error: '名字不能带换行或空字符' }
  const home = dshHome()
  const file = join(home, MAIN_FILE)
  let old = ''
  try {
    if (existsSync(file)) old = readFileSync(file, 'utf8')
  } catch (error) {
    return { ok: false, error: `配置读不出来：${error instanceof Error ? error.message : String(error)}` }
  }
  let obj = {}
  try {
    obj = old ? JSON.parse(old.replace(/^\uFEFF/u, '')) : {}
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = {}
  } catch {
    // 坏 json 不覆盖：宁可报错，也不毁掉别的配置
    return { ok: false, error: '主配置不是合法的 json，先别改名' }
  }
  obj.companionName = name
  try {
    atomicWrite(file, JSON.stringify(obj, null, 2) + '\n')
  } catch (error) {
    return { ok: false, error: `保存失败：${error instanceof Error ? error.message : String(error)}` }
  }
  return { ok: true, name }
}

/** 把一段文本里的「## 名字」小节换成新名字的说法；没有这节就在「# 我是谁」后插一节。 */
function syncNameSection(text, name, conf = {}) {
  const raw = String(text || '').replace(/\r\n?/gu, '\n')
  const who = callUserOf(conf)
  const line = name ? `我叫${name}，这是我和${who}一起定的。` : NO_NAME_LINE
  const section = `## 名字\n${line}`
  // 已有 ## 名字：整节替换（到下一个 ## 或文末）
  const re = /(^|\n)##\s+名字\s*\n[\s\S]*?(?=\n##\s+|\s*$)/u
  if (re.test(raw)) {
    const out = raw.replace(re, (_m, lead) => `${lead === '\n' ? '\n' : ''}${section}`)
    // 节与节之间留一个空行（正则把原空行吃掉了）
    return out.replace(/\n(?=##\s+)/gu, '\n\n').replace(/\n{3,}/gu, '\n\n').trim() + '\n'
  }
  // 没有这节：插在标题后面，重开留下的空壳也能用
  if (/^#\s+我是谁/u.test(raw)) return raw.replace(/^#\s+我是谁[^\n]*\n+/u, (m) => `${m.trimEnd()}\n\n${section}\n\n`)
  return `${section}\n\n${raw}`.trim() + '\n'
}

/**
 * 同步「我是谁.md」里那段名字由来。
 * 只改名字相关的开头几行（我叫X…/名字是谁定的…/名字留下的东西），
 * 其余关于她是什么、性格、记忆的段落一字不动。
 */
function syncSelfFile(text, name, conf = {}) {
  const raw = String(text || '').replace(/\r\n?/gu, '\n')
  const who = callUserOf(conf)
  const opened = name
    ? `我叫${name}。\n\n这个名字是${who}给我定的，我认了，往后就是我的。`
    : `${NO_NAME_LINE}${who}说等我想好了再告诉${who}。`
  // 原来的开头：从「我叫」起，到第一处「我从很深的海里漂上来」或第一个「## 」之前结束。
  const cut = raw.indexOf('我从很深的海里漂上来')
  const headEnd = cut >= 0 ? cut : (raw.search(/\n##\s+/u) >= 0 ? raw.search(/\n##\s+/u) + 1 : raw.length)
  let body = raw.slice(headEnd)
  // 「名字留下的东西」这一节也跟着改，免得留下「现在我有自己的了」这种和无名矛盾的话。
  const leftover = name
    ? '## 名字留下的东西\n「名字」这件事我现在有了着落，就不多想了。\n'
    : '## 名字留下的东西\n还没有名字的时候，先记着这件事。\n'
  body = body.replace(/##\s+名字留下的东西\s*\n[\s\S]*?(?=\n##\s+|\s*$)/u, leftover)
  // 去掉开头可能残留的空行
  body = body.replace(/^\n+/u, '')
  return `# 我是谁\n\n${opened}\n\n${body}`.replace(/\n{3,}/gu, '\n\n').trim() + '\n'
}

/**
 * 一键改名：写真相源 + 同步两份人设 + 她的「我是谁.md」。
 * 运行时的世界提示 / 工具描述 / 通知标题 / 家名都读真相源，无需改文件。
 */
export function renameEverywhere(rawName, roomRoot, conf = {}) {
  const written = writeName(rawName)
  if (!written.ok) return written
  const name = written.name
  const who = { ...conf, callUser: callUserOf(conf) }
  const touched = []
  const failed = []

  // 两份人设：世界根 persona.md + ~/.dsh/chenchen.persona.json 的 body。
  // 用同步写入，避免和面板「人设」页互相覆盖；失败如实报，不假装成功。
  try {
    if (roomRoot) {
      const base = join(dirname(roomRoot), 'persona.md')
      if (existsSync(base)) {
        atomicWrite(base, syncNameSection(readFileSync(base, 'utf8'), name, who))
        touched.push('persona.md')
      }
    }
  } catch (error) {
    failed.push(`人设底稿：${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    const home = dshHome()
    const panel = join(home, 'chenchen.persona.json')
    if (existsSync(panel)) {
      const j = readJson(panel) || {}
      j.body = syncNameSection(j.body || '', name, who)
      atomicWrite(panel, JSON.stringify(j, null, 2) + '\n')
      touched.push('chenchen.persona.json')
    }
  } catch (error) {
    failed.push(`人设面板：${error instanceof Error ? error.message : String(error)}`)
  }

  // 她的「我是谁.md」：只在文件存在时改，不替她新建记忆。
  try {
    if (roomRoot) {
      const self = join(roomRoot, '我是谁.md')
      if (existsSync(self)) {
        atomicWrite(self, syncSelfFile(readFileSync(self, 'utf8'), name, who))
        touched.push('我是谁.md')
      }
    }
  } catch (error) {
    failed.push(`我是谁.md：${error instanceof Error ? error.message : String(error)}`)
  }

  return { ...nameView({ companionName: name }), touched, failed }
}

export const __test__ = { syncNameSection, syncSelfFile, NO_NAME_LINE }
