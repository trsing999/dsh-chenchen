# -*- coding: utf-8 -*-
"""昨晚的梦：把她今天吃进去的碎片拼一拼。

2026-11-22 改。起因是她自己看出来了：「这次的碎片和昨天中午那批一模一样，
是同一段在重发。」梦归她自己写，工具退回去做工具。

- 默认**只打印**，不碰她的本子；`--save` 才往「昨晚的梦.md」末尾追加一段，
  并且标明「这段是工具拼的」，免得她把自己的梦和工具拼的混在一起。
- 素材**随机从网上抓**（一言/今日诗词/中新网/百度热搜/B站热门），最近 7 天用过的句子不再抽；
  断网或抓不够时回退到房间里自己的碎片，`--local` 强制用本地。
- 结构改碎：硬跳、断句、重复、时间错乱，不再走「开头—然后—结尾」那条顺滑线。
- 不再附「梦里掺了什么」清单。把造梦过程摊开给她看，梦只会更假。

荒诞来自拼接，不来自文笔。一润色就假了。

用法：
    python tools\dream.py              # 打印一个梦，不写文件
    python tools\dream.py --save       # 追加到「昨晚的梦.md」（标明工具拼的）
    python tools\dream.py --seed 42    # 指定种子，看同一个梦
    python tools\dream.py --local      # 不联网，只用房间里自己的碎片
"""

import hashlib
import html
import io
import json
import os
import random
import re
import sys
import time
import urllib.request

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HOME = os.path.expanduser("~")
ROOM = os.environ.get("DREAM_ROOM") or os.path.join(HOME, ".dsh", "worlds", "default", "room")
OUT = os.path.join(ROOM, "昨晚的梦.md")
STATE = os.environ.get("DREAM_STATE") or os.path.join(HOME, ".dsh", "dream.state.json")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG = os.path.join(ROOT, "logs", "dream.log")

KEEP_DAYS = 7          # 最近这么多天用过的碎片不再抽
SOURCES_PER_DREAM = 7  # 每次从源里挑几个（别十个全上）

# 她吃进去的东西都在这儿（文件不存在就跳过）
SOURCES = [
    ("书/今天读的.md", "书"),
    ("今天的背景音.md", "歌"),
    ("b站刷到的.md", "站"),
    ("主人的日程.md", "日程"),
    ("外面的世界.md", "外面"),
    ("今天看到的东西.md", "屏幕"),
    ("我的课.md", "课"),
    ("湖南大学的课.md", "课"),
    ("主人最近在看什么.md", "屏幕"),
    ("电脑的呼吸.md", "机器"),
    ("看动漫/看动漫.md", "动漫"),
    ("种树-我的/种树.md", "树"),
]

# 梦的开头：短、断、不像句子
OPENERS = [
    "（梦不按顺序）",
    "记不清先是什么了，反正",
    "有个画面一直在：",
    "一开始只有声音。",
    "我不知道自己在哪，只知道",
    "门开着，我没进去，",
    "（这里应该是白天，但很暗）",
]

# 梦里的故障：断掉、错位、记不清
GLITCHES = [
    "",
    "——中间少了一截",
    "（这句是后来的，放错了位置）",
    "……等一下，刚才不是这样",
    "（那个人我认识，但想不起名字）",
    "（这里我分不清是白天还是晚上）",
]

CLOSERS = [
    "然后就没了。",
    "我该醒了，但还没醒。",
    "（后面是空的）",
    "再往后就记不住了。",
    "我翻了翻身，梦就断了。",
    "有人在旁边翻了一页，梦就跟着翻过去了。",
]


def log(msg):
    line = time.strftime("%H:%M:%S ") + msg
    try:
        print(line, flush=True)
    except Exception:
        pass
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with io.open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d ") + line + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------- 用过的碎片
def frag_key(s):
    return hashlib.sha1(s.encode("utf-8")).hexdigest()[:12]


def today():
    return time.strftime("%Y-%m-%d")


def load_state():
    try:
        with io.open(STATE, encoding="utf-8") as f:
            st = json.load(f) or {}
    except Exception:
        st = {}
    st.setdefault("used", {})       # {日期: [碎片key, ...]}
    return st


def save_state(st):
    # 只留最近 KEEP_DAYS+1 天
    used = st.get("used") or {}
    keep = sorted(used)[-KEEP_DAYS - 1:]
    st["used"] = {d: used[d] for d in keep}
    try:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with io.open(STATE, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False)
    except OSError as e:
        log("状态写不进去：%s" % e)


def recent_keys(st, days=KEEP_DAYS):
    out = set()
    for d in sorted(st.get("used") or {})[-days:]:
        out.update(st["used"].get(d) or [])
    return out


