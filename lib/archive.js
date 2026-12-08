/**
 * 会话归档：把她的对话从宿主 session 日志写进 worlds/<id>/archive.sqlite。
 *
 * 这是从 dsh-world 的 archive.js / sourceArchive.js / store.js 精简搬过来的接管版。
 * 只做一件事：按 session 的 progress.nextSeq 往后读，把 user/message 与 assistant/message
 * 提取成 record，写 records 表并更新 progress；顺带把没导出过的 record 追加到
 * conversations/YYYY-MM-DD.jsonl。
 *
 * 规矩：
 *   1. 表结构、recordId 算法、record 字段都与 world 原版逐字一致 —— 两边可以交替写同一份库；
 *   2. INSERT OR IGNORE + progress 单调递增，重复回放不会写重；
 *   3. 只读校验接口 readStats() 不建表、不写盘，影子期用它比对两边；
 *   4. 任何一步失败都只记日志，绝不把宿主会话拖下水。
 */

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dshHome } from './tools.js'

const PAGE_SIZE = 128

function worldDir(worldId) {
  const id = String(worldId || 'default').replace(/[\\/:*?"<>|]/gu, '') || 'default'
  return join(dshHome(), 'worlds', id)
}

export function archivePath(worldId = 'default') {
  return join(worldDir(worldId), 'archive.sqlite')
}

/** 和 world 原版一样：sha256([worldId, sessionId, messageId])。 */
export function conversationRecordId(worldId, sessionId, messageId) {
  return createHash('sha256').update(JSON.stringify([worldId, sessionId, messageId])).digest('hex')
}

function dayOf(occurredAt) {
  return String(occurredAt || '').slice(0, 10)
}

function visibleText(content) {
  if (!Array.isArray(content)) return ''
  const out = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text') out.push(String(block.text ?? ''))
    else if (block.type === 'image' || block.type === 'file') out.push(JSON.stringify({ type: block.type, attachment: block.attachment }))
  }
  return out.join('\n')
}

function isOrdinary(header) {
  return Boolean(header) && header.origin !== 'subagent' && (header.delegationDepth ?? 0) === 0
}

/**
 * 从一个 session 事件提取一条归档记录。取不到就返回 null。
 * 字段与 world 原版 extractConversationRecords 对齐。
 */
export function recordFromEvent(event, scope) {
  if (!event || !isOrdinary(scope.header)) return null
  if (typeof event.seq === 'number' && typeof scope.inheritedEventCount === 'number' && event.seq < scope.inheritedEventCount) return null
  if (event.type !== 'user/message' && event.type !== 'assistant/message') return null
  const message = event.type === 'user/message' ? event.data : event.data && event.data.message
  if (!message || !message.id) return null
  const source = message.source || {}
  if (event.type === 'user/message' && source.kind !== 'user') return null
  const content = visibleText(message.content)
  if (!content.trim()) return null
  const turn = event.type === 'assistant/message' ? event.data.turn : scope.turn
  if (!Number.isSafeInteger(turn) || turn < 1) return null
  const role = event.type === 'user/message' ? 'user' : 'assistant'
  return {
    schemaVersion: 1,
    worldId: scope.worldId,
    recordId: conversationRecordId(scope.worldId, scope.header.id, message.id),
    sourceSessionId: scope.header.id,
    sourceMessageId: message.id,
    sourceSeq: event.seq,
    turnId: `${scope.header.id}:${turn}`,
    role,
    occurredAt: new Date(event.time).toISOString(),
    content,
    status: 'complete',
  }
}

/** 只读统计：影子期用它比对。连接打不开就返回 ok:false，不抛。 */
export function readStats(worldId = 'default') {
  const file = archivePath(worldId)
  if (!existsSync(file)) return { ok: false, error: '归档库不存在', path: file }
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const records = Number(db.prepare('SELECT count(*) AS n FROM records').get()?.n || 0)
    const sessions = Number(db.prepare("SELECT count(*) AS n FROM (SELECT DISTINCT json_extract(body, '$.sourceSessionId') FROM records)").get()?.n || 0)
    const progress = Number(db.prepare('SELECT count(*) AS n FROM progress').get()?.n || 0)
    return { ok: true, records, sessions, progress, path: file }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), path: file }
  } finally {
    try { db && db.close() } catch { /* 不管 */ }
  }
}

/**
 * 挂到宿主会话事件上写归档。
 * 返回 dispose 函数；出错只 console.log，不影响宿主。
 */
