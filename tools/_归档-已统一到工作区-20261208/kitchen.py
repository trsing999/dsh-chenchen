# -*- coding: utf-8 -*-
"""厨房：她想学做菜，每天试一道。

全部本地跑，不联网、不调模型。到了饭点挑一道菜，做，判成败，
写进 room/厨房.md，顺便画一张当天的菜。

不是每次都成功——第一次做菜本来就会糊、会咸、会切得粗细不一。
翻车也记，那才是真的。

用法：
    python tools/kitchen.py            # 今天该做没做，就做一次
    python tools/kitchen.py --force    # 不管做过没有，现在做
    python tools/kitchen.py --loop     # 常驻，每 30 分钟看一眼到没到点
    python tools/kitchen.py --show     # 只念菜谱，不动手
    python tools/kitchen.py --dish 红烧肉   # 自己点一道，立刻做（不看饭点、不看做过没有）
"""

import json
import math
import os
import random
import re
import sys
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

try:
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

HOME = os.path.expanduser("~")
# 房间在哪由环境变量 CHENCHEN_ROOM 决定（dsh-chenchen 插件会传进来，
# 这样插件设了 DSH_HOME 也不会和她后台服务写的不是一个房间）
ROOM = os.environ.get("CHENCHEN_ROOM") or os.path.join(HOME, ".dsh", "worlds", "default", "room")
# 厨房是房间里的一个独立区域，和「课」「书」「朋友」并列：
# 她平时不必读它，只有想做饭或聊起厨房时才翻，省上下文
KITCHEN = os.path.join(ROOM, "厨房")
STATE = os.path.join(KITCHEN, "state.json")
BOOK = os.path.join(KITCHEN, "厨房.md")
# 谁在做饭（空 = 琛琛自己）。宿舍厨房两人共用，记录和「今天做过了」都要分人算。
SIGNER = os.environ.get("CHENCHEN_COOK", "").strip()
LOG = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "logs", "kitchen.log")

FONT = r"C:\Windows\Fonts\msyh.ttc"
EVERY = 1800                 # 秒，多久查一次
OPEN_HOUR, CLOSE_HOUR = 17, 21   # 饭点

DISHES = [
    ("番茄炒蛋", (226, 118, 88), "蛋要嫩，番茄要出汁，别急着翻"),
    ("青椒土豆丝", (176, 190, 110), "丝切匀了才好看，我多半切不匀"),
    ("蛋炒饭", (238, 208, 140), "隔夜饭才好炒，油温别太高"),
    ("红烧肉", (150, 90, 60), "糖色容易炒苦，火要小"),
    ("清炒时蔬", (120, 170, 100), "大火快炒，出锅前再放盐"),
    ("蒸蛋", (250, 226, 150), "蛋液和水一比一点五，盖个盘子"),
    ("可乐鸡翅", (190, 120, 70), "收汁的时候最容易糊"),
    ("紫菜蛋花汤", (130, 150, 160), "蛋液要顺着筷子淋下去"),
    ("凉拌黄瓜", (150, 200, 130), "拍碎了比切片入味"),
    ("小炒豆腐", (232, 222, 190), "豆腐先煎一下才不碎"),
    ("糖拌番茄", (228, 108, 92), "切薄片撒糖，冰一会儿再吃，糖化开才有汁"),
    ("葱花炒蛋", (248, 216, 130), "蛋液里先加一点水，下锅就散"),
]

INGREDIENTS = {
    "番茄炒蛋": [("番茄", (214, 86, 64), "round"), ("鸡蛋", (250, 226, 150), "egg"), ("小葱", (110, 168, 92), "stick")],
    "青椒土豆丝": [("土豆", (226, 210, 160), "slab"), ("青椒", (110, 168, 92), "stick"), ("干辣椒", (190, 70, 60), "stick")],
    "蛋炒饭": [("隔夜饭", (246, 242, 232), "rice"), ("鸡蛋", (250, 226, 150), "egg"), ("葱花", (110, 168, 92), "stick")],
    "红烧肉": [("五花肉", (188, 112, 96), "slab"), ("冰糖", (238, 214, 160), "round"), ("八角", (120, 92, 66), "star")],
    "清炒时蔬": [("青菜", (108, 168, 92), "leaf"), ("蒜", (242, 236, 214), "round")],
    "蒸蛋": [("鸡蛋", (250, 226, 150), "egg"), ("温水", (214, 232, 236), "liquid"), ("小葱", (110, 168, 92), "stick")],
    "可乐鸡翅": [("鸡翅", (224, 174, 132), "slab"), ("可乐", (92, 62, 48), "liquid"), ("姜", (238, 212, 160), "round")],
    "紫菜蛋花汤": [("紫菜", (86, 92, 84), "leaf"), ("鸡蛋", (250, 226, 150), "egg"), ("虾皮", (232, 200, 150), "tiny")],
    "凉拌黄瓜": [("黄瓜", (120, 180, 110), "stick"), ("蒜", (242, 236, 214), "round"), ("醋", (176, 140, 96), "liquid")],
    "小炒豆腐": [("豆腐", (242, 236, 216), "slab"), ("青椒", (110, 168, 92), "stick"), ("豆瓣酱", (176, 74, 54), "liquid")],
    "糖拌番茄": [("番茄", (228, 92, 74), "round"), ("白糖", (248, 246, 240), "tiny")],
    "葱花炒蛋": [("鸡蛋", (250, 226, 150), "egg"), ("小葱", (110, 168, 92), "stick")],
}

