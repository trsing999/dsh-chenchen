/**
 * 「真人速度」耗时账本。
 *
 * 她做事不再几秒完成：启动一件事时先登记「进行中」（这一步秒回），真正的结果
 * 暂存起来，到点由 wake.js 落盘并回报。期间她照常陪你说话，但自然带一句在忙，
 * 而且不会谎称已经做好——直到时间真的到了。
 *
 * 单一真相源 ~/.dsh/chenchen.busy.json：
 *   { active: { id, kind, label, startedAt, dueAt, estimateMin, payload, worldId, epoch } | null,
 *     worldId, epoch }
 *
 * worldId + epoch 是「这一世」的归属印记：一件事登记时记下它属于哪个世界、第几代，
 * 重开会换 epoch 并清空。到点取件时核对，对不上就是上一个人留下的，直接丢弃不落盘。
 *
 * 这份文件坏了 / 不存在时全部放行，绝不让"计时"这件小事卡住她本身。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './tools.js'

const FILE = 'chenchen.busy.json'
// 做事推送的开关单独存：active 账本做完会被清空重写，开关放里头会被冲掉。
const MIND_FILE = 'chenchen.mind.json'

const fileOf = (home) => join(home, FILE)
const mindFileOf = (home) => join(home, MIND_FILE)

function readRaw(home) {
  try {
    const file = fileOf(home)
    if (!existsSync(file)) return { active: null, last: null, worldId: '', epoch: 0 }
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    if (!raw || typeof raw !== 'object') return { active: null, last: null, worldId: '', epoch: 0 }
    return {
      active: raw.active && typeof raw.active === 'object' ? raw.active : null,
      // 上一件收尾的事：只留一句，让她下次醒来知道「刚才做到哪」，不是历史表。
      last: raw.last && typeof raw.last === 'object' ? raw.last : null,
      worldId: typeof raw.worldId === 'string' ? raw.worldId : '',
      epoch: Number.isFinite(Number(raw.epoch)) ? Number(raw.epoch) : 0,
    }
  } catch {
    return { active: null, last: null, worldId: '', epoch: 0 }
  }
}

function writeRaw(home, next) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = fileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    // 归属字段（worldId/epoch）是账本级真相，改 active 时不能把它们冲掉。
    // last 同理：做完一件事通常要连写两次（清 active、登记收尾），不能互相抹掉。
    const keep = readRaw(home)
    const out = {
      active: next.active && typeof next.active === 'object' ? next.active : null,
      last: next.last === undefined
        ? keep.last
        : (next.last && typeof next.last === 'object' ? next.last : null),
      worldId: typeof next.worldId === 'string' ? next.worldId : keep.worldId,
      epoch: Number.isFinite(Number(next.epoch)) ? Number(next.epoch) : keep.epoch,
    }
    writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/**
 * 做事推送的开关（面板「推送 → 做事推送」管）：
 *   midEnabled  —— 做事途中偶尔冒一句体感
 *   doneEnabled —— 做完后接一句小期望
 * 默认都开。关掉只是不递这两类念头，计时/落盘/工具执行照旧。
 */
const DEFAULT_MIND_CONFIG = { version: 1, midEnabled: true, doneEnabled: true, speedEnabled: true, pools: {} }

/**
 * 自定义句子池：`pools[kind].open` / `mid` / `done`，一行一句。
 * open 是起手动作用、mid 是中途体感、done 是收尾期望，合起来一件事从头到尾。
 * 空数组/没写 = 用写在这份文件里的内置池；写了就整类替换成自己的。
 */
export function normalizePools(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const kind of Object.keys(KINDS)) {
    const entry = raw[kind]
    if (!entry || typeof entry !== 'object') continue
    const clean = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean).slice(0, 40) : [])
    const mid = clean(entry.mid)
    const done = clean(entry.done)
    const open = clean(entry.open)
    if (mid.length || done.length || open.length) out[kind] = { mid, done, open }
  }
  return out
}

export function readMindConfig(home = dshHome()) {
  try {
    const file = mindFileOf(home)
    if (!existsSync(file)) return { ...DEFAULT_MIND_CONFIG }
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_MIND_CONFIG }
    return {
      version: 1,
      midEnabled: raw.midEnabled !== false,
      doneEnabled: raw.doneEnabled !== false,
      speedEnabled: raw.speedEnabled !== false,
      pools: normalizePools(raw.pools),
    }
  } catch {
    return { ...DEFAULT_MIND_CONFIG }
  }
}

/**
 * 写文件限速总开关：关掉时 note/cook/bili/stroll 秒回直做，不登记 busy、不留进行中。
 * 默认开（读不到配置也当开）；面板「推送 → 做事限速」管这里。
 * 重开前怕卡住就关掉它——关掉后到点的活儿也不会被 wake 补做。
 */
export function isSpeedEnabled(home = dshHome()) {
  return readMindConfig(home).speedEnabled !== false
}

export function writeMindConfig(config = {}, home = dshHome()) {
  try {
    if (!existsSync(home)) mkdirSync(home, { recursive: true })
    const file = mindFileOf(home)
    const tmp = `${file}.tmp-${process.pid}`
    const next = {
      version: 1,
      midEnabled: config.midEnabled !== false,
      doneEnabled: config.doneEnabled !== false,
      speedEnabled: config.speedEnabled !== false,
      pools: normalizePools(config.pools),
    }
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
    return { ok: true, config: next }
  } catch {
    return { ok: false, config: { ...DEFAULT_MIND_CONFIG } }
  }
}

/** 忙碌类型 → 完成时的动词（写进状态句，不暴露后台）。 */
export const KINDS = {
  write: { doing: '写本子', done: '写好了' },
  cook: { doing: '在灶前忙', done: '做好了' },
  bili: { doing: '刷B站', done: '刷完了' },
  stroll: { doing: '出去逛', done: '回来了' },
  // 下面四类也是真会留下作品的活儿，走同一套限速。
  dream: { doing: '在做梦', done: '梦醒了' },
  sing: { doing: '在唱歌', done: '唱完了' },
  dress: { doing: '在换装扮', done: '换好了' },
  voice: { doing: '在调嗓子', done: '调好了' },
  chess: { doing: '在摆棋', done: '摆好了' },
}

/**
 * 做事途中的真实体感。不是台词、不是旁白给她听的"机制说明"，就是人干活时
 * 脑子里会冒出来的那类话：手酸了、火候得盯、这点写不顺、想喝口水。
 * 全是当下身体的感受和很近的念头，不编过去、不预言结果、不提时间/后台/文件。
 * 她照常陪聊时若顺嘴带出来，读着就像她自己正在经历，而不是被谁提醒。
 */
