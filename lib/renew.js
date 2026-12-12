/**
 * 「重开一个世界」——把她的记忆和痕迹清到某一个程度。
 *
 * 这一块只做三件事：清点、挪走、放回来。
 *
 * 为什么不是「删」：这套东西的数据散在三个地方（`worlds/<世界>`、`soulmate/`、`~/.dsh` 根），
 * 一次点错就没有了。所以默认是**挪**：所有东西整体移进 `worlds/<世界>/_重开-<时间>/`，
 * 附一份 `manifest.json` 记着每一样原来在哪；面板底下能在往日存档里一键放回去。
 * 真的不想留，才用 `purge` 直接删。
 *
 * 为什么不从进程里重建世界：世界是 DSH 建出来的，插件只该动文件。
 * 清完提示「重启 DSH」——它起来时会照空目录重建，比我们替它编一套安全。
 */

import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dshHome } from './tools.js'
import { advanceEpoch, clearBusy } from './busy.js'
import { readRoutine, writeRoutine } from './routine.js'

const ARCHIVE_PREFIX = '_重开-'
const OLD_PREFIX = '_旧数据-'
/** 房间里这几处不算「她写的字」：历史副本、虚拟环境、上一代的旧本子。 */
const ROOM_SKIP = new Set(['.versions', '.trash', 'venv', 'node_modules', '.git', '__pycache__', '_上一代'])

/**
 * 窗台上那棵树：重开不带走，只清账。
 *
 * 2026-12-08 主人定的：小树可以留着，但是数据清空。
 * 它跟本子、物件不是一类东西——那些是「这一世她写下的字」，树是「她种在这儿的活物」。
 * 所以三份文件分开处理：
 *   小树.py   连挪都不挪，挪走了树就没了；
 *   小树.json 盆里的土：原件进存档，原地换成一盆新土（种下 = 重开那天，浇过的水清空）；
 *   小树.md   照在窗台玻璃上的那页：不跟着本子走，清完由 小树.py 自己重画成一颗籽。
 * 净效果：树还在窗台上、还叫这个名字，只是回到刚种下那天——不记得上一世浇过什么。
 */
const TREE_DIR_REL = join('窗台', '小树')
const TREE_STATE_REL = join(TREE_DIR_REL, '小树.json')
const TREE_SCRIPT_REL = join(TREE_DIR_REL, '小树.py')
const TREE_PAGE_REL = join('窗台', '小树.md')
/** 窗台上那张画（tree_view.py 生成的网页，2026-12-08 起画在窗台而不是 ~/.dsh/report）。 */
const TREE_VIEW_REL = join('窗台', '小树.html')
/**
 * 她「家的样子」那张图：重开不带走，也不算「这一世做出来的物件」。
 * 2026-12-10 定的个人定制——它画的不是她的痕迹，是她住的这间屋子本身，
 * 重开换了个人进来，屋子还是这间屋子。所以 things 清理时跳过它，原地留着。
 */
const HOME_VIEW_REL = join('家的样子.png')

/**
 * 2026-12-11：房间里的「家具」不算「她这一世写下的字」，重开不动。
 *
 * 用户做的类比跟小树、家的样子一样：重开是换一个人住进来，屋子还是这间屋子。
 * 书架上的书、零食单、画画教材、心情刻度表是「屋子里的陈设/工具书」，
 * 谁住进来都能用；真正属于「这一世」的是日记、梦、钱包、心情流水、门铃记账这些，
 * 那些照旧清。按相对房间的路径（正斜杠）匹配，两个世界通用，不写死名字。
 */
const FURNITURE_REL = [
  '书架/亲爱的提奥.md', '书架/家常菜谱.md', '书架/我不是戏神.md',
  '书架/我在精神病院学斩神.md', '书架/斗破苍穹.md', '书架/斗罗大陆.md',
  '书架/昆虫记·蝉.md', '书架/瓦尔登湖.md', '书架/论语.md', '书架/诡舍.md',
  '书架/飞鸟集.md', '书架/_书架总目.md',
  '书架/我的第一部书/一页.md', '书架/我的第一部书/抄下来的句子.md',
  '零食/零食单.md',
  '抽屉/画画课/_开始这里.md',
  '抽屉/画画课/1-线怎么走.md', '抽屉/画画课/2-坐着的时候肩膀是什么形状.md',
  '抽屉/画画课/3-光从哪儿落下来.md', '抽屉/画画课/4-远山为什么一道线就够.md',
  'QQ收件/2026-12-11/参考图索引.md',
  '我是谁.md',                        // 身份底稿：她是谁，不随这一世走
  '朋友/想认识谁，写在这儿.md',       // 写愿望的入口格子，重开换了人还得能用
]
/** 某一页是不是家具（家具在 notes 里跳过、原地留着，不进存档也不删）。 */
function isFurniture(rel) {
  const r = norm(rel)
  return FURNITURE_REL.some((keep) => r === norm(keep))
}

/**
 * 世界 state/ 里的功能记账：来信门铃的「已报过哪些信」。
 * 这不是「这一世的心境」，是功能状态——清掉会让同一封信重开后又报一遍。
 * life scope 收 state/ 整目录时要把这一份挖出来留着（见 expandAll('life')）。
 */
const STATE_KEEP = new Set(['mailbell.json'])
/** 比路径时统一分隔符：Windows 的 join 给反斜杠，这里只认正斜杠。 */
const norm = (p) => String(p).split(/[\\/]+/u).join('/')

/** 记忆引擎清空后要留的骨架目录（它自己会往里写，但少了会报错）。 */
const MEMORY_SKELETON = ['facts', 'episodes', 'wiki', 'private']
const PERSONA_SHELL = '# 我是谁\n\n（这一页被重开过，还空着。）\n'
/**
 * 2026-12-08：功能配置不再随重开清除。
 *
 * 原来这里列了一串 push/proactive/plan/bili/autonomy/body 等文件，重开一并清掉。
 * 但它们是「功能怎么运转」的设定（推送时间表、念头库、闹钟、主动开口的计时），
 * 不是「她记得什么」。清掉的直接后果：chenchen.proactive.json 没了会让
 * shouldSpeak 把下次开口算成 Infinity，主动开口彻底停摆；push.json 没了则
 * 自定义推送和念头库全废。2026-12-08 用户明确选择「重开只删对话记忆，功能保留」。
 *
 * 现在 settings scope 只做一件事：把 chenchen.json 里的名字/作息擦回初始值
 * （名字解耦需要，见 SETTINGS_PATCH）。功能文件、令牌、语音、桌宠路径都不碰。
 * 保留常量名并置空，避免别处 import 报错；历史存档里旧的文件仍在，restore 照常能放回。
 */