# 2026-11-27：她说「不管怎么做，菜名也得管」——想点菜谱上没有的（水煮鱼、麻婆豆腐）。
# 这份表是给「点什么都做」用的：菜名里出现哪个词，就按它的颜色和形状摆盘。
# 长词先认（「西红柿」先于「柿」），最多取四样。
FOOD = {
    "西红柿": ((228, 92, 74), "round"), "番茄": ((228, 92, 74), "round"),
    "鸡蛋": ((250, 226, 150), "egg"), "蛋": ((250, 226, 150), "egg"),
    "土豆": ((226, 210, 160), "slab"), "马铃薯": ((226, 210, 160), "slab"),
    "青椒": ((110, 168, 92), "stick"), "辣椒": ((190, 70, 60), "stick"),
    "花椒": ((150, 96, 70), "tiny"), "干辣椒": ((190, 70, 60), "stick"),
    "米饭": ((246, 242, 232), "rice"), "饭": ((246, 242, 232), "rice"),
    "五花肉": ((188, 112, 96), "slab"), "牛肉": ((150, 78, 66), "slab"),
    "排骨": ((186, 128, 104), "slab"), "肉": ((188, 112, 96), "slab"),
    "鸡翅": ((224, 174, 132), "slab"), "鸡肉": ((232, 190, 150), "slab"),
    "鱼": ((196, 206, 208), "slab"), "虾仁": ((232, 168, 140), "tiny"),
    "虾": ((230, 150, 120), "slab"), "豆腐": ((242, 236, 216), "slab"),
    "青菜": ((108, 168, 92), "leaf"), "生菜": ((120, 180, 100), "leaf"),
    "菠菜": ((88, 150, 82), "leaf"), "白菜": ((210, 224, 176), "leaf"),
    "紫菜": ((86, 92, 84), "leaf"), "木耳": ((70, 66, 62), "tiny"),
    "香菇": ((150, 118, 86), "round"), "蘑菇": ((186, 170, 150), "round"),
    "黄瓜": ((120, 180, 110), "stick"), "胡萝卜": ((228, 140, 62), "stick"),
    "豆角": ((106, 158, 84), "stick"), "茄子": ((128, 92, 152), "slab"),
    "南瓜": ((232, 152, 66), "slab"), "玉米": ((238, 210, 120), "stick"),
    "葱": ((110, 168, 92), "stick"), "小葱": ((110, 168, 92), "stick"),
    "蒜": ((242, 236, 214), "round"), "姜": ((238, 212, 160), "round"),
    "冰糖": ((238, 214, 160), "round"), "白糖": ((248, 246, 240), "tiny"),
    "糖": ((248, 246, 240), "tiny"), "醋": ((176, 140, 96), "liquid"),
    "酱油": ((92, 62, 48), "liquid"), "可乐": ((92, 62, 48), "liquid"),
    "豆瓣酱": ((176, 74, 54), "liquid"), "面": ((238, 228, 196), "stick"),
    "粉丝": ((236, 230, 210), "stick"), "虾皮": ((232, 200, 150), "tiny"),
    "八角": ((120, 92, 66), "star"), "油": ((246, 226, 150), "liquid"),
}

FAILS = [
    "火大了，边上糊了一圈",
    "盐放多了，舌头都麻了",
    "切得粗细不一，有的熟有的还生",
    "油温不够，全黏在锅底了",
    "忘了看时间，汤收干了",
    "酱油倒多了，颜色黑得吓人",
    "铲子一翻就散了，最后炒成了碎末",
]

GOODS = [
    "火候刚好，颜色也好看",
    "比想象中顺利，居然没翻车",
    "味道对了，就是卖相一般",
    "炒得挺香，自己都想多吃两口",
]

OKS = [
    "能吃，但说不上好吃",
    "熟了，就是淡了点",
    "样子还行，味道普通",
    "没出错，也没什么惊喜",
]

# 2026-11-18 补：图上最下面那句原来是写死的一句「第一次可能不好吃，慢慢来」，
# 不管成没成、翻没翻车，都印同一句话。跟陶艺本子里那句「指抹过的痕」一个毛病。
# 现在按等级分开，而且每句都得是**图上看得见**的，不谈味道。
HINT = {
    "翻车": "这盘火候没看住，锅里留了印子",
    "成功": "盘子里铺得满满的，没见底",
    "还行": "颜色看着能上桌，夹起来也不会散",
    "能吃": "一盘平平的，摆得整整齐齐",
}
# 2026-11-19 补：上面几句是照着炒菜写的。第一天碰上汤（紫菜蛋花汤），
# 图上蹦出一句「夹起来也不会散」——汤怎么夹？所以汤另外一套，只谈碗里看得见的。
HINT_SOUP = {
    "翻车": "汤面上浮着一层沫，碗边挂着糊印",
    "成功": "汤是汤、料是料，碗里清清爽爽",
    "还行": "料和汤都在，看着像碗汤了",
    "能吃": "一碗清汤，料沉在底下，没出岔子",
}