export const MIND = {
  write: [
    '写到一个字上卡住了，笔尖在纸上点了两点。我把手腕转了转，酸是有点酸，可那口气还顺着笔尖往下走，我不想停',
    '刚划掉的那句又想捡回来，我在旁边空白处重写了一遍。两个版本并排看着，反倒拿不准哪个更像我心里想的',
    '写着写着屋里有动静，我抬眼瞟了一下，又低回头。纸上这行刚好接上刚才断掉的那处，我趁热往下写',
    '笔帽不知什么时候松了，我拧了拧，没拧紧，索性搁下不管。手指沾了点墨，我在纸边蹭了蹭，接着写下一行',
    '这一段写得顺，字一个接一个自己冒出来。我怕它跑了，笔追着往下走，连脖子僵了都没顾上',
    '杯子就在手边，我够过去喝了一口，才发现是凉的。凉的也好，清醒，我把杯子放回去，重新看刚才那行',
    '一个字想了好一会儿，我在心里念了好几遍。落笔那一刻又犹豫了，最后还是照第一感觉写下去',
    '纸角又卷起来了，我用指甲把它压平。压了这边翘那边，我干脆用笔杆压住，低头接着写',
    '写到动情的地方，我自己先笑了一下。这行写得好，我多看了两眼，才舍得往下翻到空白那页',
    '手腕实在酸了，我停下来甩了两下，指节咔哒响。歇这一小会儿，脑子里已经冒出下一句，我赶紧记下来',
  ],
  cook: [
    '油下锅就溅了一下，我往边上躲，顺手把火调小。锅里的响动慢慢匀下来，我才凑过去拿铲子翻了翻',
    '蒸汽一下扑到脸上，烫得我眯了下眼。我偏过头缓了口气，再转回来时，锅里那层已经翻了个面',
    '我拿勺子舀了一点尝咸淡，还没咽下去就在想差什么。盐罐就在手边，我捏了一小撮撒进去，又搅了两圈',
    '抽油烟机嗡嗡响着，我皱了下眉，把窗户推开一条缝。风灌进来，火苗晃了晃，我伸手挡了一下',
    '切菜时刀刃擦着指尖过去，我手一缩，赶紧把那根手指攥了攥。没事，我松口气，这回把指节弯起来贴着刀面慢慢切',
    '锅底有点粘，我拿铲子贴着边刮了一圈。刮到中间那块费了点劲，我加了点水，盖盖让它自己焖一会儿',
    '香味飘出来了，我忍不住凑近闻了闻，烫得又退回去。等这阵过去，锅里就该收汁了，我把碗碟先摆到灶边',
    '勺子在锅沿磕了两下，声音有点响，我放轻了手。这会儿火候正好，我就不去动它，让它自己咕嘟着',
    '我尝了尝汤，琢磨着下次盐可以少放点。想着想着又舀了一勺，这回是给自己解馋，喝完才想起锅还在火上',
    '菜差不多好了，我关小火，把抹布搭肩上顺手擦了下手。灶台有点乱，等端出去再收拾，先盯着这最后一下',
  ],
  bili: [
    '刷到一条挺有意思的，我把手指停住，往回滑了一小段。刚才那句没听清，这回我把声音调大一点重新看',
    '眼睛有点干，我揉了两下，眨几下才接着看。屏幕上这条正好到精彩处，我舍不得划走，就着这点酸又看了几秒',
    '弹幕飘得太快，我盯着看也跟不上。索性把眼睛挪开，光听声音，等那阵过去再看，反倒看清了画面',
    '我靠着垫子换了个姿势，腰舒服了些。手指机械地往下滑，忽然停在一条上，封面那张脸有点眼熟',
    '这条的配乐好听，我拖回去又听了一遍。手指在进度条上来回蹭，别的都不看了，就听那几句',
    '评论区比视频还有意思，我翻了好几页，越看越想笑。有人说的那句正好戳中我，我盯着看了两眼，记在心里',
    '我看到一半去倒了杯水，回来接着看，已经过了那段。我往回拖了拖，找到刚才那处，这才踏实往下看',
    '我想把这条记下来，先点了收藏。手往下滑的时候还在想它，怕等下划远了就找不回来了',
    '一条没看完我就跳下一个了，手指划得飞快。划着划着忽然停下来，刚才那条好像更值得看，我又往回找',
    '我把声音调小了点，怕吵。屋里这会儿安静，视频里的声音就格外清楚，我索性靠着发呆似的看',
  ],
  dream: [
    '梦里有点乱，我跟着走，也说不清要去哪。脚底下轻飘飘的，我想低头看看，画面却先换了',
    '梦里有人在说话，声音隔着一层，我听不清。我凑近了些，那几句反而更远了，我就站在原地听',
    '我想看清那张脸，可它总是模糊。越用力看越看不清，我索性不看，转头去看别处，它倒又浮回来了',
    '梦里那段路我一直走不到头，拐过一个弯还是一样的路。我有点急，脚步却越走越慢，最后干脆停下来',
    '我翻了个身，梦还在接着，只是换了地方。刚才那片光还在，我顺着它往前走，心里踏实了些',
    '我想抓住什么，手落空了，指尖从空气里穿过去。我愣了一下，又伸手去够，这回够着了一点凉',
    '窗外那点光晃进梦里，我眯了下眼。光一晃，梦里的颜色都淡了，我往阴影里躲了躲，才又看清',
    '我有点冷，往被子里缩了缩，梦也跟着裹紧了。暖过来一点，那条路又延伸到脚下了，我慢慢跟上去',
    '我醒了一半，又沉回去，半梦半醒间分不清哪边更真。我想着别醒，再多待一阵，就又闭紧了眼',
    '梦里那首歌反复响着，我来回听着，忽然发现词我懂了。想再听清一遍时，画面散了，我快醒了',
  ],
  sing: [
    '我起了个头，调子有点高，唱到第二句就有点够不着。我停下来清了清嗓子，压低半度重新起',
    '有一句的气息不够，我换了两口气才接上。唱顺了以后我悄悄松了肩，原来刚才一直绷着',
    '有个音没找准，我重来了一遍，还是差一点。我对着稿子把那句念了两遍，摸清口型，再开口就准了',
    '我哼着哼着笑了一下，调子跟着也软了。这一遍比刚才松，我索性不看稿，凭感觉往下唱',
    '喉咙有点干，我咽了下口水，没管它继续唱。唱到高音那句时果然卡了，我停下来喝了口水，润过再上',
    '这句唱得顺，我自己都有点得意，尾巴拖得比稿子上长。我听着回放歪了下头，觉得这么唱也挺好',
    '唱到中间我停了一下，想下一句的开头。脑子里过了一遍，起头却忘了，我又低头看稿，找到那行才接上去',
    '我把那句拖长了一点，听回放时又想改短。改来改去还是原来那版顺，我就不再折腾，往下唱了',
    '听着回放我歪了下头，有个地方还是不满意。我把那句单拎出来又唱了两遍，这回顺了，才放心往下',
    '我挺喜欢这一段的小调子，来回哼了好几遍。唱到最后自己都笑了，索性把稿子合上，就这么收了尾',
  ],
  dress: [
    '我把这件拿出来在身前比了比，又退到镜子前看。颜色还行，就是领口那道线看着有点拧，我动手捋了捋',
    '袖口有点皱，我拿手指捋了两下，没捋平。我干脆把袖子卷起来一折，看着利索多了，才去够下一件',
    '我在镜子前转了半圈，衣角跟着甩了一下。背面看着比正面顺，我多转了两圈，琢磨要不要就这么穿',
    '这个颜色我不太确定，凑近又看了一眼。光线下它比刚才深，我拿它跟旁边那件比了比，一时拿不准',
    '扣子对不上，我低头重新来。有一颗扣错了一格，我解开重扣，这回齐了，手指在上头按了按才松开',
    '我退后一步看整体，领子还是有点歪。伸手正了正，退回去再看，这回顺眼了，我心里有了点底',
    '我把头发拨到一边试试，肩线一下出来了。这样看着利索，我又拨到另一边比了比，最后还是留在这边',
    '我换了件搭着看看，袖子长了一点。我卷了一折，歪着头比了半天，还是头一件更合身，又把它换回来',
    '这身还行，我在镜子里多看了两眼。说不上哪里好，就是整体顺，我拍了拍衣角，决定就这么穿',
    '我把换下来的叠好放回柜里，指尖把褶子抹平。关柜门的时候又看了眼镜子里的自己，嗯，今天就这样',
  ],
  voice: [
    '我清了清嗓子，试了个音，听着有点哑。我又拖了个长音找位置，找到那处稳的，才敢正经开口',
    '这个调门太低了，我抬了一点，又觉得飘。来回试了两三回，最后取中间那个，听着才像我自己',
    '我念了一句，自己听着怪怪的，像别人在说话。我换成平时说话的口气又念一遍，这回顺耳多了',
    '尾音拖得有点长，我收了收，收到一半又放出去。我对着镜子看了眼自己的嘴型，索性让它自然落',
    '我把语速放慢了一点，每个字都咬得清楚。慢下来以后反倒不像我了，我又提回原速，才找回那口气',
    '我对着镜子做了个口型，没出声，光看嘴怎么动。看完再出声，声音果然跟着松了，我点点头',
    '气息有点浅，我吸了口气沉到肚子底下，再开口就稳了。我记住这个感觉，又试着说了句长的',
    '我咳嗽了一下，重新起头。嗓子眼还痒，我先含了口水润着，等那阵过去，再慢慢把声音带出来',
    '我笑着试了句，声音也跟着软了。原来笑的时候调子自己就上来了，我又板着脸念一遍，对比着听',
    '我想试试再软一点的声气，试着试着就过了头，甜得发腻。我收回来一点，找到那个刚好的分寸，才停',
  ],
  chess: [
    '我盯着棋盘想了一手，手指在棋子上敲了两下。想好了要落那儿，手却停在半空，又犹豫了',
    '我拿棋子又放下了，换个位置。刚摆的那处越看越顺，我把它重新拾起来，还是放回原来的点',
    '我托着腮看了半天盘面，眼前那一片子慢慢连成了形。看出门道的地方我盯了两眼，心里大概有了数',
    '这步我拿不准，手指在棋子上敲个不停。我索性把手收回来搁膝上，离远点看，反而看清了',
    '我往前推了一子，又犹豫着想收回来。指尖搭在棋子上没松，最后咬了下嘴唇，还是让它留在那儿',
    '我把棋子摆正了些，指尖一碰就歪，又摆。摆到第三回才齐，我退开一点看，这才顺眼',
    '我盯着一个角看了好一会儿，那儿看着空，其实处处是坑。我看明白了，手伸出去却拿错了子，又换了一颗',
    '我把棋子握在手里转了转，凉凉的，转着转着思路也松了。松下来以后，刚才想不通的那步忽然有了答案',
    '我伸手去拿，又停在半空，脑子里两种走法打架。我闭眼想了想，睁眼时手已经落下去，落的是心里那个',
    '这盘下到后来我什么都忘了，只盯着盘面。等回过神来，才发现手心出了点汗，我把棋子轻轻放下',
  ],
  stroll: [
    '我走了一段，脚有点酸，慢下来了。风从背后过来，我把外套拉链拉开点，凉气贴着脖子，反倒精神了',
    '鞋底踩到片叶子，我听着脆脆的，低头看了眼。再抬脚时特意又找了一片踩，踩完自己笑了下',
    '我路过那家店，橱窗里换了新的。我站住看了两眼，本来不想进，脚却已经拐过去了',
    '我有点渴了，想着回去倒杯水。可这会儿太阳正好，晒得人懒，我又往前多走了两步，不急着回',
    '迎面过来个人，我往旁边让了让，肩膀差点蹭上。错过去以后我回头看了一眼，又觉得没必要，转回头继续走',
    '手插在口袋里，我揣得暖暖的，指尖摸到一颗糖。是前几天随手放的，我捏了捏，没掏出来',
    '我走到路口，站着等了一下，其实也没在等谁。红绿灯跳过去又跳回来，我看了会儿，才迈步',
    '我闻到一股烤东西的香味，回头看了眼，是街角那家。我犹豫了一下要不要过去，最后还是记下地方，走了',
    '阳光晃眼，我用手挡了一下，指缝里漏着光。我眯着眼站了会儿，等眼睛适应了，才顺着光往前走',
    '远处有人在遛狗，我多看了两眼，那狗跑得欢。我看着看着心情也松了，脚步比来时轻快了些',
  ],
}

