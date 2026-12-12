/**
 * B站扫码登录 —— 照搬 soulmate-bili/auth 的链路（dsh-plugin-whale-soulmate）。
 *
 * 流程与 soulmate 完全一致：
 *  1. qr_start：passport /x/passport-login/web/qrcode/generate → qrcode_key + url，
 *     用 qrcode 包把 url 生成可扫的 data URL（<img> 直接显示）。
 *  2. qr_poll：passport /x/passport-login/web/qrcode/poll?qrcode_key=...，
 *     data.code: 0=confirmed / 86101=pending / 86090=scanned / 86038=expired。
 *  3. confirmed：从 Set-Cookie 取 SESSDATA + bili_jct，先过 /x/web-interface/nav 校验，
 *     校验通过才原子写凭据（verify-then-atomic-write；过期/取消/失败都不碰磁盘）。
 *
 * 凭据落在 ~/.dsh/bili/session.json（bili_login.py / bili_account.py 共用这一份），
 * 额外字段 biliJct/mid/uname/buvid3 它们不认也不影响。
 * 公共接口只回脱敏状态，绝不回传 SESSDATA / bili_jct 原文。
 * 刷取频率/条数、投币/点赞/评论开关存 ~/.dsh/chenchen.bili.json 的 config 段。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { dshHome } from './tools.js'

const require = createRequire(import.meta.url)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 soulmate-bili-auth/0.1 (chenchen)'
const PASSPORT = 'https://passport.bilibili.com'
const API = 'https://api.bilibili.com'

const HOME = homedir()
const FILE = join(HOME, '.dsh', 'chenchen.bili.json')
const SESSION_FILE = join(HOME, '.dsh', 'bili', 'session.json')
const DEFAULTS = {
  scanEveryMin: 30,   // 多久刷一次（分钟）
  perScan: 5,         // 一次刷几条
  allowCoin: false,   // 允许投币（默认关）
  allowLike: false,   // 允许点赞（默认关）
  allowComment: false,// 允许发评论（默认关）
  // 看什么：分区白名单（空=全部），以及要不要从哥哥的账号里只读挑线索。
  // 挑到的视频会用她自己的话标一句来源（"你收藏里的"…），是真事，能跟他接上话；
  // 只读——不写观看历史、不点赞、不评论、不发弹幕，哥哥的账号不会被改动。
  sections: [],       // 允许的分区名数组，空表示不限制
  useFavs: false,     // 从哥哥收藏里挑
  useToview: false,   // 从哥哥稍后再看里挑
  useHistory: false,  // 从哥哥观看历史里挑
  useFollows: false,  // 从哥哥关注的UP最新动态里挑
}

/** 可选分区（与 bili_look.py 的 POOL 对齐），面板只让勾这些。 */
export const BILI_SECTIONS = ['时尚', '动画', '舞蹈', '生活', '科技', '美食', '音乐', '影视', '鬼畜', '纪录片', '知识', '运动']

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const num = (v, fb) => (Number.isFinite(Number(v)) ? Number(v) : fb)
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const errMsg = (err) => (err instanceof Error ? err.message : String(err))

function mask(v) {
  const s = str(v)
  if (!s) return ''
  if (s.length <= 6) return s[0] + '***'
  return s.slice(0, 3) + '***' + s.slice(-3)
}

function readJson(file) {
  try {
    if (!existsSync(file)) return {}
    const j = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
  } catch { return {} }
}

function atomicWrite(file, obj) {
  const dir = dirname(file)
  try { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }) } catch { /* 目录一般在 */ }
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* Windows 上 chmod 有限，尽力而为 */ }
  try { require('node:fs').renameSync(tmp, file) } catch { writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 }) }
}

function readAll() { return readJson(FILE) }
function readSession() { return readJson(SESSION_FILE) }
function writeAll(j) { atomicWrite(FILE, j) }
function writeSession(s) { atomicWrite(SESSION_FILE, s) }