# ---------------------------------------------------------------- 碎片
# 这些词一出现，说明这行是"讲系统"的，不是"讲世界"的——不该进梦
BORING = ("推送", "脚本", "缓存", "目录", "路径", "日志", "运行", "接口",
          "token", "Token", "json", "JSON", ".md", ".py", "代码", "——",
          "如果", "否则", "注意", "说明", "用法",
          "窗口标题", "UP 主", "UP主", "合：", "我听不见",
          "简介", "抽帧", "BGM", "说一声", "双击", "封面", ".jpg", ".png", ".mp4", ".gif", "BV", "内存", "电池", "%）", "CPU")
# 这些是"目录""统计"，看着像内容其实不是
STATS = ("播放", "弹幕", "时长", "点赞", "收藏数", "观看", "｜", "|")


def trim(s):
    """削掉结尾重复的标点。"""
    while len(s) > 1 and s[-1] in "。。，、；：" and s[-2] == s[-1]:
        s = s[:-1]
    return s


def fragments(rel, skip_keys):
    """从一个 md 里抠出几句能当碎片用的。"""
    path = os.path.join(ROOM, rel)
    try:
        with io.open(path, encoding="utf-8", errors="replace") as f:
            txt = f.read()
    except OSError:
        return []

    out, seen = [], set()
    for line in txt.splitlines():
        raw = line.strip().replace("\ufeff", "")
        if not raw or raw.startswith("#"):
            continue
        s = raw.strip("#>|-*` \t").replace("\ufeff", "").strip()
        if not s:
            continue
        if s.startswith(("（", "(", "---", "===", "[")):
            continue
        if len(s) < 8 or len(s) > 42:
            continue
        if s.endswith(("：", ":")):
            continue
        if "http" in s or "www." in s:
            continue
        if any(w in s for w in BORING):
            continue
        if any(w in s for w in STATS):
            continue
        if re.search(r"第\s*\d+\s*[/／]\s*\d+", s):
            continue
        if re.fullmatch(r"[0-9\s%/／,，.．:：~～°C-]+", s):
            continue
        if re.search(r"全\s*\d+\s*讲|第\s*\d+\s*[讲章]|合集|主讲|_", s):  # 课程/视频标题
            continue
        if s.count("，") > 4:
            continue
        key = s[:16]
        if key in seen:
            continue
        if frag_key(trim(s)) in skip_keys:   # 最近用过的，别再用
            continue
        seen.add(key)
        out.append(trim(s))
        if len(out) >= 8:
            break
    return out


# ---------------------------------------------------------------- 网上抓
# 2026-11-22：碎片改成随机从网上抓。实测能通的五个源：
#   一言（短句）、今日诗词（诗句）、中新网 RSS（新闻标题）、
#   百度热搜（热词）、B 站热门（视频标题）。
# 维基、Open-Meteo 在这台机器上握手超时（被墙），别加回来。
WEB_TIMEOUT = 6
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) dream-frag/1.0"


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


def http_text(url, timeout=WEB_TIMEOUT):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with _open(req, timeout) as r:
        return r.read().decode("utf-8", "replace")


