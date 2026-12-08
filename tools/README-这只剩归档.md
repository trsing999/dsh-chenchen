# 这个目录不再是运行目录

2026-12-08 起，**唯一在跑的脚本目录是工作区的 `tools/`**：

```
D:\HuaweiMoveData\Users\YB198\Documents\deepseek-harness\default-workspace\tools
```

`~/.dsh/chenchen.json` 里的 `toolsDir` 就指向它；插件里所有 `runPy` 都从那里取脚本，
和 `chenchen_control.ps1` / `chenchen_mode.ps1` 用的是同一份。

之前这里是插件自带的第二份脚本，两边各自改过，出现过「改了一份、跑的是另一份」。
现在把这里的 `.py` / `.cjs` 整体挪进 `_归档-已统一到工作区-20261208/`：

- 只当备份，不参与运行；
- 留着的 `.bak` 和 `旧局-微信QQ/` 是没进 git 的历史文件，别删；
- 要改脚本，去工作区 `tools/` 改；改完不想留，git 里能回退。

如果哪天这里又冒出新的 `.py`，那说明有人（或某次打包）又造了第二份 —— 别让它跑起来。