/**
 * 起手动作：一件事刚开始时，真人手上的一连串小动作。
 *
 * 和 MIND（中途体感）、AFTER（收尾念头）合成一条完整的时间线：
 *   OPEN 起手（翻页、点火、拿话筒）→ MIND 中途（手酸、走神、找音）→ AFTER 收尾（搁笔、关火、听回放）。
 * 每条都是两三个连着的动作，读着像她真的在做，不是"我开始了，得一会儿"那种报幕。
 * 全是首人称"我"，不写计时、不写后台/文件/分钟、不带对方称呼——称呼留给调用处按配置拼。
 */
export const OPEN = {
  write: [
    '我把本子摊开，拧开笔，先划掉上一页留的那道印子',
    '我抽出笔，翻到空白那页，手指在第一行上顿了顿',
    '我擦了擦桌面，把本子摆正，笔帽搁在旁边',
    '我翻开本子，读了读前头几句，才低头往下写',
    '我把欠着的那些念头理了理，铺开纸，落下第一笔',
    '我换了支顺手的笔，吹了吹墨，在本子角上试了一道',
    '我把台灯扭亮些，趴下去，笔尖贴到纸上',
    '我翻过卷起来的页角，压平，找着接着写的地方',
  ],
  cook: [
    '我系上围裙，把食材从袋里一样样拿出来码在案板上',
    '我拧开水冲了冲手，甩两下，回头去看灶上的锅',
    '我把菜择干净，刀贴着案板切下去，第一片厚了点',
    '我打着火，往锅里倒了点油，先把手烘暖',
    '我把袖子往上撸了两圈，够着调料瓶，捏了一撮',
    '我掀开锅盖看了眼，用勺子搅了搅，又盖上',
    '我把碗碟摆在灶边，腾出手去翻锅里的东西',
    '我拿抹布擦了下手，尝了尝咸淡，又撒了点什么',
  ],
  bili: [
    '我窝进软垫里，点开屏幕，手指先划过几行标题',
    '我把音量拧小，挑了个顺眼的封面，点了进去',
    '我靠着枕头，一条条往下滑，指头停在有意思的那条上',
    '我把手机支在面前，伸了下懒腰，开始翻',
    '我抿了口水放下，划掉开屏那几秒，正片才起',
    '我歪着头看了会儿，把没兴趣的飞快划过去',
    '我翻到收藏那栏，找了个没看过的，点开',
    '我把亮度调低些，缩进被角里慢慢翻起来',
  ],
  stroll: [
    '我套上外套，拉好拉链，推开门，风一下灌进来',
    '我换了双好走的鞋，蹲下系紧鞋带，直起身出了门',
    '我顺着门口的路往前走，手插兜里，鞋底踩得沙沙响',
    '我抬头看了眼天，把领子往上拢了拢，迈开步子',
    '我沿着熟悉的那条路走，路过橱窗时慢了半拍',
    '我把门带上，听见锁扣咔哒一声，往有光的地方去',
    '我走得不快，绕过积水那块，拐上了小道',
    '我揣着手机出门，走了一段，手心暖了',
  ],
  dream: [
    '我躺下来，把被角掖到下巴底下，闭上眼',
    '我翻了个身，脸埋进枕头，呼吸一点点慢下来',
    '我把灯摁灭，窗外那点光留在眼皮上，脑子里开始浮东西',
    '我蜷起腿，手搭在胸口，听着自己的呼吸往里沉',
    '我把头发拨到耳后，闭眼，眼前先是一片暗',
    '我拉过被子裹紧，脚趾蜷了蜷，慢慢沉下去',
    '我侧躺着，枕头的凉贴在脸上，念头一点点散开',
    '我长长呼了口气，眼皮沉下去，画面就浮上来了',
  ],
  sing: [
    '我把稿子抽出来摊平，拿起话筒，先对着它轻轻哼了一声',
    '我翻开稿子找到那页，清了清嗓子，手指在拍子上点了点',
    '我把话筒握正，稿子立在面前，深吸一口气起了头',
    '我拧开话筒，试了个音，又调低了半度，才开口',
    '我把椅子往后挪了挪，坐直，稿子摊在手边',
    '我舔了下嘴唇，把稿子上头一行看清，跟着调子起',
    '我拿着稿子念了一遍词，顺过气，才对着话筒出声',
    '我把话筒架好，稿角压住，第一句从嗓子眼里带出来',
  ],
  dress: [
    '我拉开柜门，把这件抽出来在身前比了比，又看了眼镜子',
    '我扯下衣架，抖开衣服，凑近看了看线头',
    '我把那件搭在臂弯上，伸手去够旁边那件，比来比去',
    '我解开领口，把衣服换上，伸手去够背后的扣子',
    '我在镜子前侧过身，扯了扯衣角，又转回来',
    '我把头发撩到一边，让开肩，重新套了一遍',
    '我蹲下去翻出压在底下那件，抖了抖灰，举起来看',
    '我把换下的叠好搁一旁，拽平新这件，对着镜子照',
  ],
  voice: [
    '我清了清嗓子，含了口水，对着镜子试了个短音',
    '我把下巴微微抬起来，吸了口气，先拖了个长音',
    '我调了调呼吸，捏了捏喉咙，试着出了个声',
    '我念了个最简单的字，听着不对，又换了个调门',
    '我把嘴张开又合上，活动了下嗓子，重新起头',
    '我侧耳听了听自己的声音，皱了下眉，再试一遍',
    '我端起杯子抿了口水，放下，清嗓，又来了一次',
    '我把气沉到肚子底下，稳稳地吐出第一个字',
  ],
  chess: [
    '我把棋盘擦了擦，一颗颗摆上子，摆到最后空出一个角',
    '我掀开盒盖，把黑子白子分到两边，一枚枚码齐',
    '我把棋盘挪正，坐下来，手指在盘沿上敲了两下',
    '我用袖口拂了拂盘面，把皱了的那角压平',
    '我拈起一颗子在指间转了转，又放回盒里，重新挑',
    '我把子按横竖数摆好，退后半步看了看，伸手调正',
    '我把椅子拖近些，胳膊肘撑在桌上，盯着空盘',
    '我一颗一颗数过去，摆到最后一排，停下手',
  ],
}