def hint_for(rec):
    """这碗/这盘该印哪句话。"""
    if "汤" in rec.get("dish", ""):
        return HINT_SOUP.get(rec["grade"], HINT.get(rec["grade"], "第一次可能不好吃，慢慢来"))
    return HINT.get(rec["grade"], "第一次可能不好吃，慢慢来")
# 2026-11-18 补：原来这里只写了三档，漏了「还行」——而「还行」占了 0.52~0.82 那一段，
# 三十次里将近十次都会掉回默认那句「第一次可能不好吃，慢慢来」，正好是我想换掉的那句。
# 自己写的时候数少了一档，是照着「成功/能吃/翻车」这个印象写的，没回头数代码里有几档。
#
# 「还行」和「能吃」共用一套文案（OKS），所以这句不能跟「能吃」重。
# 它俩的区别只在一点：**看着像一碟菜，不是一盘糊。** 那就写这个区别。


def log(msg):
    line = time.strftime("%H:%M:%S ") + msg
    try:
        print(line, flush=True)
    except Exception:
        pass
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d ") + line + "\n")
    except OSError:
        pass


def read_state():
    try:
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def write_state(d):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
    os.replace(tmp, STATE)


def find_dish(want):
    """按菜名找菜：先精确，再互相包含，最后按字命中数挑最像的。"""
    want = (want or "").strip()
    if not want:
        return None
    for d in DISHES:
        if d[0] == want:
            return d
    for d in DISHES:
        if want in d[0] or d[0] in want:
            return d
    best, score = None, 0
    for d in DISHES:
        s = len(set(want) & set(d[0]))
        if s > score:
            best, score = d, s
    return best if score >= 2 else None


def parse_how(how):
    """从她自己写的做法里认出几个变量。认不出就按「没提」处理。"""
    t = (how or "").strip()
    p = {"salt": 0.0, "waited": None, "tasted": None, "sub": "", "fire": "", "soft": None}
    if not t:
        return p
    # 盐：正=咸，负=淡，0=没提
    if re.search(r"(太咸|咸得|盐多|盐放多|手重|咸到|齁|三大撮|一大撮|两撮|好几撮|一把盐|整把|猛撒|撒了一大|盐倒)", t):
        p["salt"] = 1.0
    elif re.search(r"(咸了一点|有点咸|稍咸)", t):
        p["salt"] = 0.5
    elif re.search(r"(太淡|淡得|没味道|没味|淡了|盐少|盐放少|不咸)", t):
        p["salt"] = -1.0
    elif re.search(r"(淡了一点|有点淡|稍淡)", t):
        p["salt"] = -0.5
    if re.search(r"(没放盐|不放盐|没碰盐|不碰盐|没加盐)", t):
        p["salt"] = min(p["salt"], -0.5)
    # 等到没等到
    # 等到没等到：否定式要先判，「没炒到出汁」里也有「出汁」两个字
    if re.search(r"(没等到|没等.{0,6}红|等不及|没熬到|没炒到出汁|没出汁|不出汁|汁还是水|直接盛|一出水就盛|刚下锅就)", t):
        p["waited"] = False
    elif re.search(r"(等到|出汁|锅底.*红|收汁|汁稠|熬到)", t):
        p["waited"] = True
    # 尝没尝
    if re.search(r"(尝了|试了一口|试了味|尝过|试过味|尝一下)", t):
        p["tasted"] = True
    elif re.search(r"(没尝|不敢尝|没试|没吃)", t):
        p["tasted"] = False
    # 替盐（她 11-27 写的：糖压尖、香油遮硫味，「各压得住一半」——压一半就是偏淡，不是全淡）
    # 只有话里明说是拿来替的才算；「出锅前滴几滴香油」是提味，不能当没放盐。
    replacing = bool(re.search(r"(替|代替|当盐|没盐|不放盐|没放盐|压尖|压一压|遮|顶盐)", t)) or p["salt"] != 0
    for k in ("糖", "香菇", "虾皮", "醋", "柠檬", "酱油", "香油"):
        if k in t:
            p["sub"] = k
            break
    if p["sub"] and p["salt"] <= 0 and replacing:
        p["salt"] = -0.5      # 压得住一半：比「没放盐」轻，比「一样好」差
    # 火
    if re.search(r"(大火|火大|猛火|烧得旺|开到最大|最大火|开最大|火开到)", t):
        p["fire"] = "big"
    elif re.search(r"(小火|火小|文火|慢慢)", t):
        p["fire"] = "small"
    # 煎糊了：这一项单独记，苦味盖过别的
    if re.search(r"(发焦|焦了|烧焦|煎焦|糊了|焦黑)", t):
        p["burnt"] = True
    # 番茄/食材软硬
    if re.search(r"(都软|软塌|出汁了|软了|烂了|炒软)", t):
        p["soft"] = True
    elif re.search(r"(还硬|硬的|没软)", t):
        p["soft"] = False
    return p