/* ---------------- 公共：脱敏状态 / 配置 ---------------- */

/** 面板可见的脱敏状态：只有布尔和掩码，没有凭据原文。 */
export function biliStatus() {
  const j = readAll()
  const s = readSession()
  const sessdata = s.sessdata || j.sessdata || ''
  const biliJct = s.biliJct || s.bili_jct || j.biliJct || ''
  const uid = s.mid || s.uid || j.uid || ''
  const uname = s.uname || j.uname || ''
  return {
    ok: true,
    loggedIn: Boolean(sessdata),
    hasSessdata: Boolean(sessdata),
    hasCsrf: Boolean(biliJct),
    uidMasked: mask(uid),
    uname: str(uname).slice(0, 32),
    config: { ...DEFAULTS, ...(j.config && typeof j.config === 'object' ? j.config : {}) },
  }
}

/** 面板可见的互动配置（给 python 判断能不能投币/点赞/评论）。 */
export function biliConfig() {
  const j = readAll()
  return { ...DEFAULTS, ...(j.config && typeof j.config === 'object' ? j.config : {}) }
}

/** 上次真去刷一趟的时间（ISO 串），没刷过返回空。跟配置同一份文件，单一真相源。 */
export function lastBrowseAt() {
  const v = readAll().lastBrowseAt
  return typeof v === 'string' ? v : ''
}

/** 真刷完一趟才记时间。读-改-写，不碰 config 段，免得把面板刚设的值冲掉。 */
export function markBrowsedAt(now = Date.now()) {
  const j = readAll()
  j.lastBrowseAt = new Date(now).toISOString()
  writeAll(j)
  return true
}

/** 更新刷取/互动配置；只认已知键，范围夹紧。 */
export function saveBiliConfig(input = {}) {
  const j = readAll()
  const c = { ...DEFAULTS, ...(j.config && typeof j.config === 'object' ? j.config : {}) }
  if (input.scanEveryMin !== undefined) c.scanEveryMin = clamp(Math.round(num(input.scanEveryMin, DEFAULTS.scanEveryMin)), 5, 720)
  if (input.perScan !== undefined) c.perScan = clamp(Math.round(num(input.perScan, DEFAULTS.perScan)), 1, 30)
  for (const k of ['allowCoin', 'allowLike', 'allowComment']) {
    if (input[k] !== undefined) c[k] = input[k] === true
  }
  for (const k of ['useFavs', 'useToview', 'useHistory', 'useFollows']) {
    if (input[k] !== undefined) c[k] = input[k] === true
  }
  if (input.sections !== undefined) {
    const wanted = Array.isArray(input.sections) ? input.sections : []
    c.sections = [...new Set(wanted.filter((s) => BILI_SECTIONS.includes(str(s))))].slice(0, BILI_SECTIONS.length)
  }
  j.config = c
  writeAll(j)
  return { ok: true, config: c }
}

/** 给 python 抓取脚本用的 Cookie 头（只在本地进程间传，不出网、不上面板）。 */
export function biliCookieHeader() {
  const s = readSession()
  const j = readAll()
  const sessdata = s.sessdata || j.sessdata
  const biliJct = s.biliJct || s.bili_jct || j.biliJct
  const uid = s.mid || s.uid || j.uid
  const parts = []
  if (sessdata) parts.push(`SESSDATA=${sessdata}`)
  if (biliJct) parts.push(`bili_jct=${biliJct}`)
  if (uid) parts.push(`DedeUserID=${uid}`)
  if (s.buvid3 || j.buvid3) parts.push(`buvid3=${s.buvid3 || j.buvid3}`)
  return parts.join('; ')
}

/* ---------------- soulmate 同款：cookie / nav / qrcode ---------------- */