export function installArchive(ctx, config = {}) {
  const worldId = String(config.world || 'default')
  const dir = worldDir(worldId)
  const file = archivePath(worldId)
  const conversations = join(dir, 'conversations')
  if (!existsSync(dir)) {
    console.log(`[dsh-chenchen] 接管归档没启动：世界目录不在 ${dir}`)
    return () => {}
  }
  mkdirSync(conversations, { recursive: true })

  let db
  try {
    db = new DatabaseSync(file)
    db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    // 表只补齐、不改结构：world 已经建好的库原样用。
    db.exec(`CREATE TABLE IF NOT EXISTS records (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, recordId TEXT NOT NULL UNIQUE,
      day TEXT NOT NULL, occurredAt TEXT NOT NULL, turnId TEXT NOT NULL, sourceSeq INTEGER NOT NULL,
      body TEXT NOT NULL, fileOffset INTEGER, fileBytes INTEGER );
      CREATE INDEX IF NOT EXISTS recordOrder ON records(day DESC, occurredAt DESC, recordId DESC);
      CREATE INDEX IF NOT EXISTS turnOrder ON records(turnId, sourceSeq);
      CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, exportedBytes INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS progress (sessionId TEXT PRIMARY KEY, nextSeq INTEGER NOT NULL, turn INTEGER NOT NULL);`)
  } catch (error) {
    console.log(`[dsh-chenchen] 接管归档打不开库：${error instanceof Error ? error.message : String(error)}`)
    return () => {}
  }

  const progressOf = (id) => {
    try {
      const row = db.prepare('SELECT nextSeq, turn FROM progress WHERE sessionId=?').get(String(id))
      return { nextSeq: Number(row?.nextSeq ?? 0), turn: Number(row?.turn ?? 0) }
    } catch {
      return { nextSeq: 0, turn: 0 }
    }
  }

  const appendJsonl = (day, body) => {
    try {
      appendFileSync(join(conversations, `${day}.jsonl`), body + '\n', 'utf8')
    } catch { /* 导出失败不影响 records 表 */ }
  }

  const commit = (sessionId, events, state) => {
    let turn = state.turn
    const pending = []
    for (const event of events) {
      if (event.type === 'turn/start' && Number.isSafeInteger(event.data?.turn)) turn = event.data.turn
      const rec = recordFromEvent(event, { worldId, header: state.header, inheritedEventCount: state.inheritedEventCount, turn })
      if (rec) pending.push(rec)
    }
    const lastSeq = events.length ? Number(events.at(-1).seq) + 1 : state.nextSeq
    try {
      db.exec('BEGIN IMMEDIATE')
      for (const rec of pending) {
        const day = dayOf(rec.occurredAt)
        db.prepare('INSERT OR IGNORE INTO records(recordId, day, occurredAt, turnId, sourceSeq, body) VALUES (?,?,?,?,?,?)')
          .run(rec.recordId, day, rec.occurredAt, rec.turnId, rec.sourceSeq, JSON.stringify(rec))
        db.prepare('INSERT OR IGNORE INTO days(day) VALUES (?)').run(day)
      }
      if (lastSeq > state.nextSeq) {
        db.prepare('INSERT INTO progress VALUES (?,?,?) ON CONFLICT(sessionId) DO UPDATE SET nextSeq=excluded.nextSeq, turn=excluded.turn WHERE excluded.nextSeq>=progress.nextSeq')
          .run(String(sessionId), lastSeq, turn)
      }
      db.exec('COMMIT')
      for (const rec of pending) appendJsonl(dayOf(rec.occurredAt), JSON.stringify(rec))
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* 不管 */ }
      console.log(`[dsh-chenchen] 归档写入失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  let queue = Promise.resolve()
  const scheduled = new Set()

  const schedule = (session) => {
    if (!session || !session.id) return
    const id = String(session.id)
    if (scheduled.has(id)) return
    scheduled.add(id)
    queue = queue.then(async () => {
      try {
        if (typeof ctx.sessions?.flush === 'function') await ctx.sessions.flush(session)
        const header = session.header || {}
        const state = progressOf(id)
        state.header = header
        state.inheritedEventCount = Number(header.inheritedEventCount ?? session.inheritedEventCount ?? 0)
        if (!isOrdinary(header)) return
        const handle = typeof ctx.sessionPersistence?.open === 'function'
          ? await ctx.sessionPersistence.open(id, 'read') : null
        try {
          if (!handle || typeof handle.read !== 'function') return
          while (true) {
            const { events } = await handle.read(state.nextSeq, PAGE_SIZE)
            if (!events || !events.length) break
            commit(id, events, state)
            state.nextSeq = Number(events.at(-1).seq) + 1
          }
        } finally {
          try { await handle.close() } catch { /* 不管 */ }
        }
      } catch (error) {
        console.log(`[dsh-chenchen] 归档回放失败 ${id}：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        scheduled.delete(id)
      }
    }).catch((error) => {
      scheduled.delete(id)
      console.log(`[dsh-chenchen] 归档队列出错：${error instanceof Error ? error.message : String(error)}`)
    })
    return queue
  }

  const offs = []
  try {
    offs.push(ctx.on('session/event', (session, event) => {
      const type = event && event.type
      if (type === 'assistant/message' || type === 'turn/end' || type === 'turn/start' || (type === 'user/message' && event?.data?.source?.kind === 'user'))
        schedule(session)
    }))
  } catch (error) {
    console.log(`[dsh-chenchen] 归档事件订阅失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const dispose = () => {
    for (const off of offs.splice(0).reverse()) {
      try { if (typeof off === 'function') off() } catch { /* 已经没了 */ }
    }
    try { db.close() } catch { /* 不管 */ }
  }
  // 给面板/测试用的只读统计口子（不挂到宿主，避免误调用）。
  dispose.readStats = () => readStats(worldId)
  return dispose
}