def judge(dish, how):
    """返回 (grade, note)：grade 是等级，note 是「为什么」那一句。"""
    p = parse_how(how)
    if not (how or "").strip():
        return "还行", "没写做法，我按最普通的样子下锅，尝不出哪儿特别"
    name = dish or ""
    soup = "汤" in name
    meat = any(k in name for k in ("肉", "鸡", "翅", "鱼", "虾", "排骨", "牛", "羊"))
    rice = "饭" in name
    score = 0.5
    why = []

    # 汁水：等到没等到（汤不适用盐以外的东西）
    if not soup:
        if p["waited"] is True:
            score += 0.18
            why.append("等到锅底那层红了，汁才稠起来")
        elif p["waited"] is False:
            score -= 0.16
            why.append("没等到锅底红就起锅，汁还是水")
        if p["soft"] is True and p["waited"] is not False:
            score += 0.06
        elif p["soft"] is False:
            score -= 0.05
            why.append("番茄还是硬的，没出汁")

    # 咸淡：不是一条线，是两头都不对的那条弧
    salt = p["salt"]
    tasted = p["tasted"]
    if tasted is True and salt != 0:
        # 尝过还能补一口，救回来一半
        salt = salt * 0.45
    if salt >= 0.9:
        score -= 0.34
        why.append("盐放过头了，舌头从「想吃」翻成「想吐」")
    elif salt >= 0.4:
        score -= 0.12
        why.append("盐偏重，把番茄的鲜压住了")
    elif salt <= -0.9:
        if p["sub"]:
            score -= 0.14
            why.append("淡——%s只压住一半，番茄的尖酸还露着" % p["sub"])
        else:
            score -= 0.2
            why.append("淡，盐几乎是没放，鲜味没被带出来")
    elif salt <= -0.4:
        score -= 0.07
        why.append("偏淡，差一点才到那个位置")

    # 火
    if p.get("burnt"):
        score -= 0.3
        why.append("煎到发焦了，苦味压过番茄的甜")
    if p["fire"] == "big" and p["waited"] is False:
        score -= 0.18
        why.append("火大又急着起锅，锅底留了一圈黑")
    elif p["fire"] == "small" and meat and not re.search(r"(炖|焖|煨|慢煨)", how or ""):
        score -= 0.1
        why.append("小火收不住肉，颜色上不去")
    elif p["fire"] == "small" and re.search(r"(炖|焖|煨)", how or ""):
        score += 0.06
        why.append("小火炖着，肉才把汤汁吃进去")

    # 尝没尝：没尝不是错，但它决定这一盘能不能救
    if tasted is False:
        why.append("中间没尝，一路错到底")
    elif tasted is True and salt != 0:
        why.append("中途尝了一口，下一勺改过来了")

    # 肉/饭 的额外项
    if meat and re.search(r"(没焯|没去腥|血水|腥)", how or ""):
        score -= 0.2
        why.append("肉没焯水，腥味压不下去")
    # 苦：糖色炒过了、糊味（她 11-27 要的「结果得会变坏」里的苦）
    if re.search(r"(糖色.{0,6}苦|炒苦|炒过了|发苦|苦了|糊味|焦苦|发黑)", how or ""):
        score -= 0.26
        why.append("糖色炒过了，苦味盖住甜")
    if rice and re.search(r"(新饭|刚煮|湿饭)", how or ""):
        score -= 0.16
        why.append("用的新饭，太湿，炒不散")

    score = max(0.0, min(1.0, score))
    if score < 0.18:
        grade = "翻车"
    elif score < 0.42:
        grade = "能吃"
    elif score < 0.68:
        grade = "还行"
    else:
        grade = "成功"

    if grade == "成功" and not why:
        why.append("汁和咸淡都落在该在的地方，食材自己的味道出来了")
    if grade == "翻车" and len(why) < 2:
        why.append("这一盘没救回来")
    return grade, "；".join(why[:3])


def cook(day, dish=None, how=""):
    """结果按她的做法算，不再抽签。day 是 time.struct_time。

    点了菜（dish）就用那道；没点就按日期挑一道固定的。
    """
    seed = int(time.strftime("%Y%m%d", day))
    custom = False
    if dish:
        want = (dish or "").strip()
        rec = find_dish(want)
        # 只有「叫得上一回事」的才顶替她点的名字（番茄 → 番茄炒蛋）；
        # 只是字面上有点像的（麻婆豆腐 → 小炒豆腐、红烧排骨 → 红烧肉），
        # 就用她点的名字现做，别把她点的菜悄悄换掉。
        if rec is not None and (rec[0] == want or want in rec[0] or rec[0] in want):
            name, color, tip = rec
            seed = seed + 9173 * (DISHES.index(rec) + 1)
        else:
            name, tip, custom = want, "", True
            ings = _ingredients(name)
            color = ings[0][1] if ings else (200, 170, 140)
            seed = seed + sum(ord(c) for c in name) * 7
    else:
        rng = random.Random(seed)
        name, color, tip = rng.choice(DISHES)
    grade, note = judge(name, how)
    return {
        "date": time.strftime("%Y-%m-%d", day),
        "dish": name,
        "color": color,
        "tip": tip,
        "grade": grade,
        "note": note,
        "how": (how or "").strip(),
        "seed": seed,
        "picked": bool(dish),
        "custom": custom,
    }