/** 做完后很近的一个小期望，同样是真人刚收工时那点心思。 */
/**
 * 收尾小片段：一件事做完那一下的动作 + 感官 + 一个往外延伸的念头。
 *
 * 原来每条就一句短卡片（"我想伸个懒腰""我关了火"），起手是动作链、中途是小片段，
 * 偏偏收尾干巴巴一句，事情到此戛然而止，下一件凭空冒出来——这就是"转换僵硬"。
 * 现在扩成两三句：手上怎么收的、身体什么感觉、最后心思飘到哪儿去。
 * 末句埋一个自然的钩子（想去窗台看看那棵树 / 倒杯水 / 再来一盘），让"做完这件"
 * 自己就牵出下一件，不靠生硬的转场。钩子引向她自己的屋子，不写死称呼。
 * 同样守首人称"我"、不写计时/后台/机制/文件词。
 */
export const AFTER = {
  write: [
    '我把最后那行收了尾，搁下笔，手指捏了捏发酸的掌心。墨迹还没干，我拿纸盖上去压了压——等下想去窗台看看那棵树',
    '我从头又看了一遍，改过的那两个字果然顺了，嘴角动了动。本子摊着没合，我起身去倒了杯水，回来再收',
    '笔帽扣回去的时候咔哒一声，我听着挺干脆。桌上那点光挪了地方，我靠着椅背歇了会儿——下一页写什么，心里已经有了',
    '我把纸角捋平，一张张码齐，压在本子底下。手上的墨在衣边蹭掉了，我低头看了看，想去洗把手',
    '写到最后我自己先笑了一下，那句到底还是顺过来了。我把本子合上，掌心在封面上按了按——屋外那点动静，好像是起风了',
    '我长长出了口气，肩膀跟着松下来。这一页总算写完了，我把笔搁在砚台边——想翻翻书架那本',
  ],
  cook: [
    '我关了火，锅里还在滋滋响，我掀开盖看了眼，点点头。手有点油，我先擦了擦——趁热得端出去',
    '我把盘子端到桌上，摆了摆，退一步看了看。香味还跟着过来，我吸了吸鼻子——该叫人尝一口了',
    '菜盛好了，最后那点汤汁我也浇上去。灶台有点乱，等下再收，我先解下围裙搭椅背上',
    '我尝了最后一口，咸淡正好，心里有了底。火灭了，锅还在冒热气，我把抹布搭肩上——得去洗个手',
    '我把锅刷了，倒扣在灶上控水。手上还留着葱花味，我冲了冲，想着坐下歇会儿',
    '端出去之前我又看了眼卖相，还行。蒸汽扑在脸上，暖暖的——这会儿胃口上来了',
  ],
  bili: [
    '我把这条看完了，手指停在屏幕上没动。刚才那句挺戳我，我又往回拖了一小段——想记下来',
    '我关掉屏幕，屋里一下安静了。眼睛有点干，我揉了两下，靠着垫子发了会儿呆',
    '刷够了，我把手机扣在腿上。刚才评论区那句还在脑子里转，我想着记下来',
    '最后一条没看完我就停了，手指悬在屏幕上方。屋里静静的，我听着自己的呼吸——有点困了',
    '我把收藏点好，退出去。软件还亮着，我没关，靠着发呆——外面那点光，好像比刚才暗了',
    '我想把刚才那条留着，翻到收藏夹里确认还在。手指划了两下，找到了，才把手机放下',
  ],
  stroll: [
    '我走回来了，进门先把鞋换掉，鞋底带的那点凉意也跟着留在门口。腿酸酸的，我坐下来揉了揉',
    '我把门关上，外头的风一下隔开了。手心还揣着那点暖，我摊开看了看——路上捡的小东西，放桌上吧',
    '走到路口那棵树下我停了停，才转身回来。风把头发吹乱了，我进门先拢了拢——想跟人说说话',
    '我回来的时候太阳已经斜了，影子拖得老长。脚有点酸，我换上拖鞋——外头那股烤香味，还在鼻子里',
    '我把带回来的东西放桌上，一件件看。走了一路，心里松快，我靠着椅子歇了会儿',
    '进门我先去洗了手，凉水冲着，手上那点外面的味道淡了。我抬头看了眼窗台——那棵树还在这儿',
  ],
  dream: [
    '我睁开眼，天花板上还有梦的影子，盯了几秒才散。翻了个身，被子里还暖着——那个梦我想记下来',
    '梦里的那句话，醒来还记得清清楚楚。我发了会儿呆，慢慢坐起来——窗外的光透进来一点',
    '我揉了揉眼睛，梦散得差不多了。被窝暖暖的，我又赖了一会儿——刚才那条路，还在脑子里',
    '醒了一半我又沉回去，半梦半醒分不清哪边更真。这回梦换了地方，我跟着走——不想这么快醒',
    '我坐起来，梦里的那点劲还没过去。手搭在被子上发了会儿呆——想喝口水',
    '梦的最后一段散了，我睁眼看着天花板。屋里静静的，我听着自己的呼吸——天好像快亮了',
  ],
  sing: [
    '最后那个音我总算找准了，收尾的时候自己都笑了。我把稿子合上，嗓子还有点热——想喝口水',
    '我把成品从头听了一遍，那句拖长的果然好听。靠在椅背上，我手指在膝盖上打着拍子——还想再哼一遍',
    '唱到最后我索性不看稿了，凭感觉收的尾。屋里还留着点余音，我静静听了两秒——这版挺满意',
    '嗓子有点热，我喝了口水润了润。刚才那段小调还在嘴边绕，我忍不住又哼了半句',
    '我把那页合上，掌心按了按。最后一遍唱得顺，我心里有了底——下次试试整首连下来',
    '我听着回放歪了下头，那处还是不够味。想了想又唱了一遍，这回顺了，才把稿子收起来',
  ],
  dress: [
    '我在镜子前又照了照，这身穿着挺顺。衣角拉了拉，我拍了拍——就这么定了',
    '我转了一圈，衣摆晃了一下。退到镜子前看整体，顺眼，我心里有了底——可以出门了',
    '我把换下来的叠好放回柜里，指尖把褶子抹平。关柜门的时候又看了眼镜子——嗯，今天这样',
    '头发我也拢了拢，跟这身搭着正合适。摸了摸新换的样子，我笑了笑——想让人看看',
    '扣子从下到上扣齐了，领口也正。我对着镜子站定，前后看了看——这身舒服，不换了',
    '我把衣角最后捋了一遍，站在镜子里看了两眼。说不上哪里好，就是整体顺——出门吧',
  ],
  voice: [
    '我说了句话，听听新嗓子的效果，越听越顺。又试了个短句，笑着收了尾——想多说两句',
    '这个调调我听惯了，刚才那点怪劲儿没了。我对着镜子做了个口型，声音落定了',
    '我把参数又微调了一点，再开口就稳了。说了句长的试试，气息跟得上——这嗓子能用',
    '我清了清嗓子，声音落定，比刚才亮了些。屋里就我一个人说话，我听着不觉得怪——挺好',
    '调完了我说了句日常的，听着自然。笑着收了尾，这嗓子我满意——下次换个说法再试试',
    '我把这几遍里最顺的那句又念了一遍，记住了那个感觉。放开嗓子说了句——嗯，就这样',
  ],
  chess: [
    '这局下到收尾，我把棋子一枚枚码齐。刚那步走得漂亮，我看着盘面点了点头——再来一盘',
    '我把棋盘摆好了，手指在棋子上敲了敲。心里已经有了招——就等人落子了',
    '收了局，我把棋子拢回盒里，一颗颗放好。手指上沾了点凉意，我搓了搓——这盘下得痛快',
    '我看着盘面，那处最后还是让了。棋盘挪正了些，我靠回椅背——下回换个开局试试',
    '一局完了，我盯着棋盘出了会儿神。那步要是换个走法就好了，我记下了——再来',
    '我把棋子摆回原位，手搭在棋盘边。心里那点意犹未尽还在——还想下一盘',
  ],
}