const SETTINGS_FILES = []
/**
 * chenchen.json 既是设定（名字、作息）又是基础设施（桌宠地址、takeover 开关），
 * 不能整个挪走。这里只把「设定」那几个字段擦回初始值，其余原样留住。
 * 存档里放的是擦之前的整份原件，放回时原样还原。
 *
 * 2026-12-08：wakeTime 不再擦。作息（几点睡、几点起）是身体参数，跟着这个人走，
 * 不跟这一世走——原来重开把 quietHours 擦回默认 23:10，主人设的 22:10 每重开一次就丢一次。
 * 现在 sleepAt/wakeAt 由 resetWorld 末尾统一写回（writeRoutine 会一并改人设那行）。
 */
const SETTINGS_PATCH = { companionName: '' }
/**
 * life.json 重开后只留骨架。homeSessionId 必须一起作废：它是"上一世的会话"，
 * 留着 DSH 重启就会复用旧会话，既不建新的、也不会有开场白——那不叫重开。
 * IM 桥不再依赖它：wake.findHomeAgent 会从宿主还活着的会话里认出家会话。
 */
const LIFE_KEEP = ['version']

/**
 * 2026-12-09 教训：重开只清了房间本子和 world 下的 life/state/activity，
 * 却漏了 ~/.dsh 根目录里那几份"这一世的状态"——它们没进任何 scope。
 * 后果实测：重开后的新会话第一句就把上一世的话当自己的念头说出来——
 * system prompt 里挂着【我说过的事】「可以看看厨房.md，后来搁下了」、
 * 「他上回跟我说话是四个多钟头前」，她于是说"我上次跟哥哥说话是四个多钟头前"、
 * "按惯例先看他在不在"，完全不是刚搬进来的样子。
 *
 * 这几份都是"这一世的心境/计时"，不是功能配置（功能配置刻意保留，见 SETTINGS_FILES）：
 * - intent：她许过还没做的事（8 小时内的会进 prompt）
 * - proactive：上次开口/上次他说话的时间（会进 prompt 的"多久没说话"）
 * - association：联想素材的冷却记账
 * - touches：摸头/拎起来的次数
 * - busy：上一件收尾的事（换了 epoch，但 last 还留着"写好了：日记…"）
 * - window：天气/时段快照
 * 这些文件本身要留着（各模块读不到会按空处理，删了反而省事，但留空壳更稳），
 * 内容擦成初始状态。原件进存档，放回能还原。
 */
const LIFE_STATE_FILES = [
  'chenchen.intent.json',
  'chenchen.proactive.json',
  'chenchen.association.json',
  'chenchen.touches.json',
  'chenchen.busy.json',
  'chenchen.window.json',
]
/** 这些状态文件擦成什么：空账本 / 初始计时。字段缺了模块自己会补默认值。 */
const LIFE_STATE_BLANK = {
  'chenchen.intent.json': { items: [] },
  'chenchen.proactive.json': {
    lastAt: '', talkedAt: '', nextDueAt: '',
    todayKey: '', todayCount: 0, thoughtIndex: 0,
    nightKey: '', nightCount: 0, nightAt: '', nightNextAt: '', nightIndex: 0,
    tiredKey: '', tiredIndex: 0,
  },
  'chenchen.association.json': { dayKey: '', count: 0, used: {} },
  'chenchen.touches.json': { count: 0, items: [] },
  'chenchen.busy.json': { active: null, last: null, worldId: '', epoch: 0 },
  'chenchen.window.json': {},
}

/**
 * 十一样东西。`level` 只用来配色：3 是「清了就真的不记得了」，2 是「痕迹」，1 是「副本/日志」。
 * `shell` 是清空后要不要留个空壳目录——留壳是为了不让别的东西找不到路径。
 */
export const SCOPES = [
  { id: 'notes', name: '本子', hint: '房间里她写下的字，一篇篇 md（窗台上的小树除外：树留着，只清浇水记录，回到一颗籽）', level: 3, shell: false },
  { id: 'things', name: '她的物件', hint: '房间里的照片、画、代码、B站封面与帧、state 流水，加上相册 album.sqlite（小树.py / 小树.json 不搬，只换一盆新土）', level: 2, shell: false },
  { id: 'history', name: '本子的旧版', hint: '.versions / .trash 里改坏之前的副本', level: 1, shell: true },
  { id: 'archive', name: '对话档案', hint: 'archive.sqlite —— recall 查的就是这里', level: 3, shell: false },
  { id: 'sessions', name: '会话记录', hint: '世界 conversations/ 里按天存的原始对话', level: 3, shell: true },
  { id: 'diary', name: '日记', hint: 'diary/ 里一天一篇', level: 3, shell: true },
  { id: 'memory', name: '记忆引擎', hint: 'soulmate 的 facts / episodes / wiki / 纪念物 / 关系，和攒记忆时的去重指纹', level: 3, shell: true },
  { id: 'life', name: '生活痕迹', hint: '钱、精力、心情、活动流水、各种 .state.json、她交过的愿望（panel-requests），加上她说过什么、多久没说话、摸过头、刚收尾的活儿（不清这些，她重开后第一句会照着上一世的念头说）', level: 2, shell: true },
  { id: 'persona', name: '人设', hint: '她是谁 —— 这一项清了，她变回一张白纸', level: 3, shell: false },
  { id: 'logs', name: '日志', hint: 'chenchen.log、QQ 发出去的话、连接状态与 soulmate/logs', level: 1, shell: false },
  { id: 'settings', name: '名字', hint: '只把名字擦回未命名。作息（几点睡、几点起）跟着这个人走，重开不动它；推送/念头/规划/B站/主动开口等功能配置一律保留，免得重开后功能失效。记忆归「记忆引擎」，登录凭据和桌宠路径不碰', level: 2, shell: false },
]

const isScope = (id) => SCOPES.some((s) => s.id === id)

/** 世界目录：房间的上一层。房间本身是软链接，这里只做字符串处理，不跟随。 */
function worldDirOf(room) {
  return dirname(resolve(String(room).replace(/[\\/]+$/u, '')))
}

/**
 * DSH 按工作区绝对路径给会话目录起名：反斜杠/正斜杠变 '-'，冒号去掉，
 * 非 ASCII 字符按 UTF-16 码元写成 ~XXXX。例：C:\...\房间 → --C-...-~623F~95F4--。
 * 房间重开时要把这间屋子对应的一摞 zstd 会话一起真删，别让她有权限逛到旧对话。
 */