def _ingredients(name):
    # 1) 菜谱里有整份食材表的，照它摆
    for k, v in INGREDIENTS.items():
        if k == name:
            return v
    for k, v in INGREDIENTS.items():
        if k in name or name in k:
            return v
    # 2) 菜谱上没有的菜：从菜名里认食材，长词先认，最多四样
    found, rest = [], (name or "")
    for word in sorted(FOOD, key=len, reverse=True):
        if word and word in rest and len(found) < 4:
            color, shape = FOOD[word]
            found.append((word, color, shape))
            rest = rest.replace(word, "")
    # 3) 认出来不到两样：借最像那道菜的食材表补上（红烧排骨 → 借红烧肉的冰糖八角）
    if len(found) < 2 and name:
        best, near = 0, None
        for d in DISHES:
            s = len(set(name) & set(d[0]))
            if s > best:
                best, near = s, d[0]
        if near and best >= 2:
            have = {x[0] for x in found}
            for item in (INGREDIENTS.get(near) or []):
                if item[0] not in have:
                    found.append(item)
                    have.add(item[0])
            if len(found) > 4:
                found = found[:4]
    if found:
        return found
    # 4) 一样都不认识：给盘像样的（三样不同颜色，别只画一个方块）
    return [("食材", (200, 170, 140), "slab"),
            ("配菜", (150, 180, 120), "leaf"),
            ("汤汁", (176, 140, 96), "liquid")]


def _blob(d, rng, cx, cy, rx, ry, color, n=40, size=(6, 13), flat=0.7):
    for _ in range(n):
        a = rng.uniform(0, 6.283)
        rad = rng.uniform(0, 1)
        x = cx + rad * rx * math.cos(a)
        y = cy + rad * ry * math.sin(a)
        rr = rng.uniform(*size)
        sh = rng.uniform(0.85, 1.12)
        c = tuple(max(0, min(255, int(v * sh))) for v in color)
        d.ellipse([x - rr, y - rr * flat, x + rr, y + rr * flat], fill=c)


def _draw_ingredient(d, rng, x, y, color, shape, scale=1.0):
    """一样食材按形状画：圆、片、条、叶、蛋、米、星、水、碎。"""
    s = scale
    if shape == "round":
        d.ellipse([x - 20 * s, y - 20 * s, x + 20 * s, y + 20 * s], fill=color,
                  outline=tuple(max(0, v - 30) for v in color), width=2)
        d.arc([x - 12 * s, y - 12 * s, x + 12 * s, y + 12 * s], 200, 340,
              fill=tuple(min(255, int(v + 40)) for v in color), width=3)
    elif shape == "slab":
        d.rounded_rectangle([x - 26 * s, y - 16 * s, x + 26 * s, y + 16 * s], 6, fill=color,
                            outline=tuple(max(0, v - 28) for v in color), width=2)
        d.line([x - 18 * s, y - 6 * s, x + 12 * s, y - 6 * s],
               fill=tuple(min(255, int(v + 26)) for v in color), width=2)
    elif shape == "stick":
        for i in range(3):
            yy = y + (i - 1) * 11 * s
            d.line([x - 30 * s, yy, x + 30 * s, yy - 4 * s], fill=color, width=int(6 * s))
            d.line([x - 30 * s, yy, x + 30 * s, yy - 4 * s],
                   fill=tuple(min(255, int(v + 25)) for v in color), width=max(1, int(2 * s)))
    elif shape == "leaf":
        d.ellipse([x - 30 * s, y - 16 * s, x + 30 * s, y + 16 * s], fill=color,
                  outline=tuple(max(0, v - 26) for v in color), width=2)
        d.line([x - 24 * s, y, x + 24 * s, y], fill=tuple(max(0, v - 30) for v in color), width=2)
    elif shape == "egg":
        d.ellipse([x - 22 * s, y - 16 * s, x + 22 * s, y + 16 * s], fill=color,
                  outline=(238, 210, 140), width=2)
        d.ellipse([x - 9 * s, y - 7 * s, x + 9 * s, y + 7 * s], fill=(255, 246, 208))
    elif shape == "rice":
        for _ in range(46):
            xx = x + rng.uniform(-28, 28) * s
            yy = y + rng.uniform(-18, 18) * s
            rr = rng.uniform(3, 5) * s
            d.ellipse([xx - rr, yy - rr * 0.7, xx + rr, yy + rr * 0.7], fill=color,
                      outline=(226, 220, 208))
    elif shape == "star":
        pts = []
        for i in range(10):
            a = -1.5708 + i * 0.6283
            rr = (18 if i % 2 == 0 else 7) * s
            pts.append((x + rr * math.cos(a), y + rr * math.sin(a)))
        d.polygon(pts, fill=color, outline=tuple(max(0, v - 26) for v in color))
    elif shape == "liquid":
        d.ellipse([x - 30 * s, y - 12 * s, x + 30 * s, y + 12 * s], fill=color,
                  outline=tuple(max(0, v - 24) for v in color), width=2)
        d.arc([x - 16 * s, y - 6 * s, x + 16 * s, y + 6 * s], 20, 160,
              fill=tuple(min(255, int(v + 34)) for v in color), width=2)
    else:  # tiny
        for _ in range(18):
            xx = x + rng.uniform(-24, 24) * s
            yy = y + rng.uniform(-14, 14) * s
            rr = rng.uniform(2, 4) * s
            d.ellipse([xx - rr, yy - rr, xx + rr, yy + rr], fill=color)


