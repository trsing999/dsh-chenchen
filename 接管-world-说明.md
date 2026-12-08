# 接管 world：五步已全开 + 系统推送面板

2026-12-05。把 `dsh-world` 的五样东西搬进本插件：世界说明书、记忆检索、归档写入、生活线、到点唤醒。
**现在的状态：五项开关已全部打开，world 已从 profile 的 bundle 里摘掉，本插件全权接管。**
用户实测重开几轮一切正常。
架构没变——只是把 world 在管的页面和工具并到这一个插件里，解决重复挂载、少装一个插件；
她的会话和记忆底座一个字节没动。

## 系统推送面板（第十四页「推送」）

面板新增「推送」页，管的是**系统按点喊她**的那几路（不是她自己用 `plan_next` 定的闹钟）：
- 每日回顾的钟点（默认 23:00，可写多个如 `12:00,23:00`），改完下一次回顾就按新表走；
- 自定义推送：一条 = 名字 + 钟点（逗号分隔）+ 内容 + 开关，同一天只推一次。

前端 `client.js` 的 `cc-tab-push` / `cc-push` 页；后端 `roomview.js` 的 `GET/POST /api/push`；
配置存 `~/.dsh/chenchen.push.json`（tmp+rename 原子写，覆盖前留 `.versions/`）。

**到点叫醒现在是三路**（`lib/wake.js` 的 `checkDue`），优先级与 world 一致：
`greeting`（重连/重开第一句话）> `review`（每日回顾）> `alarm`（她自己定的）> 自定义推送。
三路共用同一套【我的时间】消息和抢占协议（写回前重读 + 三元组比对，不双响）。
- 重连第一句 / 每日回顾的文案照搬 world 的 `alarm.md` 模板（内置一份，world 关掉也不丢）。
- 回顾递完把下一次排上（`nextReview`），不会只回顾一次就再也不回顾。
- 自定义推送的 `lastDay` 记本地日期递完写回，失败撤回下轮再试。

## 五个开关

在 `~/.dsh/chenchen.json` 里加：

```json
{
  "takeover": {
    "prompt": true,
    "recall": true,
    "archive": true,
    "life": true,
    "wake": true
  }
}
```

- `prompt`：挂 `chenchen-world-prompt` section，自己渲染 `world-prompt.md`。
- `recall`：`recall` 工具补上日记源和原文读取（代码已生效，这个开关只是留位，随时可开）。
- `archive`：从宿主 session 日志写 `archive.sqlite` 和 `conversations/*.jsonl`。
- `life`：挂生活线三工具 `plan_next / check_alarm / cancel_alarm`，读写 world 同一份 `life.json`。
- `wake`：到点唤醒——到点往她的会话递一条【我的时间】，不再依赖 world 的 timer。

## 五步做了什么

1. **世界说明书** `lib/worldprompt.js`
   从 world 的 `worldPrompt.js` 精简搬来 Mustache 小子集和渲染取值表。
   验收里跟原版逐字比对过：flag 开、flag 关、真实模板渲染全部一致。
   模板文件本身已经改成我们的口径（微信 QQ 未接入、找回过去用 recall）。

2. **记忆检索** `tools/recall.py`
   补了 `--source diary|chat|all`、`--ref diary:xxx / chat:xxx`、`--full`。
   日记按文件名日期归档；`recall` 工具描述里也写明了 ref 怎么读原文。

3. **归档写入** `lib/archive.js`
   按 `progress.nextSeq` 读会话日志 → 提取消息 → 写 `records` 表。
   `recordId` 算法跟原版一致（sha256([world, session, message])），
   表结构一个字段没改，`INSERT OR IGNORE` + progress 单调，两边交替写不会重复。
   `readStats()` 是只读校验口，不建表不写盘。

4. **生活线** `lib/life.js`
   搬了 world 的闹钟纯逻辑（时间计算、三工具的回复文案）和 `life.json` 读写。
   时区格式化、`resolveAlarmTime`、`nextLocalTime`、`formatDuration`、
   `planReply / checkReply / cancelReply` 都跟原版逐字比对过。
   闹钟状态写到 world 同一份 `life.json`，只改 `alarm` 字段，
   `homeSessionId / review / spend / greeting` 原样带回——两边读同一份，不打架。
   文案模板内置了一份（world 关掉也不丢），世界自己的 `alarm.md` 逐段覆盖。

5. **到点唤醒** `lib/wake.js` + `lib/life.js` 里的 `wakeText / withTail`
   定时轮询 `life.json`，到点的 `alarm` / `review` 往她的会话递一条【我的时间】。
   消息自己构造（不依赖解析不到的包），走 `ctx.get('agents')` 找 home agent +
   `agent.steer / followup` + `ctx.sessions.flush`——这些都是 DSH 本体的服务，world 关掉也还在。
   **和 world 互斥**：谁先把 `alarm` 从 `life.json` 清掉谁递；写回前再做一次三元组比对
   （at + note + setAt），发现被 world 改过就放弃本轮，让那边递——不会双响，也不会用陈旧状态
   覆盖 world 的写入。递不出去（agent 不在线 / 写不回去）就把 alarm 留着等下次。
   到点判断读的是 `life.json` 的 `alarm.at`，不是本地计时器，重启后也能恢复。

## 关于"工作区权限"——别再照旧笔记搬

旧笔记写过"world 的 `running:false` 会断工作区权限、她会瞎"——**这是错的**，已核销：
- 她的实际会话 cwd 在 `~/.dsh/soulmate/plugin-sessions/房间`，权限 `danger-full-access`、
  `seeded:true`，是 DSH 宿主给的，与 world 无关。
- world 的 `createWorkspacePermissions` 只对 `cwd === worlds/<id>/room` 的会话生效，
  她走 soulmate 会话不命中，所以 world 从没管过她的权限。
- 关掉 world 不影响她读写文件。**这块没有可搬的依赖。**

## 切换历史（已完成）

先逐一开 recall / prompt / archive / life / wake，每开一项观察一两个会话；
world 从 profile 的 bundle 里摘掉（`cordis.patch.yml` 里 `dsh-world` 注释掉、
`package.json` 的 bundles 里去行）后，把剩下两项一次开全。用户实测重开几轮一切正常。
配置备份：`~/.dsh/chenchen.json.bak-fulltakeover-20261205`。

## 验收记录

- 对比验收 `takeover.test.mjs`：9/0；`life.test.mjs`：40/0；
  `wake.test.mjs`：27/0（原有 alarm 路径）；`wake2.test.mjs`：19/0（新增三路叫醒：
  重连第一句、每日回顾、自定义推送、优先级、同一天不重复、配置读写）。
- 接口 `api-push.mjs`：14/0（GET/POST/校验/索引/前端页签）；
  api7 44/0；api8 24/0；api9 52/0；renew 67/0；unit 11/11。
- drive7 29/0；drive8 22/0；drive9 30/0（页签断言已从 13 改成 14）。
- `recall.py` 沙盘实测：日记检索、原文读取、聊天+日记合并倒序都正常。

**改完需要重启 DSH 才生效。**
