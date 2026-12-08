/**
 * 认「这个 agent 是哪个世界的」。
 *
 * 2026-12-02 的教训：深深（shenshen）在厨房里做的两锅饭，被 cook 端进了琛琛的厨房。
 * 原因是工具层只有一份 conf，world 写死 default——python 脚本按 CHENCHEN_ROOM 写盘，
 * 写进去的就是琛琛的房间。分开世界只能靠会话本身带的 cwd：
 *
 *   ~/.dsh/worlds/<id>/room      ← 世界家会话的 cwd（dsh-world 建会话时就是这个）
 *   ~/.dsh/worlds/<id>/world.json ← 父目录有它才算一个世界
 *
 * 不是世界家会话（普通聊天、别的地方开的会话）返回空串，调用方退回插件默认的 conf。
 * 这里只做路径判断，不碰 conf、不读 room 里的任何文件。
 */

import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export function worldIdOfAgent(agent) {
  try {
    const header = agent?.session?.header
    const raw = header?.cwd || agent?.session?.cwd || agent?.cwd
    if (typeof raw !== 'string' || !raw) return ''
    const cwd = raw.replace(/[\\/]+$/u, '')
    // 2026-12-02：soulmate 的家会话（cwd 在 ~/.dsh/soulmate 下）也认成 default 世界。
    // dsh-world 已经停了，她的房间还在 worlds/default/room，工具照旧按那间屋子干活。
    if (/[\\/]\.dsh[\\/]soulmate(?:[\\/]|$)/iu.test(cwd)) return 'default'
    if (basename(cwd) !== 'room') return ''
    const worldDir = dirname(cwd)
    if (!existsSync(join(worldDir, 'world.json'))) return ''
    return basename(worldDir)
  } catch {
    return ''
  }
}