// 照搬 soulmate-bili/auth/cookie.mjs 的解析（Set-Cookie / 分号串都吃）。
function parseBiliCookieText(input) {
  const out = { sessdata: '', biliJct: '', uid: '', buvid3: '' }
  const lines = Array.isArray(input) ? input : [str(input)]
  for (const line of lines) {
    for (const chunk of str(line).split(/[\n\r;]+/u)) {
      const raw = chunk.trim()
      if (!raw) continue
      const first = raw.split(';')[0] ?? raw
      const eq = first.indexOf('=')
      if (eq <= 0) continue
      const k = first.slice(0, eq).trim()
      const v = first.slice(eq + 1).trim()
      if (k === 'SESSDATA') out.sessdata = v
      else if (k === 'bili_jct') out.biliJct = v
      else if (k === 'DedeUserID') out.uid = v
      else if (k === 'buvid3') out.buvid3 = v
    }
  }
  return out
}

function collectSetCookies(res) {
  if (!res || !res.headers) return []
  if (typeof res.headers.getSetCookie === 'function') {
    const list = res.headers.getSetCookie()
    if (Array.isArray(list) && list.length) return list
  }
  const single = res.headers.get?.('set-cookie')
  if (!single) return []
  if (single.includes('SESSDATA=') || single.includes('bili_jct=')) {
    return single.split(/,(?=\s*[A-Za-z0-9_]+=)/u)
  }
  return [single]
}