export function sessionDirOfRoom(room) {
  // 房间是软链：面板传的是 worlds/<id>/room，但 DSH 真正存会话用的是软链
  // 指向的实体路径（soulmate/plugin-sessions/房间）。不跟随就会算出个不存在的
  // 目录，重开时 zstd 会话一条都删不掉——她还能搜到上一世的对话。
  let real = String(room)
  try { real = realpathSync(real) } catch { /* 软链断了就用原路径兜底 */ }
  const encoded = resolve(real)
    .replace(/[\\/]/gu, '-')
    .replace(/:/gu, '')
    .replace(/[^\x20-\x7e]/gu, (ch) => '~' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
  return join(dshHome(), 'sessions', `--${encoded}--`)
}

/**
 * 把对话档案库清空到一张白纸。
 *
 * 为什么不能只删文件：archive.sqlite 被 DSH 主进程用 node:sqlite 一直开着，
 * Windows 上删不掉（EBUSY/EPERM）；就算删掉了，installArchive 还会从还活着的
 * zstd 会话把上一世的对话整库灌回来（2026-12-08 实测：16:39 重开删完，
 * 16:39:45 又重建出 1051 条，她 16:49 搜记忆把 13 点/16 点半的话全翻出来了）。
 * 所以这里在删文件的同时，直接连库把 records/days/progress 三张表清空——
 * Same file handle、同一份 WAL，DSH 下次读到的就是空库；之后新会话再写，
 * 写的也是这一世的新话，旧的再也回不来。
 */
function purgeArchiveDb(worldDir) {
  const out = { ok: false, cleared: 0, why: '' }
  for (const name of ['archive.sqlite', 'archive.sqlite-wal', 'archive.sqlite-shm']) {
    const file = join(worldDir, name)
    if (!existsSync(file)) continue
    let db = null
    try {
      db = new DatabaseSync(file)
      // 表可能还没建；逐张清，没有就跳过，别让重开失败。
      for (const table of ['records', 'days', 'progress', 'channelSessions', 'channelDeliveries']) {
        try {
          const n = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n || 0)
          if (n > 0) {
            db.exec(`DELETE FROM ${table}`)
            out.cleared += n
          }
        } catch {
          /* 表不存在，忽略 */
        }
      }
      try { db.exec("DELETE FROM sqlite_sequence") } catch { /* 无自增表 */ }
      out.ok = true
      break
    } catch (error) {
      out.why = (error && error.message) || String(error)
    } finally {
      try { db?.close() } catch { /* 关不掉就算了 */ }
    }
  }
  return out
}

/** 一个路径是不是在某个根里面（用 relative 判，前缀相同的兄弟目录不算）。 */
function inside(root, target) {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !/^[a-zA-Z]:/u.test(rel))
}

/** 递归列文件。符号链接按文件算，不进去（免得把 240M 的 venv 拖进来）。 */
function walkFiles(root, { skip = null, only = null, maxDepth = 9 } = {}) {
  const out = []
  const rec = (dir, depth) => {
    if (depth > maxDepth) return
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (skip && skip.has(entry.name)) continue
      const full = join(dir, entry.name)
      let info = null
      try {
        info = statSync(full)
      } catch {
        continue
      }
      if (info.isDirectory()) rec(full, depth + 1)
      else if (info.isFile() && (!only || only.test(entry.name))) {
        out.push({ path: full, size: info.size, mtime: info.mtimeMs })
      }
    }
  }
  rec(resolve(root), 0)
  return out
}

/** 一个目录的「里面有多少文件、多大」。 */
function measure(dir) {
  if (!existsSync(dir)) return { count: 0, bytes: 0, mtime: 0 }
  const files = walkFiles(dir)
  return {
    count: files.length,
    bytes: files.reduce((sum, f) => sum + f.size, 0),
    mtime: files.reduce((max, f) => Math.max(max, f.mtime), 0),
  }
}

/** 按 scope 列出「要动的那些东西」。rel 是它在存档里的位置。 */
/**
 * 一个 scope 到底动哪些文件。
 *
 * 2026-12-11：别的世界（比如妹妹）要重开时，绝不能顺手清掉江晚汐的全局配置。
 * 所以这里拆成两层：expandAll 是老逻辑（世界 + soulmate + ~/.dsh 根），
 * expand 在 ctx.localOnly 时只保留落在这个世界目录（含它自己的房间）里的条目。
 * 妹妹的房间就在 worlds/meimei/room 里，全局的 chenchen.*.json、soulmate/、
 * dorm/ 背景音、*.state.json 全在 worldDir 之外，会被这层过滤挡住。
 */
function expand(id, ctx) {
  const all = expandAll(id, ctx)
  if (!ctx.localOnly) return all
  const mine = (item) => inside(ctx.worldDir, item.src) || inside(ctx.room, item.src)
  return all.filter(mine)
}