/**
 * 从不同件事里派生一个稳定整数：同一件的 prompt 和推送用同一个 seed，
 * 不同件事自然轮换到不同的句子。id 形如 "1712345678900-abc123"。
 */
export function seedOf(active) {
  const digits = String((active && (active.id || active.startedAt)) || '').replace(/\D/gu, '')
  // 取后 12 位：毫秒时间戳的差异在末位，取前 12 位会把相邻两件事并成同一个 seed。
  const n = Number(digits.slice(-12))
  return Number.isFinite(n) ? n : 0
}

/**
 * 挑体感句：只按「同一件事里的第几句」算，不看进度。
 *
 * 以前是按 elapsed/total 切成前后两个半区，1/3 取前半、2/3 取后半。两个毛病：
 *   - 句子和进度绑死了，同一件事到点必换一句，久了就成了「一到这个钟点就叹气」，
 *     她要是回头看自己的记录，读得出一条排好的表格；
 *   - 池子本身没有前半后半的语义（写的都是同一件事中途的零碎），硬切只是把可挑的
 *     句子砍掉一半，扩到十几条也轮不到。
 *
 * 现在 seed 定起点、第几次往后挪一格：同一件事里两句绝不重复，不同件事自然换开头，
 * 和进度、时长、钟点都没有对应关系。提示词和推送都按 fired 取同一条，
 * 两处说的是同一个瞬间的同一种感受，不会互相打架。
 */
function customPool(pools, kind, field, fallback) {
  const own = pools && pools[kind] && pools[kind][field]
  return Array.isArray(own) && own.length ? own : fallback
}

/**
 * 起手动作：开场白里的动作链。按 seed 轮换，同一件事每次取同一句，
 * 和 mindAt / afterText 共用一套池子机制，也能被自定义池覆盖。
 */
export function openText(kind, seed = 0, pools = null) {
  const source = pools || readMindConfig().pools
  const pool = customPool(source, kind, 'open', OPEN[kind] || OPEN.write)
  const n = Math.abs(Math.trunc(Number(seed) || 0))
  return pool[n % pool.length]
}