async function passportJson(path, opts = {}) {
  const fetchImpl = globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('no fetch')
  const url = `${PASSPORT}${path}`
  const res = await fetchImpl(url, {
    headers: {
      'user-agent': UA,
      referer: 'https://www.bilibili.com/',
      accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!res?.ok) throw new Error(`HTTP ${res?.status ?? '?'} for ${path}`)
  const body = await res.json()
  return { res, body }
}

// 照搬 soulmate-bili/auth/nav.mjs：isLogin 校验。
async function fetchBiliNav(fields) {
  const cookie = `SESSDATA=${fields.sessdata}` + (fields.biliJct ? `; bili_jct=${fields.biliJct}` : '')
  try {
    const res = await fetch(`${API}/x/web-interface/nav`, {
      headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', accept: 'application/json, text/plain, */*', cookie },
      signal: AbortSignal.timeout(15000),
    })
    if (!res?.ok) return { ok: false, code: 'http_error', error: `HTTP ${res?.status ?? '?'}` }
    const body = await res.json()
    if (!body || typeof body !== 'object') return { ok: false, code: 'bad_response', error: 'nav 返回非 JSON' }
    if (body.code !== undefined && body.code !== 0) return { ok: false, code: 'nav_error', error: `nav code ${body.code}` }
    const data = body.data ?? {}
    const loggedIn = data.isLogin === true || Boolean(data.mid && data.isLogin !== false)
    const uid = data.mid != null ? String(data.mid) : ''
    return { ok: true, loggedIn: Boolean(loggedIn && uid), uid, uname: str(data.uname || data.name || '') }
  } catch (e) {
    return { ok: false, code: 'nav_failed', error: errMsg(e) }
  }
}

// 照搬 soulmate-bili/auth/qr-svg.mjs：qrcode → data URL。
// 关键修复：qrcode 包在 ~/.dsh/profiles/desktop/node_modules（上次找错路径导致出码失败）。
function loadQr() {
  const candidates = [
    join(HOME, '.dsh', 'profiles', 'desktop', 'node_modules', 'qrcode'),
    join(HOME, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-plugin-whale-soulmate', 'node_modules', 'qrcode'),
    join(HOME, '.dsh', 'profiles', 'desktop', 'node_modules'),
  ]
  for (const p of candidates) {
    try { return require(p) } catch { /* 试下一个 */ }
  }
  try { return require('qrcode') } catch { return null }
}

async function encodeQrDataUrl(text, width = 240) {
  const QRCode = loadQr()
  if (!QRCode) throw new Error('没找到 qrcode 包')
  return QRCode.toDataURL(str(text), {
    margin: 2, width, errorCorrectionLevel: 'M',
    color: { dark: '#1a1a1a', light: '#ffffff' },
  })
}

// 照搬 soulmate 的 mapQrPollCode。
export function mapQrStatus(code) {
  const n = Number(code)
  if (n === 0) return 'confirmed'
  if (n === 86101) return 'pending'
  if (n === 86090) return 'scanned'
  if (n === 86038) return 'expired'
  return 'unknown'
}

/* ---------------- soulmate 同款：qr_start / qr_poll ---------------- */

/** 扫码第一步：拿 qrcode_key 和登录 URL，生成可扫的 data URL。 */
export async function biliQrStart() {
  try {
    const { body } = await passportJson('/x/passport-login/web/qrcode/generate')
    if (!body || body.code !== 0 || !body.data?.qrcode_key) {
      return { ok: false, error: `出码失败：code ${body?.code} ${str(body?.message || body?.msg)}`.trim() }
    }
    const url = str(body.data.url)
    const qrcodeKey = str(body.data.qrcode_key)
    try {
      const qr = await encodeQrDataUrl(url, 240)
      return { ok: true, qrcodeKey, url, qr, expiresInSec: 180 }
    } catch (e) {
      // 出不了图也把 URL 给前端降级显示。
      return { ok: true, qrcodeKey, url, qr: '', warn: '二维码图没生成：' + errMsg(e) }
    }
  } catch (e) {
    return { ok: false, error: '出码失败：' + errMsg(e) }
  }
}

/** 扫码第二步：轮询一次。只有 confirmed 且 nav 校验通过才原子落盘。 */
export async function biliQrPoll(qrcodeKey) {
  const key = str(qrcodeKey).trim()
  if (!key) return { ok: false, error: '缺 qrcodeKey' }
  let res, body
  try {
    const q = new URLSearchParams({ qrcode_key: key })
    ;({ res, body } = await passportJson(`/x/passport-login/web/qrcode/poll?${q}`))
  } catch (e) {
    return { ok: false, error: '轮询失败：' + errMsg(e) }
  }
  const data = body?.data ?? {}
  const pollCode = data.code !== undefined ? data.code : body?.code
  const status = mapQrStatus(pollCode)
  if (status !== 'confirmed') {
    return { ok: true, status, code: Number(pollCode), message: str(data.message || body?.message || '') }
  }
  const parsed = parseBiliCookieText(collectSetCookies(res))
  if (!parsed.sessdata || !parsed.biliJct) {
    return { ok: false, status, error: '扫码成功但响应里没有 SESSDATA / bili_jct（请重试扫码）' }
  }
  // verify-then-atomic-write：先 nav 校验，通过才写。
  const nav = await fetchBiliNav(parsed)
  if (!nav.ok || !nav.loggedIn) {
    return { ok: false, status, code: nav.code || 'nav_not_logged_in', error: nav.error || 'Cookie 没过 nav 校验，未写入' }
  }
  writeSession({
    sessdata: parsed.sessdata,
    biliJct: parsed.biliJct,
    ...(parsed.uid || nav.uid ? { mid: parsed.uid || nav.uid } : {}),
    ...(parsed.buvid3 ? { buvid3: parsed.buvid3 } : {}),
    ...(nav.uname ? { uname: nav.uname } : {}),
  })
  return { ok: true, status: 'confirmed', code: 0, loggedIn: true, ...biliStatus() }
}

/** 退出登录：只删凭据，保留刷取/互动配置。 */
export function biliLogout() {
  try { writeSession({}) } catch { /* 清不掉就如实报状态 */ }
  const j = readAll()
  delete j.sessdata
  delete j.biliJct
  delete j.uid
  delete j.buvid3
  delete j.uname
  writeAll(j)
  return { ok: true, ...biliStatus() }
}

export const __test__ = { FILE, SESSION_FILE, parseBiliCookieText, mapQrStatus, mask, DEFAULTS }
