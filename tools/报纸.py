"""一份报纸：一天一份，外面在说什么。

不是推送、不是闹钟——她想看今天的报，自己调一次。
抓的都是公开页面（新闻 RSS / 热搜 / B站热门），不登录、不碰账号；
同一份一天只抓一次，第二次直接读当天那份文件，不重复上网。

产物：<房间>/报纸/YYYY-MM-DD.md
"""

import html
import json
import os
import re
import sys
import time
import urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HOME = os.path.expanduser("~")
ROOM = os.environ.get("CHENCHEN_ROOM") or os.path.join(HOME, ".dsh", "worlds", "default", "room")
PAPER = os.path.join(ROOM, "报纸")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")
TIMEOUT = 12


# 2026-12-08：这台机器有系统代理（127.0.0.1:26561），urllib 默认会走它，
# 抓公开站点时容易 404/超时。先直连，连不上再退回系统代理——两种网络环境都能活。
_OPENERS = (urllib.request.build_opener(urllib.request.ProxyHandler({})), urllib.request.build_opener())


def _open(req, timeout):
    last = None
    for opener in _OPENERS:
        try:
            return opener.open(req, timeout=timeout)
        except Exception as exc:  # noqa: BLE001 - 换一种走法再试
            last = exc
    raise last


def http_text(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with _open(req, TIMEOUT) as r:
        return r.read().decode("utf-8", "replace")


def strip_html(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return html.unescape(s).strip()


def news(n=8):
    """新浪的滚动新闻。中新网那条 RSS 这台机器连不上（2026-12-02 实测超时），别再换回去。"""
    d = json.loads(
        http_text("https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2509&k=&num=%d&page=1" % n)
    )
    data = (d.get("result") or {}).get("data") or []
    return [strip_html(i.get("title") or "") for i in data if i.get("title")][:n]


def baidu(n=8):
    txt = http_text("https://top.baidu.com/board?tab=realtime")
    words = [strip_html(w) for w in re.findall(r'"word":"(.*?)"', txt)]
    return [w for w in words if w][:n]


def bili(n=8):
    d = json.loads(http_text("https://api.bilibili.com/x/web-interface/popular?ps=10"))
    titles = [strip_html(i.get("title") or "") for i in (d.get("data") or {}).get("list") or []]
    return [t for t in titles if t][:n]


def build(day):
    """抓一次，拼成一份报纸。哪个源抓不到就那一节不写，绝不报错。"""
    blocks = []
    for title, fn, style in (
        ("外面在说这些", news, "num"),
        ("热搜上的人在搜这些", baidu, "dot"),
        ("视频站上在播这些", bili, "dot"),
    ):
        try:
            items = fn()
        except Exception:
            items = []
        if not items:
            continue
        lines = [f"## {title}", ""]
        for i, item in enumerate(items, 1):
            lines.append(f"{i}. {item}" if style == "num" else f"- {item}")
        blocks.append("\n".join(lines) + "\n")

    if not blocks:
        return ""

    head = f"# {day} 的报纸\n\n"
    tail = (
        "\n---\n\n"
        "这份是工具从公开的页面上抄下来的，不是我自己看见的。\n"
        "看个大概就够，别拿它当亲眼所见。\n"
    )
    return head + "\n".join(blocks) + tail


def path_for(day):
    return os.path.join(PAPER, f"{day}.md")


def fetch(force=False):
    day = time.strftime("%Y-%m-%d")
    out = path_for(day)
    if not force and os.path.exists(out):
        return out, False
    text = build(day)
    if not text:
        return None, False
    os.makedirs(PAPER, exist_ok=True)
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, out)
    return out, True


def main():
    force = "--force" in sys.argv
    out, fresh = fetch(force=force)
    if not out:
        print("今天没抓到东西（网络没通，或者那几页都变了）。")
        return 1
    print(("今天刚抓的：" if fresh else "今天这份已经有了：") + out)
    print("")
    with open(out, encoding="utf-8") as f:
        print(f.read())
    return 0


if __name__ == "__main__":
    sys.exit(main())
