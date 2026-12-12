/**
 * 书架：让那本书能被看见、能接着写。
 *
 * 为什么有这一层（2026-12-09）：
 *   「她世界小、书架空」——书架上其实有一本《没有灯的地方》，但停了，没人知道写到哪，
 *   也没有下一句的由头。录屏里那句说到了根：内容贫瘠不是工具少，是生活里没东西可写。
 *   这一层不替她写正文——那是编造，也违背「书是她自己写的」这条。它只做三件事：
 *     1. 把书架摆出来：哪几本、写到哪章、多少字、多久没动笔；
 *     2. 给她真实的素材当由头（日记、小树、B站、街坊来信），现实的一条条列出来；
 *     3. 说清写法：现实做底、想象来接，写的是故事不是记忆，不冒充真事。
 *   正文由她在会话里用写文件的工具一笔一笔写——写完了刷新这一页，进度就变。
 *
 * 硬规矩：
 *   - 只读书架里的 .md，不写、不改、不替她续；书归她。
 *   - 素材取 association.collectRaw 的真东西，抽不到就空着，不编。
 *   - 不写死称呼；书里提到的人一律走配置。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { dshHome, roomRoot } from './tools.js'
import { collectRaw } from './association.js'

const SHELF = '书架'
const REAL_KINDS = ['diary', 'tree', 'bili', 'neighbor', 'intent']

/** 收全书架下的 md：一本 Possible章就是一个 md 文件。目录结构照她的来，不假设。 */
function readBooks(room, shelf = SHELF) {
  const root = join(room, shelf)
  const out = []
  const walk = (dir, depth) => {
    if (depth > 3) return
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        walk(p, depth + 1)
        continue
      }
      if (!e.name.toLowerCase().endsWith('.md') || e.name.startsWith('.')) continue
      if (/\.bak/u.test(e.name)) continue
      let text = ''
      let mtime = 0
      try {
        text = readFileSync(p, 'utf8').replace(/^\uFEFF/u, '')
        mtime = statSync(p).mtimeMs
      } catch { continue }
      // 章节：一级/二级标题；字数：去掉 markdown 记号后数汉字和词。
      const chapters = (text.match(/^#{1,2}\s+.+$/gmu) || []).map((s) => s.replace(/^#+\s*/u, '').trim()).slice(0, 40)
      // 字数按"汉字个数 + 英文词数"算，别把整段连续汉字当成一个词。
      const plain = text.replace(/[#*`>\[\]]/gu, '')
      const words = (plain.match(/[\u4e00-\u9fa5]/gu) || []).length
        + (plain.match(/[A-Za-z0-9]+/gu) || []).length
      const first = text.split(/\r?\n/u).map((s) => s.trim()).find((s) => s && !/^#/u.test(s)) || ''
      out.push({
        f: relative(room, p).split('\\').join('/'),
        title: chapters[0] || e.name.replace(/\.md$/iu, ''),
        chapters,
        chapterCount: chapters.length,
        words,
        mtime,
        firstLine: first.slice(0, 80),
        // 停在半句（末尾没有句读）也算一种进度，提醒她那句没写完。
        trailing: /[。！？.!?；;」』)\]\s]$/u.test(text.trimEnd().slice(-1)) ? '' : text.trimEnd().slice(-30),
      })
    }
  }
  walk(root, 0)
  return out.sort((a, b) => b.mtime - a.mtime)
}

/**
 * 书架视图：书 + 真实素材（当由头）+ 写法说明。
 * 素材只给短语，不给完整句子套进书里——那是替她写。
 */
export function bookView(conf = {}, now = new Date()) {
  const room = roomRoot(conf)
  const books = readBooks(room)
  // 真素材取来当"下一章能接的东西"，按来源分好；抽不到就是空。
  const seeds = []
  try {
    for (const m of collectRaw(conf, now)) {
      if (!REAL_KINDS.includes(m.kind)) continue
      const text = String(m.text || '').replace(/[「」『』'"“”‘’]/gu, '').trim()
      if (text.length < 4) continue
      seeds.push({ kind: m.kind, text: text.slice(0, 60), at: m.at || 0 })
    }
  } catch { /* 素材读不到就空着，不编 */ }
  seeds.sort((a, b) => b.at - a.at)
  const label = { diary: '日记', tree: '小树', bili: '看过的', neighbor: '来信', intent: '许下的事' }
  const byKind = {}
  for (const s of seeds.slice(0, 18)) {
    byKind[s.kind] = byKind[s.kind] || []
    byKind[s.kind].push(s.text)
  }
  return {
    ok: true,
    bookCount: books.length,
    books,
    seeds: seeds.slice(0, 12).map((s) => ({ ...s, label: label[s.kind] || s.kind })),
    seedGroups: Object.entries(byKind).map(([kind, texts]) => ({ kind, label: label[kind] || kind, texts })),
    how: '现实做底、想象来接：从左边这些真写过的事里挑一件当开头，往后怎么写是你的故事。写的是故事，不是记录——不用句句照实，也别当成真发生过的事。',
  }
}

export const __test__ = { readBooks, bookView, SHELF, REAL_KINDS }