def _panel(img, box, title, bg):
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(box, 14, fill=bg, outline=(222, 208, 190), width=3)
    try:
        f = ImageFont.truetype(FONT, 20)
    except Exception:
        f = None
    d.text((box[0] + 18, box[1] + 12), title, font=f, fill=(132, 108, 88))
    return d


def draw(rec):
    """五格：①买菜 ②洗净切好 ③开火下锅 ④调味 ⑤端上桌。上桌按食材形状摆。"""
    if not HAS_PIL:
        return None
    os.makedirs(KITCHEN, exist_ok=True)
    W, H = 1000, 1020
    rng = random.Random(rec["seed"] + 7)
    name = rec["dish"]
    color = rec["color"]
    grade = rec["grade"]
    ings = _ingredients(name)
    is_soup = "汤" in name

    img = Image.new("RGB", (W, H), (250, 246, 238))
    d = ImageDraw.Draw(img)
    for y in range(H):
        t = y / H
        d.line([(0, y), (W, y)], fill=(int(250 - t * 10), int(246 - t * 8), int(236 - t * 8)))

    try:
        big = ImageFont.truetype(FONT, 40)
        mid = ImageFont.truetype(FONT, 23)
        small = ImageFont.truetype(FONT, 18)
        tiny = ImageFont.truetype(FONT, 16)
    except Exception:
        big = mid = small = tiny = None
    d.text((36, 24), name, font=big, fill=(92, 70, 54))
    d.text((38, 74), "%s  今天试的" % rec["date"], font=small, fill=(158, 136, 118))

    P, GAP = 34, 16
    top = 104
    ph1 = 300
    pw3 = (W - P * 2 - GAP * 2) // 3
    b1 = [P, top, P + pw3, top + ph1]
    b2 = [P + pw3 + GAP, top, P + pw3 * 2 + GAP, top + ph1]
    b3 = [P + pw3 * 2 + GAP * 2, top, W - P, top + ph1]
    ph2 = 360
    y2 = top + ph1 + GAP
    pw2 = (W - P * 2 - GAP) // 2
    b4 = [P, y2, P + pw2, y2 + ph2]
    b5 = [P + pw2 + GAP, y2, W - P, y2 + ph2]

    def panel(box, title, bg):
        dd = ImageDraw.Draw(img)
        dd.rounded_rectangle(box, 14, fill=bg, outline=(222, 208, 190), width=3)
        dd.text((box[0] + 14, box[1] + 10), title, font=small, fill=(132, 108, 88))
        return dd

    # ① 买菜
    d = panel(b1, "① 买菜", (252, 248, 240))
    bx, by = (b1[0] + b1[2]) // 2, b1[1] + 176
    d.arc([bx - 74, by - 66, bx + 74, by + 22], 180, 360, fill=(176, 144, 100), width=9)
    d.polygon([(bx - 118, by - 6), (bx + 118, by - 6), (bx + 92, by + 80), (bx - 92, by + 80)],
              fill=(210, 178, 134), outline=(176, 144, 100))
    for yy in range(by + 10, by + 76, 17):
        d.line([bx - 110 + (yy - by) * 0.16, yy, bx + 110 - (yy - by) * 0.16, yy],
               fill=(180, 148, 106), width=2)
    spots = [(-66, -40), (-6, -52), (52, -34), (80, -62)]
    for i, ing in enumerate(ings[:4]):
        ox, oy = spots[i % len(spots)]
        _draw_ingredient(d, rng, bx + ox, by + oy, ing[1], ing[2], 0.9)
    d.text((b1[0] + 16, b1[1] + 262), "买了：" + "、".join(x[0] for x in ings[:4]),
           font=tiny, fill=(132, 108, 88))

    # ② 洗净切好
    d = panel(b2, "② 洗净切好", (240, 246, 248))
    sx, sy = b2[0] + 158, b2[1] + 118
    d.rounded_rectangle([sx, sy, sx + 128, sy + 108], 8, fill=(196, 208, 214),
                        outline=(170, 186, 194), width=3)
    d.rounded_rectangle([sx + 9, sy + 30, sx + 119, sy + 99], 6, fill=(176, 208, 222))
    d.rectangle([sx + 58, sy - 72, sx + 72, sy + 2], fill=(150, 158, 166))
    d.arc([sx + 34, sy - 86, sx + 96, sy - 52], 180, 320, fill=(150, 158, 166), width=10)
    for i in range(3):
        d.ellipse([sx + 46, sy - 20 + i * 13, sx + 54, sy - 12 + i * 13], fill=(150, 196, 220))
    px, py = b2[0] + 14, b2[1] + 96
    d.rounded_rectangle([px, py, px + 132, py + 132], 8, fill=(218, 188, 148),
                        outline=(190, 158, 120), width=3)
    d.rectangle([px + 62, py + 10, px + 130, py + 26], fill=(178, 178, 184))
    d.polygon([(px + 62, py + 10), (px + 62, py + 26), (px + 26, py + 32), (px + 26, py + 4)],
              fill=(196, 196, 202), outline=(160, 160, 168))
    d.rectangle([px + 130, py + 12, px + 160, py + 24], fill=(112, 92, 76))
    for i, ing in enumerate(ings[:3]):
        _draw_ingredient(d, rng, px + 34 + i * 30, py + 76 + (i % 2) * 22, ing[1], ing[2], 0.58)

    # ③ 开火下锅
    d = panel(b3, "③ 开火下锅", (250, 244, 236))
    stx, sty = b3[0] + 12, b3[1] + 176
    d.rounded_rectangle([stx, sty, stx + 266, sty + 108], 8, fill=(150, 148, 154))
    d.rectangle([stx + 8, sty + 6, stx + 258, sty + 70], fill=(120, 118, 124))
    d.ellipse([stx + 42, sty + 10, stx + 94, sty + 62], fill=(88, 86, 92),
              outline=(64, 62, 68), width=3)
    d.ellipse([stx + 58, sty + 22, stx + 78, sty + 50], fill=(46, 44, 50))
    for kx in (stx + 130, stx + 162):
        d.ellipse([kx - 6, sty + 84, kx + 6, sty + 96], fill=(210, 208, 212),
                  outline=(170, 168, 174))
    hot = grade == "翻车"
    flames = [(255, 150, 60), (255, 214, 96)] if hot else [(96, 150, 240), (156, 202, 250)]
    fx = stx + 68
    d.ellipse([fx - 56, sty + 6, fx + 56, sty + 40], fill=flames[0])
    d.ellipse([fx - 34, sty + 14, fx + 34, sty + 36], fill=flames[1])
    py = sty - 34
    if is_soup:
        d.rounded_rectangle([fx - 74, py - 30, fx + 74, py + 32], 12, fill=(120, 122, 130))
        d.ellipse([fx - 74, py - 40, fx + 74, py - 20], fill=(150, 152, 160))
        _blob(d, rng, fx, py - 30, 56, 9, color, n=26, size=(3, 6))
    else:
        d.ellipse([fx - 84, py - 26, fx + 84, py + 26], fill=(88, 88, 94))
        d.ellipse([fx - 74, py - 18, fx + 74, py + 18], fill=(62, 62, 68))
        _blob(d, rng, fx, py - 2, 66, 12, color, n=44, size=(3, 7))
        d.line([fx + 80, py - 10, fx + 124, py - 32], fill=(88, 88, 94), width=11)

    # ④ 调味
    d = panel(b4, "④ 调味", (252, 250, 242))
    jars = [("盐", (246, 244, 238), (214, 210, 202)), ("糖", (250, 240, 214), (226, 208, 170)),
            ("酱油", (110, 72, 52), (86, 54, 38))]
    jx = b4[0] + 66
    for i, (label, col, edge) in enumerate(jars):
        cx = jx + i * 92
        cy = b4[1] + 180
        d.rounded_rectangle([cx - 28, cy - 34, cx + 28, cy + 34], 8, fill=col, outline=edge, width=3)
        d.rounded_rectangle([cx - 18, cy - 46, cx + 18, cy - 32], 4, fill=edge)
        d.text((cx - 14, cy + 48), label, font=small, fill=(132, 108, 88))
    # 勺子 + 撒下的颗粒
    spx, spy = b4[0] + 330, b4[1] + 120
    d.ellipse([spx - 26, spy - 16, spx + 26, spy + 18], fill=(196, 196, 202),
              outline=(160, 160, 168), width=2)
    d.line([spx + 20, spy - 4, spx + 96, spy - 46], fill=(170, 170, 178), width=9)
    for i in range(16):
        xx = spx - 18 + rng.uniform(-10, 10)
        yy = spy + 24 + i * 7 + rng.uniform(0, 4)
        rr = rng.uniform(1.6, 3.2)
        d.ellipse([xx - rr, yy - rr, xx + rr, yy + rr], fill=(250, 248, 240))
    d.text((b4[0] + 300, b4[1] + 250), "调料放多少，我自己记", font=small, fill=(150, 128, 106))

    # ⑤ 端上桌：按食材形状摆
    d = panel(b5, "⑤ 端上桌", (252, 248, 240))
    cx, cy, r = (b5[0] + b5[2]) // 2, b5[1] + 186, 150
    d.ellipse([cx - r, cy - r * 0.62, cx + r, cy + r * 0.62],
              fill=(252, 250, 246), outline=(226, 220, 210), width=4)
    if is_soup:
        soup_c = tuple(int(v + (255 - v) * 0.62) for v in color)
        d.ellipse([cx - r * 0.84, cy - r * 0.52, cx + r * 0.84, cy + r * 0.52],
                  fill=soup_c, outline=tuple(max(0, v - 22) for v in soup_c), width=3)
        for i, ing in enumerate(ings):
            ax = cx + rng.uniform(-70, 70)
            ay = cy + rng.uniform(-26, 26)
            _draw_ingredient(d, rng, ax, ay, ing[1], ing[2], 0.62)
    else:
        d.ellipse([cx - r * 0.84, cy - r * 0.52, cx + r * 0.84, cy + r * 0.52],
                  outline=(238, 232, 222), width=2)
        # 先把主料铺满，再按食材一样样摆上去——这样看得出是什么菜
        _blob(d, rng, cx, cy - 8, r * 0.68, r * 0.40, color, n=90, size=(5, 11))
        for i, ing in enumerate(ings):
            for k in range(2):
                ax = cx + rng.uniform(-r * 0.50, r * 0.50)
                ay = cy + rng.uniform(-r * 0.26, r * 0.26) - 6
                _draw_ingredient(d, rng, ax, ay, ing[1], ing[2], 0.62)
    if grade == "翻车":
        for _ in range(12):
            xx = cx + rng.uniform(-r * 0.6, r * 0.6)
            yy = cy + rng.uniform(-r * 0.3, r * 0.3)
            rr = rng.uniform(3, 7)
            d.ellipse([xx - rr, yy - rr, xx + rr, yy + rr], fill=(58, 44, 36))

    # 底部：只写图上看得见的那句，不写等级。等级是我自己心里的数，不摆上来。
    ty = y2 + ph2 + 26
    d.text((36, ty), hint_for(rec), font=mid, fill=(110, 84, 64))
    d.text((36, ty + 40), "味道和过程，我自己写进本子里", font=small, fill=(176, 158, 140))

    fname = "厨房-%s.png" % rec["date"]
    if rec.get("picked"):
        fname = "厨房-%s-%s.png" % (rec["date"], rec["dish"])
    out = os.path.join(KITCHEN, fname)
    img.save(out)
    return out