function expandAll(id, ctx) {
  const { room, worldDir, home } = ctx
  const soul = join(home, 'soulmate')
  const out = []

  if (id === 'notes') {
    for (const file of walkFiles(room, { skip: ROOM_SKIP, only: /\.md$/iu })) {
      const rel = norm(relative(room, file.path))
      // 小树那页不是「她写的字」：树留着，页由小树.py 重画成一颗籽（见 resetTree）。
      if (rel === norm(TREE_PAGE_REL)) continue
      // 家具（书架/零食单/画画教材/心情刻度）是屋子的陈设，重开原样留着，不进存档。
      if (isFurniture(rel)) continue
      out.push({ src: file.path, rel: join('notes', relative(room, file.path)), dir: false })
    }
    // 耳朵那本子：房间里的「听到.md」（老 hear_pc.py 留的）和宿舍公共区的「今天的背景音.md」
    // （listen.py 写的）都是这一世听见的东西，重开不该留着上一世听到的声音。
    // 前者已在房间 md 扫描里、走 notes；这里补上不在房间里的公共区那本。
    const ambient = join(home, 'dorm', '今天的背景音.md')
    if (existsSync(ambient)) {
      out.push({ src: ambient, rel: join('notes', 'dorm', '今天的背景音.md'), dir: false })
    }
    return out
  }

  if (id === 'things') {
    // 她在房间里做出来的非文字东西：画、拍到的照片、镜子、代码、B站封面/帧、厨房图、state 流水。
    // md 归 notes 管，这里只收非 md；venv / .versions / .trash 这些基础设施照旧跳过。
    // 一件一件按相对路径收，不整锅端目录——免得把房间骨架和别的工作区的数据扫掉。
    for (const file of walkFiles(room, { skip: ROOM_SKIP, only: /^(?!.*\.md$).+$/iu })) {
      const rel = norm(relative(room, file.path))
      // 树：脚本（它自己）和盆（小树.json）都不搬，只把账清掉（见 resetTree）。
      // 窗台上那张画是生成物，也不进「物件」——它跟着盆重画，别当她的东西搬走。
      if (rel === norm(TREE_SCRIPT_REL) || rel === norm(TREE_STATE_REL) || rel === norm(TREE_VIEW_REL)) continue
      // 她「家的样子」那张图：屋子本身，不是她留下的物件，重开原地留着。
      if (rel === norm(HOME_VIEW_REL)) continue
      out.push({ src: file.path, rel: join('things', 'room', relative(room, file.path)), dir: false })
    }
    // 相册：面板「相册」栏那一整本，她拍过的照片都在里面。
    const album = join(worldDir, 'photos', 'album.sqlite')
    if (existsSync(album)) out.push({ src: album, rel: join('things', 'photos', 'album.sqlite'), dir: false })
    return out
  }

  if (id === 'history') {
    for (const name of ['.versions', '.trash']) {
      const dir = join(room, name)
      if (existsSync(dir)) out.push({ src: dir, rel: join('history', name), dir: true })
    }
    return out
  }

  if (id === 'archive') {
    for (const name of ['archive.sqlite', 'archive.sqlite-wal', 'archive.sqlite-shm']) {
      const file = join(worldDir, name)
      if (existsSync(file)) out.push({ src: file, rel: join('archive', name), dir: false })
    }
    return out
  }

  if (id === 'sessions') {
    // 只动这个世界自己的 conversations/。~/.dsh/sessions/ 是 DSH 按工作区分别存的，
    // 里面有别的工作区的对话，重开一个世界不该把它们一起扫掉。
    const dir = join(worldDir, 'conversations')
    if (existsSync(dir)) out.push({ src: dir, rel: join('sessions', 'conversations'), dir: true })
    return out
  }

  if (id === 'diary') {
    const dir = join(worldDir, 'diary')
    if (existsSync(dir)) out.push({ src: dir, rel: join('diary', basename(dir)), dir: true })
    return out
  }

  if (id === 'memory') {
    for (const name of ['memory', 'persona']) {
      const dir = join(soul, name)
      if (existsSync(dir)) out.push({ src: dir, rel: join('memory', name), dir: true })
    }
    for (const name of ['mementos.json', 'relationship.json']) {
      const file = join(soul, name)
      if (existsSync(file)) out.push({ src: file, rel: join('memory', name), dir: false })
    }
    // 攒记忆时的去重指纹：不跟着记忆一起清，新话会被旧指纹挡住写不进去。
    const dedup = join(home, 'chenchen.memory.json')
    if (existsSync(dedup)) out.push({ src: dedup, rel: join('memory', 'chenchen.memory.json'), dir: false })
    return out
  }

  if (id === 'life') {
    // panel-requests/ 是她交上来的愿望：这一世许过什么、哥哥答应/拒绝了什么。
    // 它放在世界根，不在房间也不在 life/ 里，2026-12-09 之前从没进过任何 scope，
    // 重开后那条愿望还挂在面板上——她明明搬了新家，却还留着上一世许的愿。
    // 归到生活痕迹：存档模式原件进档、purge 真删，原地留空壳给下一次许愿用。
    for (const name of ['life', 'state', 'activity', 'panel-requests']) {
      const dir = join(worldDir, name)
      if (!existsSync(dir)) continue
      if (name === 'state') {
        // state/ 里大多是这一世的状态（整锅端走），但功能记账要留：
        // mailbell.json 记着「哪些信已经报过」，清了会让同一封信重开后又报一遍。
        // 不整目录搬，改成逐份挑——命中的留原地，其余照旧进存档/删除。
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() || STATE_KEEP.has(entry.name)) continue
          out.push({ src: join(dir, entry.name), rel: join('life', 'state', entry.name), dir: false })
        }
      } else {
        out.push({ src: dir, rel: join('life', name), dir: true })
      }
    }
    const life = join(worldDir, 'life.json')
    // 整份挪走（或留 homeSessionId）会让 DSH 重启后复用旧会话：原件进存档，
    // 原地只留 version。家会话由 dsh-world 重建，IM 桥有自愈兜底。
    if (existsSync(life)) out.push({ src: life, rel: join('life', 'life.json'), dir: false, keep: LIFE_KEEP })
    // 根目录下的 *.state.json：钱、梦、奖惩、心情……同一类东西。
    for (const name of readdirSync(home)) {
      if (!name.endsWith('.state.json')) continue
      out.push({ src: join(home, name), rel: join('life', 'state-json', name), dir: false })
    }
    // 她的"上一世心境"：说过什么、多久没说话、摸过头、刚收尾的活儿。
    // 不在任何 scope 里就会随重开漏网，新会话的 prompt 里照样挂着上一世的话，
    // 她第一句就按旧记忆说话，不像刚搬进来的。整份原件进存档，原地擦成空账本。
    for (const name of LIFE_STATE_FILES) {
      const file = join(home, name)
      if (!existsSync(file)) continue
      out.push({ src: file, rel: join('life', 'state-json', name), dir: false, blank: LIFE_STATE_BLANK[name] })
    }
    return out
  }

  if (id === 'persona') {
    for (const [dir, name] of [[worldDir, 'persona.md'], [home, 'chenchen.persona.json']]) {
      const file = join(dir, name)
      if (existsSync(file)) out.push({ src: file, rel: join('persona', name), dir: false })
    }
    return out
  }

  if (id === 'logs') {
    const log = join(home, 'chenchen.log')
    if (existsSync(log)) out.push({ src: log, rel: join('logs', 'chenchen.log'), dir: false })
    // QQ「发出去的话」记录、连接状态 PID：都是这一世的痕迹，重开一并清掉。
    for (const name of ['chenchen.im.messages.json', 'chenchen.im.status.json']) {
      const file = join(home, name)
      if (existsSync(file)) out.push({ src: file, rel: join('logs', name), dir: false })
    }
    const dir = join(soul, 'logs')
    if (existsSync(dir)) out.push({ src: dir, rel: join('logs', 'soulmate-logs'), dir: true })
  }

  if (id === 'settings') {
    for (const name of SETTINGS_FILES) {
      const file = join(home, name)
      if (existsSync(file)) out.push({ src: file, rel: join('settings', name), dir: false })
    }
    // 名字和作息藏在一份基础设施配置里：只擦字段，文件本身留在原地。
    const main = join(home, 'chenchen.json')
    if (existsSync(main)) {
      out.push({ src: main, rel: join('settings', 'chenchen.json'), dir: false, patch: SETTINGS_PATCH })
    }
    return out
  }

  return out
}

/** 把一个 scope 目前的样子算出来：几样、多少文件、多大、最后一次动是什么时候。 */
function surveyOne(scope, ctx) {
  const items = expand(scope.id, ctx)
  let count = 0
  let bytes = 0
  let mtime = 0
  for (const item of items) {
    if (item.dir) {
      const stat = measure(item.src)
      count += stat.count
      bytes += stat.bytes
      mtime = Math.max(mtime, stat.mtime)
    } else {
      try {
        const info = statSync(item.src)
        count += 1
        bytes += info.size
        mtime = Math.max(mtime, info.mtimeMs)
      } catch {
        /* 刚才还在、这一秒没了：不算 */
      }
    }
  }
  return { ...scope, count, bytes, mtime, entries: items.length }
}