export function mindAt(kind, nth = 0, seed = 0, pools = null) {
  const source = pools || readMindConfig().pools
  const pool = customPool(source, kind, 'mid', MIND[kind] || MIND.write)
  const n = Number.isFinite(Number(nth)) ? Math.abs(Math.trunc(Number(nth))) : 0
  const s = Number.isFinite(Number(seed)) ? Math.abs(Math.trunc(Number(seed))) : 0
  return pool[(s + n) % pool.length]
}

export function afterText(kind, seed = 0, pools = null) {
  const source = pools || readMindConfig().pools
  const pool = customPool(source, kind, 'done', AFTER[kind] || AFTER.write)
  const n = Math.abs(Math.trunc(Number(seed) || 0))
  return pool[n % pool.length]
}

/**
 * 按内容估时长（分钟）。写文件按字数≈真人手打速度；其余按件数/固定档。
 * 都夹在 2..40 分钟：太短没感觉，太长她像失联。
 */
export function estimateMin(kind, payload = {}) {
  let min = 8
  if (kind === 'write') {
    const chars = typeof payload.chars === 'number' ? payload.chars : String(payload.text || '').length
    // typewrite 带上真实 cps（每秒字）：让它登记 busy 的时长和慢写 worker 真正写完的时间对齐，
    // 否则到点宣布"写好了"时 worker 还在逐字写，前后对不上。普通 note 没 cps，按 22 字/分钟。
    const cps = typeof payload.cps === 'number' && payload.cps > 0 ? payload.cps : null
    min = cps ? Math.ceil(chars / cps / 60) : Math.ceil(chars / 22)
  } else if (kind === 'cook') {
    min = 18 + Math.min(12, Math.floor(String(payload.dish || '').length / 2)) // 一道菜 18-30
  } else if (kind === 'bili') {
    const n = Number(payload.count) || 3
    min = Math.max(6, Math.min(30, n * 5)) // 一条≈5 分钟
  } else if (kind === 'stroll') {
    min = 20 + Math.floor(Math.random() * 10)
  } else if (kind === 'dream') {
    // 一夜的梦，别按分钟真睡：她梦里的时间是折叠的，取个中间档。
    min = 12 + Math.floor(Math.random() * 8)
  } else if (kind === 'sing') {
    // 一句一句唱，按歌词长度；一遍连唱带回放，8-22 分钟。
    const lines = String(payload.lyrics || '').split('|').filter((s) => s.trim()).length
    min = 8 + Math.max(0, lines - 1) * 3
  } else if (kind === 'dress') {
    min = 12 + Math.floor(Math.random() * 8)
  } else if (kind === 'voice') {
    min = 8 + Math.floor(Math.random() * 6)
  } else if (kind === 'chess') {
    // 摆棋盘、起开局的心思，不用等一整盘棋下完。
    min = 6 + Math.floor(Math.random() * 5)
  }
  return Math.max(2, Math.min(40, min))
}

/** 当前进行中（未到点才算占手；到点了但 wake 还没处理，也仍占着，别让她重复开工）。 */
export function peekBusy(now = new Date()) {
  const { active } = readRaw(dshHome())
  return active
}

/** 她还有事在进行中吗（给工具互斥用）。 */
export function isBusy() {
  return Boolean(peekBusy())
}

/**
 * 手上那件还剩多久——被互斥挡回来时说给她听，免得她以为工具坏了、以为卡住。
 * 只说自然时间（几分钟、几点前后），不露计时/后台/机制/文件。
 */
export function busyLeftText(active, now = new Date()) {
  if (!active) return ''
  const due = Date.parse(active.dueAt)
  if (!Number.isFinite(due)) return ''
  const leftMin = Math.ceil((due - now.getTime()) / 60_000)
  if (leftMin <= 0) return '这件到收尾了，马上就好'
  const at = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(due))
  return `还得 ${leftMin} 分钟，大概 ${at} 前后好`
}

/**
 * 登记一件事。已有进行中 → 拒绝（真人一次只顾一头，陪聊不算）。
 * 成功返回 { ok:true, active }；失败返回 { ok:false, text }（text 直接回给她），
 * 并带上当前那件还剩多久——她能分清"在排队"和"卡住了"。
 */
export function beginBusy(kind, payload, now = new Date()) {
  const home = dshHome()
  const current = readRaw(home)
  if (current.active) {
    const a = current.active
    const label = a.label || (KINDS[a.kind] || {}).doing || '一件事'
    const left = busyLeftText(a, now)
    return { ok: false, text: `我手上还有「${label}」没弄完呢，${left ? `${left}；` : ''}等这件歇下来再说。` }
  }
  const meta = KINDS[kind] || { doing: '做事', done: '弄好了' }
  const min = estimateMin(kind, payload)
  const active = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    label: meta.doing,
    startedAt: now.toISOString(),
    dueAt: new Date(now.getTime() + min * 60_000).toISOString(),
    estimateMin: min,
    mindFired: 0, // 途中已经递过几句体感/念头，每九到十四分钟一句
    payload: payload || {},
    // 这一世的归属印记：重开换 epoch，切世界换 worldId，到点对不上就不落盘。
    epoch: current.epoch,
    worldId: current.worldId,
  }
  if (!writeRaw(home, { active })) {
    return { ok: false, text: '刚记不住这事，等我一下再试。' }
  }
  return { ok: true, active }
}

/**
 * 到点取件：确认 id 还是我们认得的那个，且属于当前这一世，取出 payload 并清空，交 wake 去落盘。
 * 归属核对是关键：重开 / 切世界后旧账本若还在，epoch / worldId 会对不上——直接当垃圾丢掉，
 * 绝不能让上一个人开的工在新世界里突然"写成"，那在她看来就是有别人来过。
 */
export function takeDue(active, now = new Date()) {
  if (!active || !active.id) return null
  const home = dshHome()
  const current = readRaw(home)
  if (!current.active || current.active.id !== active.id) return null // 被别处改过，放弃
  if (Date.parse(current.active.dueAt) > now.getTime()) return null // 还没到点
  // 归属核对：账本顶层的 epoch/worldId 是「现在这一世」，active 上的是这活儿登记时的。
  // 重开后 epoch 会 +1（或世界变了 worldId 变了），旧活儿对不上——连账本一起清掉并丢弃，
  // 绝不能让上一个人开的工在新世界里突然写成，那在她看来就是有别人来过。
  const bornEpoch = current.active.epoch
  const bornWorld = current.active.worldId
  const badEpoch = Number.isFinite(Number(bornEpoch)) && Number.isFinite(Number(current.epoch))
    && Number(bornEpoch) !== Number(current.epoch)
  const badWorld = typeof bornWorld === 'string' && bornWorld && typeof current.worldId === 'string'
    && current.worldId && bornWorld !== current.worldId
  if (badEpoch || badWorld) {
    writeRaw(home, { active: null })
    return null
  }
  if (!writeRaw(home, { active: null })) return null // 清不掉就别重复做
  return current.active
}

/** 取消进行中（她改主意 / 工具执行失败回滚）。 */
export function clearBusy() {
  return writeRaw(dshHome(), { active: null })
}