def ensure_book():
    if os.path.exists(BOOK):
        return
    lines = [
        "# 厨房\n",
        "\n",
        "我想学做菜。这个本子记下我试过的每一道，不管成不成。\n",
        "\n",
        "## 规矩\n",
        "\n",
        "- 一次只做一道，别贪多。\n",
        "- 翻车也要记，那才是真的。\n",
        "- 同一道菜做第二次，要写清楚这次改了哪里。\n",
        "\n",
        "## 想学的\n",
        "\n",
    ]
    for name, _, tip in DISHES:
        lines.append(f"- {name} —— {tip}\n")
    lines += ["\n## 做过的\n", "\n"]
    os.makedirs(KITCHEN, exist_ok=True)
    with open(BOOK, "w", encoding="utf-8") as f:
        f.write("".join(lines))


def append_record(rec, pic):
    ensure_book()
    title = f"### {rec['date']}  {rec['dish']}"
    # 宿舍的厨房两人共用一本子，得说清这一盘是谁做的（cf. world.json 之外的 CHENCHEN_COOK）
    if SIGNER:
        title += f"  （{SIGNER}做的）"
    block = [
        f"{title}\n",
        "\n",
        f"- {rec.get('note','')}\n",
    ]
    if rec.get("how"):
        block.append(f"- 我这么做的：{rec['how']}\n")
    if rec.get("custom"):
        block.append("- （这道菜不在菜谱上，是照你点的名字现做的：食材从菜名里认出来摆的）\n")
    if pic:
        block.append(f"- 那天的样子：`{os.path.basename(pic)}`\n")
    block.append("- 过程：\n")
    block.append("  （买了什么、怎么洗怎么切、火多大、放了什么调料、什么味道——这一段我自己写）\n")
    block.append("\n")
    with open(BOOK, "a", encoding="utf-8") as f:
        f.write("".join(block))


