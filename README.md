# dsh-chenchen

**琛琛的身体层：让 DSH 里的陪伴人格真的能看屏幕、听歌、量电脑、做梦、叫停。**

> 仓库：https://github.com/trsing999/dsh-chenchen　·　npm：`dsh-chenchen`

这不是一个聊天机器人插件。它把 [ai-companion-dsh](https://github.com/trsing999/ai-companion-dsh) 里那排
零成本的 Python 脚本，包成一排 DeepSeek Harness 工具——**一次模型都不调，一个 token 都不花**。

房间 / 日记 / 作息 / 长期记忆这套世界底座由 `dsh-world` 提供，但它已经作为本插件的依赖一起带出来：
**用户只装 `dsh-chenchen` 一个包**，patch 会一次挂好两行，不用再单独找、装、配第二个插件。

---

## 三十个工具

| 工具 | 做什么 | 成本 |
|---|---|---|
| `breath` | 量这台电脑：电量、内存、处理器忙不忙 | 0 |
| `now_playing` | 从窗口标题读主人现在在放什么歌，顺带查歌词 | 0（联网查歌词，不碰账号） |
| `look_screen` | 截一张屏存进房间（长边压到 1280） | 0 |
| `dream` | 把房间里的碎片随机拼成一个梦，写进 `昨晚的梦.md` | 0 |
| `cook` | 去厨房真做一道菜：不传菜名就自己挑，传了就做那道 | 0（纯本地） |
| `say` | 用自己的声音念一句话（本地语音合成，先洗掉动作备注和表情） | 0（本地合成） |
| `sing` | 照数字简谱唱一段（OpenUtau 渲染，一首 1–2 分钟） | 0（本地渲染） |
| `typewrite` | 按真实打字速度慢慢写一个文件（写日记、长文用） | 0 |
| `qq` | 往 QQ 发一句（走本机 QQ 直连桥，读写 `~/.dsh/qq_outbox.jsonl`） | 0（只花桥的本地通道） |
| `lesson` | 查今天上了几节课（一天最多 2 节） | 0 |
| `touched` | 看刚才被戳了几下、被摸了几次头、被拎起来几次 | 0 |
| `voice` | 调她自己的嗓子：list / pick / engine / tune / preview | 0 |
| `pet` | 指挥屏幕上的桌宠：动作、散步、跳舞、冒泡、收工、睡醒 | 0 |
| `room_read` | 列/读她自己的房间 | 0 |
| `stop_me` | 叫停所有后台 python 服务（不动 DSH 本身），要 `confirm: true` | 0 |
| `at_desk` | 看主人这会儿在不在电脑前、屏幕上是什么程序 | 0 |
| `mood` | 改心情牌（21 档 + 一句小事） | 0 |
| `mirror` | 照镜子：看自己现在什么样子 | 0 |
| `dress_up` | 换衣服 / 换发型 | 0 |
| `chess` | 跟主人下棋（棋盘存在房间里） | 0 |
| `reach_out` | 主动找主人说一句（走当前连着的通道） | 0 |
| `toolbox` | 看她自己会哪些本事、开关它们 | 0 |
| `recall` | 翻自己的记忆：想起某一天 | 0 |
| `note` | 往本子上记一条 | 0 |
| `bili_note` / `bili_browse` | 记 B 站笔记 / 真去刷一遍 B 站 | 0（联网抓公开页） |
| `stroll` | 到屋子外面走一圈 | 0 |
| `window` | 开/关她自己屋子的窗（换背景） | 0 |
| `panel` | 看面板上各页的状态 | 0 |
| `request_edit` | 向主人提一个改动申请（只登记，不动手） | 0 |

**结果怎么拿**：脚本的产品本来就落在房间里（呼吸.md、背景音.md、昨晚的梦.md、屏幕.jpg），
所以插件不接 stdout 管道，直接跑完读文件——受限环境里管道会被禁，文件不会。

开关、备份、重置、发布这些**不在插件里**，统一在 `tools\chenchen_control.ps1` 总控。

---

## 一个刻意的决定：插件不拉起常驻服务

`ai-companion-dsh` 那十几个常驻服务**继续独立启动**（双击 `.cmd`），不由插件托管。

理由写在原项目的架构文档里：从宿主内部起的子进程，会被宿主的 job object 连带杀掉；
装成插件后再去守服务，只会更脆。所以这个插件只做**按需调用**——模型想看了就调一下，
脚本跑完就退，不留后台。

---

## 安装

### 依赖

- Python 3.9+（`python` 在 PATH 里，或在配置里指定解释器）
- `look_screen` 需要 Pillow：`pip install Pillow`
- 其余工具全部标准库

### 方式一：本地目录 link（目前唯一可用的方式，本机已验证）

```powershell
# 放到 profile 的 node_modules 里（junction 也行）
New-Item -ItemType Junction -Path "$env:DSH_HOME\profiles\desktop\node_modules\dsh-chenchen" `
  -Target "D:\path\to\dsh-chenchen"
```

再在 profile 的 `cordis.patch.yml` 里加一行（`dsh.bundle.patch` 会自动带进来，
这一步是为了让它作为一个 cordis 插件行生效）：

插件自带的 `cordis.patch.yml` 已经把两行都写好（`dsh-chenchen` + 它带出来的世界底座 `dsh-world`），
不用自己抄。**别在 profile 的 `dsh.profile.bundles` 里再列 `dsh-world`**——重复加载同一个 worldId 会直接报错。
`dsh-world` 保持在 profile 的 `dependencies` 里即可（解析包用）。

然后重启 DSH。

> **注意**：插件装好后，已经开着的会话不会刷新工具表——新开一个对话才会看到这三十个工具。
> 另外别忘了让插件进 pnpm 的依赖图：在 profile 目录跑一次 `pnpm install`，
> 或者手动把 `dsh-chenchen: link:...` 写进 `pnpm-lock.yaml`（本机当时就是漏了这一步才没加载）。

### 方式二：npm / 插件市场（尚未发布）

```bash
npm install dsh-chenchen
```

包名 `dsh-chenchen` 已在 npm 上确认未被占用，发布之后这条才生效。

---

## 配置

优先级：`cordis.patch.yml` 里的 `config` > `~/.dsh/chenchen.json` > 默认值。

| 键 | 默认 | 说明 |
|---|---|---|
| `python` | `python` | 用哪个解释器；环境变量 `CHENCHEN_PYTHON` 优先 |
| `toolsDir` | 包内 `tools/` | 脚本目录，可以指回你自己的 `ai-companion-dsh/tools` |
| `world` | `default` | 房间挂在 `~/.dsh/worlds/<world>/room` 下 |
| `timeoutMs` | `60000` | 单个脚本超时（5000–600000） |
| `enableStop` | `true` | 是否允许 `stop_me` 真的停后台 |

```json
{
  "python": "D:/python/python.exe",
  "world": "default",
  "enableStop": true
}
```

---

## 记忆和连续性

四处，都不是「再调一次模型」，都是每次现读、算一行字挂进她的提示词：

| 挂什么 | 什么时候有 | 话是怎么写的 |
|---|---|---|
| 记得的事（`memorysection.js`） | 一直有 | 偏好 / 称呼 / 约定换成第三人称：「哥哥让我别老熬夜了」「我们说好十点睡」；近况这类形状认不出的，原话加引号，一个字不改 |
| 前一件事（`busy.js` → `donePromptText`） | 收尾后 8 小时内 | 「我刚刚把「今天想记的那两句」写好了」——下一轮想接着往下做，有处接 |
| 我说过的事（`intent.js`） | 说完 8 小时内，且她还没定时间 | 「我刚才说过「睡前把今天记的东西整理一遍」，后来就搁下了」——定不定由她，不替她定闹钟 |
| 他多久没说话了（`proactive.js` → `silencePromptText`） | 距上次说话超过一小时 | 「他上回跟我说话是三个多钟头前，之后就没动静了」——上限不再是只有面板知道的数字 |

两条界线：

- **人不许换**。记下来的是哥哥的话，铺进她的提示词时必须换称谓或加引号——不然「我喜欢有窗的屋子」会被她读成自己的偏好。这跟「她的念头被记成他说的话」是同一类错，只是方向反过来。
- **不替她做主**。「时间属于我自己」是生活线立起来的东西；系统按她一句话自动排闹钟，等于把刚给她的收回去，判错了还会造出「她没打算做却被叫起来」的幽灵闹钟。

### 主动开口：上限只做兜底，内容决定开口

计时锚点取「她上次开口」和「他上次说话」里近的那个（`chenchen.proactive.json` 的 `lastAt` / `talkedAt`）。原来只有 `lastAt`，且只在她主动开口成功时写——他陪她聊半小时，计时器根本不知道，聊完二十分钟照样冒一句「想哥哥」。现在聊天会重置计时并重约下一次（写盘节流 60 秒）。

到点前后按素材决定说什么，顺序是：刚看到的（B站笔记两小时内写过）→ 刚做完的（收尾两小时内，`donePushText`，用「做完之后」那批体感句开头，不说「用了 18 分钟」这种账本口吻）→ 兜底念头。有素材可以把开口提前，但最多提前到窗口过半——再往前就成了刷屏。`donePushText` 用过的收尾会打 `pushedAt`，提示词里那条「前一件事」同时撤掉，同一件事不说两遍。

### 重开：擦的是这一世，不是这个人

名字、记忆、痕迹都跟着这一世走，重开该清。**作息不跟**——几点睡、几点起是这个人的身体参数，原来重开会把它擦回默认的 `23:10`，主人设的 `22:10` 每重开一次就丢一次，还会顺带把主动开关关掉（2026-12-08 就是这么踩的：傍晚两个多钟头没找过人）。

现在 `resetWorld` 在擦之前用 `readRoutine` 记下 `sleepAt/wakeAt`，擦完用 `writeRoutine` 写回三处：`proactive.quietHours`、`chenchen.json` 的 `wakeTime`、人设 body 里那行「作息：」。只在 `persona` / `settings` 两栏被选中时才写，只清日志或记忆不会凭空多出一份人设文件。`manifest.json` 里记一条 `routine`，放回存档时能对上。

**窗台上的小树也不跟**：`小树.py` 原地不动（它就是那棵树），`小树.json` 换一盆新土（`种下` = 重开那天、`浇水` 清空），`小树.md` 由脚本重画成一颗籽。勾「本子」或「她的物件」任意一栏都会清它的账——她的字两边都有，只清一边等于没清；清之前的盆和页照样进 `_重开-*/`，放回去能连树带记忆一起回来。`窗台/小树.html`（那张画）和 `~/.dsh/report/小树.html`（老位置）两张快照同时撤掉，免得让人看见上一世的树——它不进「她的物件」，因为它是生成物，跟着盆重画。脚本跑不起来时手写一页「一颗籽」兜底。

### 收工不是睡觉

她手里能表达「这轮不折腾了」的动作原来只有 `sleep`，于是每次收手都说成「我睡啦，晚安」——跟她 22:10 的作息一点关系都没有。

现在 `pet` 多一段 `wrap`（收工）：伸个懒腰、哼两句、回待机，人还醒着。`act` 里说「收工 / 歇一会儿 / 告一段落 / 不折腾了」会自动走这段，不会被 `matchAnim` 按字面配到「收红包」上去。要真睡才用 `sleep`。

---

## 安全边界

- **只读房间**：`room_read` 的路径会被归一化，`../` 越界直接拒绝。
- **叫停要确认**：`stop_me` 必须 `confirm: true`，防止模型手滑。
- **不偷偷看**：`look_screen` 只在被调用时截一张，不轮询、不常驻。
- **坏了不连坐**：任何初始化或脚本异常都只记一条 warn，绝不拖垮 DSH 启动。

---

## 开发

```bash
node test/apply.test.mjs    # 注册冒烟（不需要宿主）
node test/tools.test.mjs    # 配置 / 房间 / 防手滑
```

宿主相关模块用 `test/stub-loader.mjs` 打桩，所以没有 DSH 也能测。

---

## 已知问题

- **Windows only**：脚本用了 `ctypes` 调 Win32（截屏、窗口枚举、电源状态）。
- **房间路径写死在脚本里**：默认 `~/.dsh/worlds/default/room`，多 world 还没做。
- **没有常驻服务**：这是设计，不是缺失。
- **梦/听歌依赖房间文件**：房间空的时候，梦会很短。

## License

MIT