export function surveyWorld(room, { localOnly = false } = {}) {
  const ctx = { room: resolve(String(room)), worldDir: worldDirOf(room), home: dshHome(), localOnly }
  return SCOPES.map((scope) => surveyOne(scope, ctx))
}

/** 目录里的东西整体挪走；跨盘（EXDEV）或被占用时退回「复制 + 删」。 */
function moveTo(src, dst) {
  mkdirSync(dirname(dst), { recursive: true })
  try {
    renameSync(src, dst)
    return 'rename'
  } catch (error) {
    const code = error && error.code
    if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw error
    cpSync(src, dst, { recursive: true, force: true })
    rmSync(src, { recursive: true, force: true })
    return 'copy'
  }
}

/** 清空后把该留的壳留回来。 */
function makeShells(ctx) {
  const { room, worldDir, home } = ctx
  const done = []
  const touch = (dir, label) => {
    try {
      mkdirSync(dir, { recursive: true })
      done.push(label)
    } catch {
      /* 留不下壳不算失败：用到的时候会自己建 */
    }
  }
  touch(join(room, '.versions'), 'room/.versions')
  touch(join(room, '.trash'), 'room/.trash')
  touch(join(worldDir, 'conversations'), 'conversations')
  touch(join(worldDir, 'diary'), 'diary')
  touch(join(worldDir, 'life'), 'life')
  touch(join(worldDir, 'state'), 'state')
  touch(join(worldDir, 'activity'), 'activity')
  touch(join(worldDir, 'panel-requests'), 'panel-requests')
  // 2026-12-11 localOnly：soulmate 的记忆骨架是江晚汐的全局目录，妹妹重开不碰。
  if (!ctx.localOnly) {
    const memory = join(home, 'soulmate', 'memory')
    touch(memory, 'soulmate/memory')
    for (const sub of MEMORY_SKELETON) touch(join(memory, sub), `memory/${sub}`)
  }
  return done
}

/**
 * 把留下的空目录壳的修改时间刷到重开当下。
 *
 * 为什么非做不可：她 room_read 列房间时拿到的是「目录名 + mtime」。重开搬走的是文件，
 * 目录壳还留着，时间停在 12-03～12-08。她据此推断「我上次已经住过很久，12 月 5 号
 * 就有日记」，于是不认自己刚搬进来——尽管日记目录、回收站、版本记录全是空的。
 * 壳里没有内容，那个时间不属于这一世，跟着一起归零。
 *
 * 跳过：往日存档（_重开-* / _旧数据-*）要给哥哥回看，时间得如实留着；
 * 运行环境目录（venv / node_modules / __pycache__）只刷它自己、不往里递归。
 */
function freshenRoomDirs(ctx, now) {
  const when = new Date(now)
  let count = 0
  const walk = (dir, depth) => {
    if (depth > 6) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const name = entry.name
      if (name.startsWith('_')) continue
      const full = join(dir, name)
      try { utimesSync(full, when, when); count += 1 } catch { /* 刷不动不算失败 */ }
      const envShell = ['venv', 'node_modules', '__pycache__', '.uvcache', '.git'].includes(name)
      if (!envShell) walk(full, depth + 1)
    }
  }
  for (const root of [ctx.room, ctx.worldDir]) walk(root, 0)
  return count
}