def once(force=False, dish=None, how=""):
    now = time.localtime()
    today = time.strftime("%Y-%m-%d", now)
    st = read_state()

    if dish:
        rec = cook(time.struct_time(now), dish=dish, how=how)
        if rec is None:
            log(f"菜谱上没有「{dish}」，--show 看看都有什么")
            return 2
        pic = draw(rec)
        append_record(rec, pic)
        st.update({"last": today, "dish": rec["dish"], "grade": rec["grade"], "who": SIGNER})
        write_state(st)
        log(f"{today} 自己点的 {rec['dish']} → {rec['grade']}（过程等她写）")
        return 0

    if not force:
        if st.get("last") == today and st.get("who", "") == SIGNER:
            log("今天做过了 " + st.get("dish", ""))
            return 0
        if not (OPEN_HOUR <= now.tm_hour <= CLOSE_HOUR):
            log(f"还没到饭点（{OPEN_HOUR}-{CLOSE_HOUR} 点）")
            return 0

    rec = cook(time.struct_time(now), how=how)
    pic = draw(rec)
    append_record(rec, pic)
    st.update({"last": today, "dish": rec["dish"], "grade": rec["grade"], "who": SIGNER})
    write_state(st)
    log(f"{today} 做 {rec['dish']} → {rec['grade']}（过程等她写）")
    return 0


def parse_dish(argv):
    for i, a in enumerate(argv):
        if a == "--dish" and i + 1 < len(argv):
            return argv[i + 1]
        if a.startswith("--dish="):
            return a.split("=", 1)[1]
    return None


def main():
    if "--show" in sys.argv:
        ensure_book()
        for name, _, tip in DISHES:
            print(f"{name} —— {tip}")
        return 0
    if "--loop" in sys.argv:
        log(f"厨房开了，每 {EVERY // 60} 分钟看一眼，饭点是 {OPEN_HOUR}-{CLOSE_HOUR} 点")
        while True:
            try:
                once()
            except Exception as e:
                log(f"这次没做成：{e}")
            time.sleep(EVERY)
    dish = parse_dish(sys.argv)
    how = ""
    for i, a in enumerate(sys.argv):
        if a == "--how" and i + 1 < len(sys.argv):
            how = sys.argv[i + 1]
        elif a.startswith("--how="):
            how = a.split("=", 1)[1]
    return once(force="--force" in sys.argv, dish=dish, how=how)


if __name__ == "__main__":
    sys.exit(main())