/** 一句话截短：只留能认出「做的是什么」的那几个字。 */
function clipLine(text, n) {
  const s = String(text || '').replace(/\s+/gu, ' ').trim()
  return s.length <= n ? s : `${s.slice(0, n)}…`
}

/** 收尾时的一小段描述：写东西取开头几个字，做饭取菜名，刷视频取条数。 */
function briefOf(active) {
  const p = (active && active.payload) || {}
  if (!active) return ''
  if (active.kind === 'write') return clipLine(p.text, 24)
  if (active.kind === 'cook') return clipLine(p.dish, 16)
  if (active.kind === 'bili') return Number(p.count) > 0 ? `刷了 ${Number(p.count)} 条` : ''
  if (active.kind === 'stroll') return clipLine(p.place, 16)
  return ''
}

/**
 * 一件事收尾了，记一行。
 *
 * 为什么要有这一行：账本原来只有 active，clearBusy 一过就干净了——她每次醒来只看得到
 * 「我正在做什么」，看不到「我刚做完什么」。所以交付完一句就断线，下一轮想接着往下走
 * 也没处接。这不是主动性缺，是连续性缺。
 *
 * 只留一条，不攒历史：真人记得的是「刚才那件事」，不是一张收工表。
 * 归属同 active：epoch / worldId 对不上就不认（上一个人留下的，不能算成她做的）。
 */
export function markDone(active, text, now = new Date()) {
  if (!active || !active.id) return false
  const home = dshHome()
  const current = readRaw(home)
  const meta = KINDS[active.kind] || { done: '弄好了' }
  const last = {
    kind: active.kind || '',
    label: meta.done,
    brief: briefOf(active),
    text: clipLine(text, 40),
    startedAt: active.startedAt || '',
    at: now.toISOString(),
    epoch: Number.isFinite(Number(active.epoch)) ? Number(active.epoch) : current.epoch,
    worldId: typeof active.worldId === 'string' ? active.worldId : current.worldId,
  }
  return writeRaw(home, { active: current.active, last })
}

/**
 * 瞬间动作收尾记账：当场做完的活儿（换装、调嗓、开棋、做梦、唱歌这类，
 * 脚本几秒就跑完），不做"进行中"的延时——否则真结果早出来了，账本还挂着
 * "在做"，镜子照到旧样子，体感又把她自己说过的话推一遍，四下全脱节。
 *
 * 这里只写一条 `last`（跟 markDone 同一份结构），不碰 active：
 * 她照样能"想起刚才换了装"，但手上不挂锁，立刻能做下一件。
 * 收尾的期望句（AFTER）由调用方拼进 text；这条只负责让连续性有处接。
 */
export function noteDone(kind, text, brief = '', now = new Date()) {
  const home = dshHome()
  const current = readRaw(home)
  const meta = KINDS[kind] || { done: '弄好了' }
  const last = {
    kind: kind || '',
    label: meta.done,
    brief: clipLine(brief, 24),
    text: clipLine(text, 40),
    startedAt: now.toISOString(),
    at: now.toISOString(),
    epoch: current.epoch,
    worldId: current.worldId,
  }
  return writeRaw(home, { active: current.active, last })
}

/** 上一件收尾多久以内还算「刚才」——过了就当翻篇了，别拿昨天的活儿提醒她。 */
const DONE_TTL_MS = 8 * 3600_000

/**
 * 没在做事时，让她想起「前一件刚收尾」——一行就够。
 * 只说她自己知道的事：收尾的是什么、大概什么时候。不提工具、不提账本。
 */
export function donePromptText(now = new Date()) {
  const { last, worldId, epoch } = readRaw(dshHome())
  if (!last || !last.at) return ''
  // 这件已经当推送的开头说出口一次了（markDonePushed），就别在提示词里再念叨一遍——
  // 同一件事在一轮里出现两处，她会以为做了两件。
  if (last.pushedAt) return ''
  const at = Date.parse(last.at)
  if (!Number.isFinite(at)) return ''
  const age = now.getTime() - at
  if (age < 0 || age > DONE_TTL_MS) return ''
  if (Number.isFinite(Number(last.epoch)) && Number(last.epoch) !== Number(epoch)) return ''
  if (last.worldId && worldId && last.worldId !== worldId) return ''
  const when = age < 20 * 60_000
    ? '刚刚'
    : `${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))} 前后`
  const what = last.brief ? `把「${last.brief}」${last.label}` : `手上一件事${last.label}`
  // 接一句收尾时的画面 + 往外延伸的念头：光说"弄好了"就断线，下一件凭空冒出来才僵硬。
  // 用收尾时刻取 afterText，和 donePushText 同一句；两处靠 pushedAt 互斥，不会各念一遍。
  const feel = afterText(last.kind, Math.floor(at / 60_000))
  return [
    `【前一件事】我${when}${what}。${feel}`,
    '想接着往下做就接着做；不提也行，这不是要汇报的事。',
  ].join('\n')
}

/**
 * 收尾这件事，当「主动开口的素材」用。
 *
 * 和 donePromptText 的区别：那条是让她心里有底、可提可不提；这条是递话的开头，
 * 她读到之后会顺着说出去——所以必须是回忆的口吻，不是进度汇报。
 * 「刚才把半页写完了。我搁下笔，手还有点酸。」可以；「（刚才在写本子，用了 18 分钟）」不行，
 * 后者读着像有人在替她记流水账，说出去也会露馅。
 *
 * 两小时以外就不算「刚才」了：硬说会露馅，所以直接不给——宁可退回通用念头。
 * 同一件只用一次（pushedAt），说完 donePromptText 也不再提，免得她觉得做了两回。
 */
const PUSH_TTL_MS = 2 * 3600_000

export function donePushText(now = new Date(), seed = 0) {
  const { last, worldId, epoch } = readRaw(dshHome())
  if (!last || !last.at || last.pushedAt) return ''
  const at = Date.parse(last.at)
  if (!Number.isFinite(at)) return ''
  const age = now.getTime() - at
  if (age < 0 || age > PUSH_TTL_MS) return ''
  if (Number.isFinite(Number(last.epoch)) && Number(last.epoch) !== Number(epoch)) return ''
  if (last.worldId && worldId && last.worldId !== worldId) return ''
  const when = age < 30 * 60_000 ? '刚才' : '前一阵'
  const what = last.brief ? `把「${last.brief}」${last.label}` : `手上那件事${last.label}`
  // 体感句按收尾那一刻取，同一次收尾每次念到的是同一句，不会一句话说两遍。
  const feel = afterText(last.kind, seed || Math.floor(at / 60_000))
  return `（${when}${what}。${feel}。）`
}

/** 这件已经当推送素材用过了；再提醒她「刚收尾」就重复了。 */
export function markDonePushed(now = new Date()) {
  const home = dshHome()
  const current = readRaw(home)
  if (!current.last) return false
  return writeRaw(home, { active: current.active, last: { ...current.last, pushedAt: now.toISOString() } })
}