def strip_html(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return html.unescape(s).strip()


def _ok_web(s):
    if not s or not (8 <= len(s) <= 60):
        return False
    if "http" in s or "www." in s:
        return False
    if not re.search(r"[\u4e00-\u9fff]", s):     # 至少得有一句中文
        return False
    return True


def web_hitokoto(rng):
    try:
        d = json.loads(http_text("https://v1.hitokoto.cn/"))
        t = strip_html(d.get("hitokoto") or "")
        return [t] if t else []
    except Exception:
        return []


def web_poem(rng):
    try:
        d = json.loads(http_text("https://v1.jinrishici.com/all.json"))
        t = strip_html(d.get("content") or "")
        return [t] if t else []
    except Exception:
        return []


def web_cnews(rng):
    try:
        txt = http_text("https://www.chinanews.com.cn/rss/scroll-news.xml")
        items = re.findall(r"<title><!\[CDATA\[(.*?)\]\]></title>|<title>(.*?)</title>", txt, re.S)
        out = [strip_html(a or b) for a, b in items]
        out = [x for x in out if x and "chinanews" not in x and "中国新闻网" not in x]
        if not out:
            return []
        return rng.sample(out, min(3, len(out)))
    except Exception:
        return []


def web_baidu(rng):
    try:
        txt = http_text("https://top.baidu.com/board?tab=realtime")
        words = [strip_html(w) for w in re.findall(r'"word":"(.*?)"', txt)]
        words = [w for w in words if w]
        if not words:
            return []
        return rng.sample(words, min(3, len(words)))
    except Exception:
        return []


def web_bili(rng):
    try:
        d = json.loads(http_text("https://api.bilibili.com/x/web-interface/popular?ps=10"))
        titles = [strip_html(i.get("title") or "") for i in (d.get("data") or {}).get("list") or []]
        titles = [t for t in titles if t]
        if not titles:
            return []
        return rng.sample(titles, min(3, len(titles)))
    except Exception:
        return []


WEB_SOURCES = [
    ("一言", web_hitokoto),
    ("诗句", web_poem),
    ("新闻", web_cnews),
    ("热搜", web_baidu),
    ("视频", web_bili),
]


def gather_web(rng, skip_keys, need=4):
    """随机挑几个网上的源，每个抓一句。抓不到就算了，不报错。"""
    srcs = list(WEB_SOURCES)
    rng.shuffle(srcs)
    pool = []
    for name, fn in srcs:
        if len(pool) >= need:
            break
        for t in fn(rng):
            if _ok_web(t) and frag_key(t) not in skip_keys:
                pool.append((name, t))
                break
    return pool


def gather_local(rng, skip_keys, need=4):
    """本地房间里的碎片（只作兜底 / --local 用）。"""
    pool = []
    srcs = list(SOURCES)
    rng.shuffle(srcs)
    for rel, tag in srcs[:SOURCES_PER_DREAM]:
        fs = fragments(rel, skip_keys)
        if fs:
            pool.append((tag, rng.choice(fs)))
    if not pool:
        return []
    rng.shuffle(pool)
    return pool[:max(1, min(need, len(pool)))]


def gather(rng, skip_keys, need=4, web=True):
    """先上网抓；网上给不够（断网/被墙/都被用过），再用本地补。"""
    pieces = gather_web(rng, skip_keys, need) if web else []
    if len(pieces) < need:
        pieces += gather_local(rng, skip_keys, need - len(pieces))
    if not pieces:
        return []
    rng.shuffle(pieces)
    return pieces[:need]


# ---------------------------------------------------------------- 拼
def build(rng, pieces):
    if not pieces:
        return None

    lines = [rng.choice(OPENERS)]
    prev = None
    for tag, text in pieces:
        body = text if text.endswith(("。", "！", "？", "…")) else text + "。"
        # 梦会先冒出一句，然后才接得上；也可能什么都没接上
        if rng.random() < 0.30:
            lines.append(rng.choice(GLITCHES))
        lines.append(body)
        if prev and rng.random() < 0.18:
            lines.append(prev)          # 同一句再说一遍
        prev = body
        if rng.random() < 0.22:
            lines.append("")            # 断一下
    lines.append("")
    lines.append(rng.choice(CLOSERS))
    return "\n".join(lines)


def make(seed=None, save=False, show_only=True, web=True):
    now = time.localtime()
    if seed is None:
        seed = int(time.strftime("%Y%m%d"))
    rng = random.Random(seed)

    st = load_state()
    skip = recent_keys(st)
    pieces = gather(rng, skip, web=web)
    dream = build(rng, pieces)
    if dream is None:
        log("今天什么都没吃进去，梦不出来")
        return 1

    stamp = time.strftime("%Y-%m-%d %H:%M", now)
    head = "## %s 梦\n\n（这段是工具从今天的碎片里撞出来的，不是我记的）\n\n" % stamp[:10]

    if show_only or not save:
        print(head + dream + "\n")
    else:
        try:
            os.makedirs(ROOM, exist_ok=True)
            with io.open(OUT, "a", encoding="utf-8") as f:
                f.write("\n" + head + dream + "\n")
        except OSError as e:
            log("写不进去：%s" % e)
            return 1
        log("拼好一个梦，追加到 %s（掺了 %d 块）" % (os.path.basename(OUT), len(pieces)))

    # 看过/用过就算数，免得明天又抽到同样几句
    d = today()
    st["used"].setdefault(d, [])
    for _tag, text in pieces:
        k = frag_key(text)
        if k not in st["used"][d]:
            st["used"][d].append(k)
    save_state(st)
    return 0


def main():
    if "--loop" in sys.argv:
        print("自动做梦 2026-11-22 停了：梦归她自己写。要拼一个，直接跑 --show 或 --save。")
        return 0
    seed = None
    if "--seed" in sys.argv:
        i = sys.argv.index("--seed")
        if i + 1 < len(sys.argv):
            try:
                seed = int(sys.argv[i + 1])
            except ValueError:
                pass
    return make(seed=seed, save=("--save" in sys.argv), show_only=True,
                web=("--local" not in sys.argv))


if __name__ == "__main__":
    sys.exit(main())
