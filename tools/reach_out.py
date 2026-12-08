# -*- coding: utf-8 -*-
"""主动发一条 Windows 系统通知给哥哥。

复用 ../tools/win_toast.py（它注册了自己的通知身份 Chenchen.Letters，实测能弹）。
只有当她想喊他一声、又不一定等着回话时用：比如"饭好了""棋摆好了""我睡啦"。
通知标题取她的名字，无名时叫「家里」；正文是她自己写的话——不写系统腔、不带括号旁白。

用法：python reach_out.py "想说的话"
输出一行 JSON：{"ok": true, "title": "家里", "text": "...", "detail": "..."}
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SHARED = os.path.normpath(os.path.join(HERE, "..", "..", "tools"))
if SHARED not in sys.path:
    sys.path.insert(0, SHARED)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main():
    text = " ".join(sys.argv[1:]).strip()
    if not text:
        print(json.dumps({"ok": False, "error": "没给要说的话"}, ensure_ascii=False))
        return 1
    # 去掉动作备注（括号里的），系统通知不是演戏的地方；太长的掐一下
    import re
    text = re.sub(r"[（(][^）)]{0,80}[）)]", "", text).strip()
    text = " ".join(text.split())
    if not text:
        print(json.dumps({"ok": False, "error": "洗干净之后没话了"}, ensure_ascii=False))
        return 1
    if len(text) > 240:
        text = text[:240] + "…"
    # 名字只认主配置一处；无名时用中性称呼，绝不回退到任何旧名字/技术名。
    # 和 lib/name.js 的 noticeTitle 保持一致：有名用名字，无名叫「家里」。
    try:
        with open(os.path.join(os.path.expanduser("~"), ".dsh", "chenchen.json"), encoding="utf-8-sig") as f:
            name = str(json.load(f).get("companionName") or "").strip()
    except Exception:
        name = ""
    name = name or "家里"
    try:
        import win_toast
        ok, detail = win_toast.toast(name, text)
    except Exception as e:
        ok, detail = False, "%s: %s" % (type(e).__name__, str(e)[:160])
    print(json.dumps({"ok": bool(ok), "title": name, "text": text,
                      "detail": str(detail or "")[:200]}, ensure_ascii=False))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