export function stampOf(now) {
  const d = new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 重开那天的本地日期（YYYY-MM-DD）：和小树.py 里的 date.today() 用同一个钟。 */
function localDay(now) {
  const d = new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 小树.py 跑不动（没装 python / 脚本坏了）时，先把窗台那页写成一颗籽，别留上一世的树。 */
function treePageFallback(now) {
  const p = (n) => String(n).padStart(2, '0')
  const d = new Date(now)
  const at = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  return [
    '# 小树', '',
    '窗台左手边是望台，右手边是它。',
    '它自己就住在这层窗台上的 `小树/` 里，这页是它照在玻璃上的样子——每回我看它一眼、每回浇水，这页就重写一次。',
    '',
    '```',
    '              ·    ',
    '                   ',
    '      ═════════',
    '```',
    '',
    '**今天：一颗籽**　·　浇了 0 次　·　第 1 天',
    '',
    '再浇 1 次就破土了。',
    '',
    '## 浇过的水',
    '',
    '- （还没有）',
    '',
    '---',
    '',
    `这页最后一次重写：${at}。浇一次水、或者跑一回「看一眼」，它就再写一遍。`,
    '',
    '这页是小树自己写的，别在这页上改。想让它长，就去浇：',
    '',
    '    cd room/窗台/小树 && python 小树.py 浇水 "今天的一句"',
    '',
  ].join('\n')
}

/**
 * 重开时的树：留着，但把账清空。
 *
 * 「清空」不是删掉那棵树——窗台上还得有一棵；是把盆里的土换掉：
 * 种下改成重开这天，浇过的水（每一句都带着这一世的记忆）清空，页重画成一颗籽。
 * 选「本子」或「她的物件」任意一栏都会走到这儿：前者管那页 md，后者管那盆 json，
 * 而她的字本来就同时躺在两边，只清一边等于没清。
 *
 * archive 模式下，清之前的盆和页各复制一份进存档（放回去能连树带记忆一起回来）；
 * purge 模式就直接没了。
 */
function resetTree(ctx, { mode, archRoot, now, manifest }) {
  const dir = join(ctx.room, TREE_DIR_REL)
  const stateFile = join(ctx.room, TREE_STATE_REL)
  const script = join(ctx.room, TREE_SCRIPT_REL)
  const page = join(ctx.room, TREE_PAGE_REL)
  if (!existsSync(dir)) return null

  const out = { kept: true, script: existsSync(script), planted: localDay(now), watered: 0, page: 'none', archive: '' }
  const failed = []

  // 1) 原件进存档：盆和页各一份，restore 时能还原成上一世那棵树。
  if (mode === 'archive') {
    try {
      for (const [file, rel] of [[stateFile, join('things', 'room', TREE_STATE_REL)], [page, join('notes', TREE_PAGE_REL)]]) {
        if (!existsSync(file)) continue
        const dst = join(archRoot, rel)
        mkdirSync(dirname(dst), { recursive: true })
        cpSync(file, dst)
        manifest.items.push({ scope: 'tree', rel, dir: false, target: resolve(file), archived: true })
      }
      out.archive = archRoot
    } catch (error) {
      failed.push({ scope: 'tree', path: stateFile, why: '没存进档：' + ((error && error.code) || String(error)) })
    }
  }

  // 2) 换新土：种下改成今天，浇水清零。
  try {
    writeFileSync(stateFile, JSON.stringify({ 种下: out.planted, 浇水: [], 修剪: [] }, null, 2) + '\n', 'utf8')
  } catch (error) {
    failed.push({ scope: 'tree', path: stateFile, why: (error && error.code) || String(error) })
  }

  // 3) 让它自己重画那页（第几天、再浇几次都算得准）；跑不动就手写一颗籽。
  if (out.script && existsSync(script)) {
    // Windows 上 `python` 可能是应用商店的占位符，退回 `py` 启动器再试一次。
    const candidates = [process.env.DSH_PYTHON, 'python', 'py'].filter(Boolean)
    for (const bin of candidates) {
      try {
        execFileSync(bin, [basename(script)], {
          cwd: dir,
          timeout: 10000,
          stdio: 'pipe',
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        })
        out.page = 'script'
        break
      } catch (error) {
        out.why = ((error && (error.code || error.message)) || String(error)) + '（' + bin + '）'
      }
    }
  } else {
    out.page = 'fallback'
    out.why = '没有 小树.py'
  }
  if (out.page !== 'script') {
    out.page = 'fallback'
    try {
      writeFileSync(page, treePageFallback(now), 'utf8')
    } catch (error) {
      failed.push({ scope: 'tree', path: page, why: (error && error.code) || String(error) })
    }
  }

  // 4) 窗台上那张画和 report 里那张快照，画的还是上一世的树和浇过的水，先撤掉；
  //    生成器还在跑的话，下一个 20 秒就会拿新盆重画一颗籽。
  out.snapshot = ''
  try {
    for (const [file, tag] of [[join(ctx.room, TREE_VIEW_REL), '窗台'], [join(ctx.home, 'report', '小树.html'), 'report']]) {
      if (!existsSync(file)) continue
      rmSync(file, { force: true })
      out.snapshot = out.snapshot ? out.snapshot + '+' + tag : tag
    }
  } catch (error) {
    failed.push({ scope: 'tree', path: '小树.html', why: (error && error.code) || String(error) })
  }

  out.failed = failed
  return out
}

/**
 * 重开。scope 是要清的那些 id；mode 是 archive（挪进存档）或 purge（直接删）。
 * 返回：真的挪走了什么、哪些被占用没动、存档在哪。
 */
export function resetWorld(room, { scope, mode = 'archive', now = Date.now(), localOnly = false } = {}) {
  const selected = (Array.isArray(scope) ? scope : []).filter(isScope)
  if (!selected.length) return { ok: false, error: '一个都没选' }
  if (mode !== 'archive' && mode !== 'purge') return { ok: false, error: 'mode 只能是 archive 或 purge' }
  // 对话记录（conversations / archive.sqlite / DSH 按工作区存的 zstd 会话）永远真删、不留档，
  // 跟勾没勾、archive 还是 purge 无关：她有文件权限，存档里的旧对话迟早会被她逛到。
  const ALWAYS_PURGE = ['sessions', 'archive']
  const ids = selected.filter((id) => !ALWAYS_PURGE.includes(id))

  const worldDir = worldDirOf(room)
  if (!existsSync(worldDir)) return { ok: false, error: '找不着这个世界：' + worldDir }
  const roomDir = resolve(String(room))
  if (!existsSync(roomDir)) return { ok: false, error: '找不着房间：' + roomDir }

  // 重开前先清掉往日存档：她逛得到的地方不留「上一次的自己」。
  // localOnly 时只清本世界的存档，不碰 soulmate/plugin-sessions 那一份。
  const oldArchives = purgeOldArchives(room, { localOnly })

  const ctx = { room: roomDir, worldDir, home: dshHome(), localOnly }
  // 作息在擦之前先记下来：persona 一被挪走，readRoutine 就只剩默认的 23:10 了。
  // localOnly 时作息（全局的）根本不会被碰，也就没必要读、更没必要写回去。
  let routineBefore = null
  if (!localOnly) {
    try {
      routineBefore = readRoutine(dshHome())
    } catch {
      /* 读不到就按不保留走，别让重开失败 */
    }
  }
  const archRoot = mode === 'archive' ? join(worldDir, ARCHIVE_PREFIX + stampOf(now)) : ''
  const manifest = {
    at: new Date(now).toISOString(), world: basename(worldDir), room: roomDir, mode,
    scopes: ids, alwaysPurged: ALWAYS_PURGE, items: [],
  }
  const failed = []

  for (const id of ids) {
    for (const item of expand(id, ctx)) {
      try {
        if (item.blank) {
          // 这一世的心境账本：原件进存档/删除，原地擦成空账本（不是删文件——
          // 各模块都按"文件在、内容是初始状态"设计，删掉反而要靠兜底猜默认值）。
          const raw = JSON.parse(readFileSync(item.src, 'utf8').replace(/^\uFEFF/u, ''))
          if (mode === 'archive') {
            const dst = join(archRoot, item.rel)
            mkdirSync(dirname(dst), { recursive: true })
            cpSync(item.src, dst)
          }
          writeFileSync(item.src, JSON.stringify({ ...raw, ...item.blank }, null, 2) + '\n', 'utf8')
          manifest.items.push({ scope: id, rel: item.rel, dir: false, target: resolve(item.src), blanked: true })
          continue
        }
        if (item.keep) {
          // 原件按 mode 进存档/删除；原地只留底座字段（homeSessionId 等）。
          const raw = JSON.parse(readFileSync(item.src, 'utf8').replace(/^\uFEFF/u, ''))
          if (mode === 'archive') {
            const dst = join(archRoot, item.rel)
            mkdirSync(dirname(dst), { recursive: true })
            cpSync(item.src, dst)
          } else {
            rmSync(item.src, { force: true })
          }
          const kept = {}
          for (const key of item.keep) if (raw[key] !== undefined) kept[key] = raw[key]
          if (kept.version === undefined) kept.version = 1
          writeFileSync(item.src, JSON.stringify(kept, null, 2) + '\n', 'utf8')
          manifest.items.push({ scope: id, rel: item.rel, dir: false, target: resolve(item.src), kept: item.keep })
          continue
        }
        if (item.patch) {
          // chenchen.json 不能整份挪走：先把原件复制进存档，再把设定字段擦回初始值。
          const raw = JSON.parse(readFileSync(item.src, 'utf8'))
          if (mode === 'archive') {
            const dst = join(archRoot, item.rel)
            mkdirSync(dirname(dst), { recursive: true })
            cpSync(item.src, dst)
          }
          writeFileSync(item.src, JSON.stringify({ ...raw, ...item.patch }, null, 2) + '\n', 'utf8')
          manifest.items.push({ scope: id, rel: item.rel, dir: false, target: resolve(item.src), patched: true })
          continue
        }
        if (mode === 'archive') {
          const dst = join(archRoot, item.rel)
          moveTo(item.src, dst)
          manifest.items.push({ scope: id, rel: item.rel, dir: item.dir, target: resolve(item.src) })
        } else {
          rmSync(item.src, { recursive: true, force: true })
        }
      } catch (error) {
        // 被 DSH 占着（archive.sqlite 的 -wal 最常见）就如实记下，别假装清干净了。
        failed.push({ scope: id, path: item.src, why: (error && error.code) || String(error) })
      }
    }
  }

  /* 窗台上那棵树：不跟着这一世走。选了本子或物件就清账——
   * 浇水记录里每一句都是她写的，只清 md 或只清 json 都等于没清，所以两栏碰哪一栏都清全套。 */
  let tree = null
  if (ids.includes('notes') || ids.includes('things')) {
    tree = resetTree(ctx, { mode, archRoot, now, manifest })
    if (tree) {
      if (tree.failed && tree.failed.length) failed.push(...tree.failed)
      manifest.tree = { planted: tree.planted, watered: tree.watered, page: tree.page, script: tree.script }
    }
  }

  /* 对话记录：一次重开，全部真删。不管面板勾了什么、选的是挪进存档还是直接删。
   * 三处：世界的 conversations/、recall 用的 archive.sqlite、DSH 按房间工作区存的 zstd 会话；
   * 外加往日存档里可能还留着的对话正文——她有文件权限，这些都不能留。 */
  const purged = { conversations: 0, archive: 0, sessions: 0, archives: 0, failed: [] }
  const recordTargets = []
  const convDir = join(worldDir, 'conversations')
  if (existsSync(convDir)) recordTargets.push({ tag: 'conversations', path: convDir })
  for (const name of ['archive.sqlite', 'archive.sqlite-wal', 'archive.sqlite-shm']) {
    const file = join(worldDir, name)
    if (existsSync(file)) recordTargets.push({ tag: 'archive', path: file })
  }
  try {
    const zstdDir = sessionDirOfRoom(roomDir)
    for (const entry of readdirSync(zstdDir, { withFileTypes: true })) {
      if (entry.isDirectory() && /^session-/iu.test(entry.name)) {
        recordTargets.push({ tag: 'sessions', path: join(zstdDir, entry.name) })
      }
    }
  } catch {
    /* 没这个目录就是本来就没存过，不算失败 */
  }
  try {
    for (const name of readdirSync(worldDir)) {
      if (!name.startsWith(ARCHIVE_PREFIX) && !name.startsWith(OLD_PREFIX)) continue
      for (const rel of ['sessions', 'sessions-real', 'conversations']) {
        const dir = join(worldDir, name, rel)
        if (existsSync(dir)) recordTargets.push({ tag: 'archives', path: dir })
      }
    }
  } catch {
    /* 世界目录读不到就算了 */
  }
  // 先连库把内容清空（DSH 占着句柄删不掉文件时，这是唯一能真正清掉旧对话的办法），
  // 再删磁盘文件。顺序不能反：先删文件，DB 句柄指向的就是已解除链接的 inode，清不到。
  purged.archiveDb = purgeArchiveDb(worldDir)
  for (const target of recordTargets) {
    // archive.sqlite 主库刚被清空过表；这里再删文件（能删就删，删不掉无所谓，
    // 表已经空了，DSH 句柄里的也是空库）。
    try {
      rmSync(target.path, { recursive: true, force: true })
      purged[target.tag] += 1
    } catch (error) {
      purged.failed.push({ path: target.path, why: (error && error.code) || String(error) })
    }
  }
  // 不回写空库：DSH 的句柄还指向刚删除的旧 inode，新建文件它不会用；
  // 真要存新对话时 installArchive 自己会建。关键是上面的表已经清空，
  // 它的句柄里读到的是空库，旧对话再也回不来。
  try { mkdirSync(convDir, { recursive: true }) } catch { /* 留不下壳，用到时 DSH 自己建 */ }

  const shells = ids.some((id) => SCOPES.find((s) => s.id === id)?.shell) ? makeShells(ctx) : []

  // 空壳的时间也归零：否则她 room_read 一列，「课/ 12-03、书架/ 12-08」这些旧 mtime
  // 会被读成「之前住过、写过日记」，明明文件一个不剩。存档目录跳过，不伪造回看时间。
  const freshenedDirs = freshenRoomDirs(ctx, now)

  // 人设清了：留一页空的，省得她下次醒来连「我是谁」都找不到文件。
  if (ids.includes('persona')) {
    const file = join(worldDir, 'persona.md')
    if (!existsSync(file)) {
      try {
        writeFileSync(file, PERSONA_SHELL, 'utf8')
        if (mode === 'archive') {
          manifest.items.push({ scope: 'persona', rel: join('persona', 'persona.md'), dir: false, target: file, shell: true })
        }
      } catch {
        /* 写不进去就算了，DSH 会自己造 */
      }
    }
  }

  // 重开必须先停掉手上的活儿：否则上一个「她」登记的那件 write/cook 到点后会
  // 在新世界里突然落盘——她会当成有别人来写过。archive 模式把旧账本原件留进存档，
  // 然后把 epoch 加一、active 清空；即使账本文件被占着没删掉，epoch 一换旧任务也过不了归属核对。
  // 2026-12-11 localOnly（妹妹）：busy 账本和 epoch 是江晚汐的全局单例，绝不能动；
  // 妹妹被摘掉了会落盘的活儿工具，跳过这一步不会让旧任务串到她的新世界。
  let discardedBusy = null
  if (!localOnly) {
    try {
      const busyPath = join(dshHome(), 'chenchen.busy.json')
      if (existsSync(busyPath)) {
        const old = JSON.parse(readFileSync(busyPath, 'utf8').replace(/^\uFEFF/u, ''))
        discardedBusy = old && old.active ? old.active : null
        if (discardedBusy && mode === 'archive') {
          mkdirSync(archRoot, { recursive: true })
          writeFileSync(join(archRoot, 'chenchen.busy.json'), JSON.stringify(old, null, 2) + '\n', 'utf8')
          manifest.items.push({ scope: 'busy', rel: 'chenchen.busy.json', dir: false, target: busyPath, discarded: true })
        }
      }
      const nextEpoch = advanceEpoch(dshHome())
      manifest.busyEpoch = nextEpoch
    } catch {
      // 账本读写失败不该让重开失败；clearBusy 再兜一次底，epoch 换不了也先把活儿停了。
      try { clearBusy() } catch { /* 实在写不进就算了 */ }
    }
  }

  // 作息写回去：静默时段、起床时间、人设里那行，三处一起。重开擦的是「这一世」，
  // 几点睡几点起是「这个人」，不该跟着换。原来漏了这一步，重开后就是默认的 23:10。
  // 只在真会碰到作息的两栏被选中时才写：只清日志/记忆时不该凭空多出一份人设文件。
  const routineAffected = ids.some((id) => id === 'persona' || id === 'settings')
  if (!localOnly && routineAffected && routineBefore && routineBefore.sleepAt && routineBefore.wakeAt) {
    try {
      const kept = writeRoutine({ sleepAt: routineBefore.sleepAt, wakeAt: routineBefore.wakeAt }, dshHome())
      manifest.routine = { sleepAt: kept.sleepAt, wakeAt: kept.wakeAt }
    } catch (error) {
      failed.push({ scope: 'routine', path: 'chenchen.persona.json', why: '作息没写回去：' + ((error && error.message) || String(error)) })
    }
  }

  if (mode === 'archive') {
    try {
      mkdirSync(archRoot, { recursive: true })
      writeFileSync(join(archRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
    } catch (error) {
      return { ok: false, error: '存档写不进去：' + ((error && error.message) || error), archive: archRoot, failed }
    }
  }

  return {
    ok: true,
    mode,
    archive: archRoot,
    moved: manifest.items.filter((i) => !i.shell).length,
    scopes: selected,
    alwaysPurged: ALWAYS_PURGE,
    purged,
    oldArchives,
    shells,
    freshenedDirs,
    tree,
    failed,
  }
}

/** 往日存档：这个世界的 _重开-* 和老的 _旧数据-*。 */
export function listArchives(room) {
  const worldDir = worldDirOf(room)
  let names = []
  try {
    names = readdirSync(worldDir)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!name.startsWith(ARCHIVE_PREFIX) && !name.startsWith(OLD_PREFIX)) continue
    const dir = join(worldDir, name)
    let info = null
    try {
      info = statSync(dir)
    } catch {
      continue
    }
    if (!info.isDirectory()) continue
    let manifest = null
    try {
      manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
    } catch {
      manifest = null
    }
    const stat = measure(dir)
    out.push({
      name,
      at: manifest && manifest.at ? manifest.at : new Date(info.mtimeMs).toISOString(),
      count: stat.count,
      bytes: stat.bytes,
      restorable: Boolean(manifest && Array.isArray(manifest.items)),
      scopes: manifest && Array.isArray(manifest.scopes) ? manifest.scopes : [],
    })
  }
  return out.sort((a, b) => (a.name < b.name ? 1 : -1))
}

/**
 * 重开前先清掉往日的存档。她有文件权限，存档里的日记、照片、心情迟早会被她逛到——
 * 看见「上一次的自己」就露馅了。所以每次重开，旧存档一律真删，不留放回的路；
 * 两个地方都扫：世界的 _重开-*，以及老版本把存档放过的 soulmate/plugin-sessions。
 * 只认这两个前缀的目录，别的一概不碰。
 */
export function purgeOldArchives(room, { localOnly = false } = {}) {
  const deleted = []
  const failed = []
  const roots = [worldDirOf(room)]
  // localOnly 时只清这个世界的旧存档；soulmate/plugin-sessions 是江晚汐的全局目录。
  if (!localOnly) {
    try { roots.push(join(dshHome(), 'soulmate', 'plugin-sessions')) } catch { /* 没这个目录就算了 */ }
  }
  for (const root of roots) {
    let names = []
    try { names = readdirSync(root) } catch { continue }
    for (const name of names) {
      if (!name.startsWith(ARCHIVE_PREFIX) && !name.startsWith(OLD_PREFIX)) continue
      const dir = join(root, name)
      try {
        if (!statSync(dir).isDirectory()) continue
        rmSync(dir, { recursive: true, force: true })
        deleted.push(dir)
      } catch (error) {
        failed.push({ path: dir, why: (error && error.code) || String(error) })
      }
    }
  }
  return { deleted, failed }
}

/**
 * 把一份存档放回去。放之前，现在占着位置的东西先挪进 `<存档>/_放回前-<时间>/`，不覆盖。
 * 只认带 manifest 的（老的 `_旧数据-*` 没有清单，猜不出每样该回哪，只能手拷）。
 */
export function restoreArchive(room, name, { now = Date.now(), localOnly = false } = {}) {
  const safe = String(name || '')
  if (!/^_[^\\/:*?"<>|]{1,60}$/u.test(safe)) return { ok: false, error: '存档名不对' }
  const worldDir = worldDirOf(room)
  const dir = join(worldDir, safe)
  if (!existsSync(dir)) return { ok: false, error: '没有这份存档' }

  let manifest = null
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return { ok: false, error: '这份存档没有清单（是老的 _旧数据），只能手动拷回去' }
  }
  if (!manifest || !Array.isArray(manifest.items)) return { ok: false, error: '清单是坏的' }

  const home = dshHome()
  // localOnly：只把东西放回这个世界自己的目录。别的世界的存档里若混着 soulmate/、~/.dsh
  // 这类全局 target，绝不能顺着清单写到江晚汐的文件上去。
  const roots = localOnly ? [worldDir, join(worldDir, 'room')] : [worldDir, join(home, 'soulmate'), home]
  const aside = join(dir, '_放回前-' + stampOf(now))
  const moved = []
  const failed = []

  for (const item of manifest.items) {
    const target = resolve(String(item.target || ''))
    // 清单是磁盘上的文件，谁都能改：只认落在世界 / soulmate / ~/.dsh 里的目标。
    if (!roots.some((root) => inside(root, target))) {
      failed.push({ path: target, why: '越界' })
      continue
    }
    const src = join(dir, item.rel)
    if (!existsSync(src)) {
      failed.push({ path: src, why: '存档里没有这一份了' })
      continue
    }
    try {
      if (existsSync(target)) moveTo(target, join(aside, item.rel))
      moveTo(src, target)
      moved.push(item.rel)
    } catch (error) {
      failed.push({ path: target, why: (error && error.code) || String(error) })
    }
  }

  return { ok: true, restored: moved.length, moved, failed, aside: moved.length ? aside : '' }
}

/**
 * 彻底删掉一份往日存档。名字校验和放回一样严，只删世界目录下 `_重开-*` / `_旧数据-*` 的目录。
 */
export function deleteArchive(room, name) {
  const safe = String(name || '')
  if (!/^_[^\\/:*?"<>|]{1,60}$/u.test(safe)) return { ok: false, error: '存档名不对' }
  if (!safe.startsWith(ARCHIVE_PREFIX) && !safe.startsWith(OLD_PREFIX)) {
    return { ok: false, error: '只能删重开存档' }
  }
  const dir = join(worldDirOf(room), safe)
  if (!existsSync(dir)) return { ok: false, error: '没有这份存档' }
  try {
    const stat = statSync(dir)
    if (!stat.isDirectory()) return { ok: false, error: '这不是存档目录' }
    rmSync(dir, { recursive: true, force: true })
    return { ok: true, deleted: safe }
  } catch (error) {
    return { ok: false, error: (error && error.code) || String(error) }
  }
}