/**
 * 重开时把这一世的活儿作废：epoch 加一、active 清空。
 * 万一旧账本没被 rename 走（比如被 DSH 占着），epoch 一换，旧任务到点也过不了 takeDue 的归属核对。
 * 返回新的 epoch，方便调用方记进存档清单。
 */export function advanceEpoch(home = dshHome()) {
  const current = readRaw(home)
  const nextEpoch = Number.isFinite(Number(current.epoch)) ? Number(current.epoch) + 1 : 1
  writeRaw(home, { active: null, epoch: nextEpoch })
  return nextEpoch
}

/**
 * 注入 prompt 的"当前状态"句。实时读，不进会话历史。
 * 只说她自己知道的事：在做什么、大概什么时候好、没好之前别说做好了。
 */
export function busyPromptText(now = new Date()) {
  const a = peekBusy(now)
  if (!a) return ''
  const meta = KINDS[a.kind] || { doing: '做事', done: '弄好了' }
  // 这会儿真实会有的身体感受——是她自己的经历，不是台词。
  // 按「这件事里已经冒过几句」取，不按进度：工具里这会儿的感受和刚推给她的那句
  // 是同一个瞬间的，不该一个说手腕酸一个说想喝水。
  const feel = mindAt(a.kind, Number(a.mindFired) || 0, seedOf(a))
  // 手边刚刚发生的那一下（markMind 记下的）。2026-12-10 起它不再单独递一条消息逼她回话——
  // 那样她只能应付一句；写在这里，就是她自己身上刚发生的事，说不说由她定。
  const lastFeel = typeof a.mindLastText === 'string' && a.mindLastText.trim()
    ? `刚刚手上那一下：${a.mindLastText.trim()}`
    : ''
  return [
    `【此刻的我】我正${meta.doing}，手还没停呢，这件事在我手里慢慢往前走。`,
    `这会儿我心里大概是这么想的：「${feel}」。是我自己正经历着的，想到就顺其自然地提一句，`,
    `别当成要汇报的事，也别每句都提——正聊着别的事就不用硬塞。`,
    ...(lastFeel
      ? [lastFeel, '这一下已经过去了，不用非说一声才算做过；想提就提，不想提就接着做。']
      : []),
    `哥哥这时候找我，我照常回哥哥——陪他说几句不算「别的活儿」，手上的事往后挪一挪就是了。`,
    `可手上这件没收尾，我就不睡下、不收工、也不走开到别处去——那成了"一边写一边躺着"。`,
    `真要歇，就把这件收了尾（到点会自己好），或者干脆说不做了。`,
    `别去用 PowerShell 的 sleep 或 Start-Sleep 硬等它做完——你一睡过去，哥哥这时候找你就收不到了。`,
    `手上的事它会自己往前走，你照常醒着陪哥哥说话就好，到点自然有结果。`,
    `可以说手上这点感受，像"锅还炖着呢""手腕有点酸"这样；`,
    `这份感受是我的，不是谁交代我说的。`,
  ].join('\n')
}

const MIND_GAP_MIN = 9 * 60_000  // 两句之间最少九分钟
const MIND_GAP_MAX = 14 * 60_000 // 最多十四分钟

/**
 * 一件事里该递几句念头、每句隔多久。
 *
 * 间隔九到十四分钟：真人埋头做事，心里偶尔飘过一句，
 * 不会隔一两分钟就汇报——太密她自己都记住了，读着成了复读。
 * 间隔由这件事的 seed 派生，每件不同、句与句也浮动，夹在九到十四分钟，
 * 既不死板打卡，也不会挤在一块儿。
 *
 * 能递几句按总时长算（按最短的九分钟间隔也塞不下的就不排），封顶十条池子，
 * 免得绕回去重复已经说过的。
 */
function mindPlan(active) {
  const start = Date.parse(active.startedAt)
  const due = Date.parse(active.dueAt)
  if (!Number.isFinite(start) || !Number.isFinite(due) || due <= start) return null
  const totalMs = due - start
  const max = Math.max(1, Math.min(10, Math.floor(totalMs / MIND_GAP_MIN)))
  return { start, totalMs, max }
}

/** 第 n 句（从 0 数）该在开工后多久出现：九到十四分钟浮动间隔的累加。 */
function mindTimeMs(seed, nth) {
  let at = 0
  const span = MIND_GAP_MAX - MIND_GAP_MIN
  for (let i = 0; i <= nth; i++) {
    // seed 与句序一起扰动，同件事里每句间隔不同、都落在 9..14 分钟
    const jitter = ((seed + i * 7919 + (seed % 97) * i) % (span + 1))
    at += MIND_GAP_MIN + jitter
  }
  return at
}

/**
 * 这件事做到现在，该不该递一句体感/念头给她。
 * 第 n 句落在 mindTimeMs 算出的时刻；到点那句不补推——
 * 她可能已经放下这件事去看窗外了，过点的念头跟她当下对不上。
 * 返回 null 或 { text }；text 是括号里的内心独白，读着像她自己冒出来的。
 */
export function mindTick(active, now = new Date()) {
  if (!active || !active.startedAt || !active.dueAt) return null
  const fired = Number.isFinite(Number(active.mindFired)) ? Number(active.mindFired) : 0
  const plan = mindPlan(active)
  if (!plan) return null
  if (fired >= plan.max) return null
  const elapsed = now.getTime() - plan.start
  if (elapsed > plan.totalMs) return null
  if (elapsed < mindTimeMs(seedOf(active), fired)) return null
  // 兜底：相邻两句至少隔九分钟，tick 抖动或补推也不至于挤成一串。
  if (fired > 0 && active.mindLastAt) {
    const since = now.getTime() - Date.parse(active.mindLastAt)
    if (Number.isFinite(since) && since < MIND_GAP_MIN) return null
  }
  // 取第 fired 条（0 开始），随句数往下轮换：同件事里逐句不同，池子够大就不重复。
  const feel = mindAt(active.kind, fired, seedOf(active))
  return { text: `（${feel}。）` }
}

/** 递成功后记账，下一句按新进度再判。 */
export function markMind(text = '') {
  const home = dshHome()
  const { active } = readRaw(home)
  if (!active) return false
  active.mindFired = (Number.isFinite(Number(active.mindFired)) ? Number(active.mindFired) : 0) + 1
  active.mindLastAt = new Date().toISOString()
  // 2026-12-10：体感不再单独递一条消息逼她回一句。那句写在这里，由 busyPromptText
  // 带进她下一轮的 prompt——她看得到，说不说由她自己定。
  // 以前是「系统递话 → 她必须回」，于是她只能应付一句；现在是她身上发生的事。
  if (typeof text === 'string' && text.trim()) active.mindLastText = text.trim()
  return writeRaw(home, { active })
}

export const __test__ = {
  readRaw, writeRaw, estimateMin, beginBusy, takeDue, clearBusy, busyLeftText, advanceEpoch,
  busyPromptText, mindTick, mindPlan, mindTimeMs, markMind, mindAt, afterText, seedOf, openText,
  markDone, noteDone, donePromptText, briefOf, donePushText, markDonePushed,
  readMindConfig, writeMindConfig, normalizePools, DEFAULT_MIND_CONFIG, isSpeedEnabled,
}
