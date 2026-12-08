#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""让她能查自己跟哥哥说过的话。

数据在 ~/.dsh/worlds/default/archive.sqlite 的 records 表：一条一行，
body 是 JSON 字符串（role / content / occurredAt / turnId）。

规矩：
  - 只读（mode=ro），不建索引、不写表、不建缓存；
  - 按时间倒序；单条截 200 字；
  - 没有结果就说人话，不吐空数组。

用法：
    python recall.py                       最近 20 条（聊天 + 日记）
    python recall.py --query 番茄炒蛋
    python recall.py --from 2026-12-01 --to 2026-12-02 --role user
    python recall.py --source diary       只看日记
    python recall.py --ref diary:2026-12-01.md --full   读一条原文
    python recall.py --limit 50

2026-12-05：接管 dsh-world 的 memory_find / memory_read，补上日记源和原文读取。
聊天和日记都是只读；日记按文件名日期归档，没有日期就按 mtime。
"""

import argparse
import json
import os
import re
import sqlite3
import sys
from datetime import datetime

MAX_TEXT = 200
DEFAULT_LIMIT = 20
DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")


def dsh_home():
    return os.environ.get("DSH_HOME") or os.path.join(os.path.expanduser("~"), ".dsh")


def archive_path():
    env = os.environ.get("CHENCHEN_ARCHIVE")
    if env and os.path.exists(env):
        return env
    return os.path.join(dsh_home(), "worlds", "default", "archive.sqlite")


def local_time(iso):
    """occurredAt 是 UTC 的 ISO 串，换成本地时间显示。"""
    if not iso:
        return ""
    try:
        text = str(iso).replace("Z", "+00:00")
        dt = datetime.fromisoformat(text)
        if dt.tzinfo is not None:
            dt = dt.astimezone()
        return dt.strftime("%Y-%m-%d %H:%M")
    except Exception:
        return str(iso)[:16].replace("T", " ")


def clip(text):
    text = " ".join(str(text or "").split())
    if len(text) <= MAX_TEXT:
        return text
    return text[:MAX_TEXT] + "…"


def who(role):
    if role == "assistant":
        return "她说"
    if role == "user":
        return "你说"
    return str(role or "？") + "说"


def diary_dir():
    return os.path.join(dsh_home(), "worlds", "default", "diary")


def diary_day(name, mtime):
    match = DATE_RE.search(name)
    if match:
        return "-".join(match.groups())
    return datetime.fromtimestamp(mtime).strftime("%Y-%m-%d")


def fetch_diary(args):
    """日记：一天一个 md，文件名里有日期。按日期倒序，正文匹配在 python 侧做。"""
    root = diary_dir()
    if not os.path.isdir(root):
        return []
    out = []
    try:
        names = sorted(os.listdir(root), reverse=True)
    except Exception:
        return []
    needle = (args.query or "").strip().lower()
    for name in names:
        if not name.lower().endswith(".md"):
            continue
        path = os.path.join(root, name)
        if not os.path.isfile(path):
            continue
        try:
            stat = os.stat(path)
            day = diary_day(name, stat.st_mtime)
            if args.date_from and day < args.date_from:
                continue
            if args.date_to and day > args.date_to:
                continue
            with open(path, "r", encoding="utf-8-sig", errors="replace") as handle:
                text = handle.read()
        except Exception:
            continue
        if needle and needle not in text.lower():
            continue
        out.append({
            "ref": "diary:" + name,
            "time": day,
            "day": day,
            "role": "diary",
            "content": text,
            "path": path,
        })
        if len(out) >= args.limit:
            break
    return out


def read_full(ref):
    """读一条原文。ref 形如 diary:2026-12-01.md 或 chat:<recordId>。"""
    if not ref:
        return None, "没给 ref"
    if ref.startswith("diary:"):
        name = ref[len("diary:"):]
        if not name or "/" in name or "\\" in name or ".." in name:
            return None, "这个 ref 不像日记"
        path = os.path.join(diary_dir(), name)
        if not os.path.isfile(path):
            return None, "那篇日记不在了"
        try:
            with open(path, "r", encoding="utf-8-sig", errors="replace") as handle:
                text = handle.read()
            return {"ref": ref, "kind": "diary", "title": name, "content": text}, ""
        except Exception as error:
            return None, "日记读不出来：%s" % error
    if ref.startswith("chat:"):
        record_id = ref[len("chat:"):]
        path = archive_path()
        if not os.path.exists(path):
            return None, "对话档案不在"
        try:
            conn = sqlite3.connect("file:%s?mode=ro" % path.replace("\\", "/"), uri=True, timeout=3)
            row = conn.execute("select body from records where recordId=?", (record_id,)).fetchone()
            conn.close()
        except Exception as error:
            return None, "档案读不出来：%s" % error
        if not row:
            return None, "那条记录不在了"
        try:
            rec = json.loads(row[0])
        except Exception:
            return None, "那条记录坏了"
        return {
            "ref": ref, "kind": "conversation", "time": rec.get("occurredAt"),
            "who": who(rec.get("role")), "content": rec.get("content") or "",
        }, ""
    return None, "不认识的 ref"


def fetch(args):
    path = archive_path()
    if not os.path.exists(path):
        return None, "找不到对话档案：%s（还没生成过，或者世界换了位置）" % path

    uri = "file:%s?mode=ro" % path.replace("\\", "/")
    try:
        conn = sqlite3.connect(uri, uri=True, timeout=3)
    except Exception as error:
        return None, "打不开对话档案：%s" % error

    try:
        where = []
        params = []
        if args.date_from:
            where.append("day >= ?")
            params.append(args.date_from)
        if args.date_to:
            where.append("day <= ?")
            params.append(args.date_to)
        sql = "select occurredAt, body from records"
        if where:
            sql += " where " + " and ".join(where)
        # 倒序取：先多拿一些，正文匹配在 python 侧做（sqlite 里 body 是 JSON 串，
        # 用 like 会连 turnId、recordId 一起命中，噪声太大）
        sql += " order by occurredAt desc limit ?"
        rows = conn.execute(sql, params + [max(args.limit * 40, 400)]).fetchall()
        newest = conn.execute("select max(day) from records").fetchone()
        newest = newest[0] if newest else None
    except Exception as error:
        conn.close()
        return None, "查不出来：%s" % error
    finally:
        try:
            conn.close()
        except Exception:
            pass

    needle = (args.query or "").strip().lower()
    hits = []
    for occurred_at, body in rows:
        try:
            rec = json.loads(body)
        except Exception:
            continue
        role = rec.get("role")
        if args.role and role != args.role:
            continue
        content = rec.get("content") or ""
        if needle and needle not in content.lower():
            continue
        hits.append((rec.get("occurredAt") or occurred_at, role, content))
        if len(hits) >= args.limit:
            break
    return {"rows": hits, "newest": newest, "path": path}, ""


def main():
    parser = argparse.ArgumentParser(add_help=True)
    parser.add_argument("--query", "-q", default="", help="按正文找词")
    parser.add_argument("--from", dest="date_from", default="", help="起始日 YYYY-MM-DD")
    parser.add_argument("--to", dest="date_to", default="", help="截止日 YYYY-MM-DD")
    parser.add_argument("--role", choices=["assistant", "user"], default="", help="只找她说的 / 只找你说的")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help="最多几条（默认 20）")
    parser.add_argument("--source", choices=["all", "chat", "diary"], default="all", help="找哪类：聊天 / 日记 / 都要")
    parser.add_argument("--ref", default="", help="读原文：diary:文件名 或 chat:记录号")
    parser.add_argument("--full", action="store_true", help="配 --ref 用，输出完整原文")
    args = parser.parse_args()
    args.limit = max(1, min(int(args.limit or DEFAULT_LIMIT), 100))

    if args.ref:
        item, error = read_full(args.ref)
        if error:
            print(error)
            return 0
        if args.full:
            print(item["content"])
        else:
            print("%s  %s" % (item.get("time") or item.get("title") or "", clip(item["content"])))
            print("（加 --full 读完整原文）")
        return 0

    data, error = fetch(args)
    if error:
        print(error)
        return 0
    rows = data["rows"]
    diary = fetch_diary(args) if args.source in ("all", "diary") else []
    chat = rows if args.source in ("all", "chat") else []
    if not rows:
        data["rows"] = []
    if not chat and not diary:
        print("那几天没找到，换个词试试。")
        return 0

    out = []
    for occurred_at, role, content in chat:
        out.append("%s  %s：%s" % (local_time(occurred_at), who(role), clip(content)))
    for item in diary:
        out.append("%s  日记（%s）：%s" % (item["day"], item["ref"], clip(item["content"])))
    out.sort(reverse=True)
    print("\n".join(out))

    newest = data.get("newest")
    if newest:
        print("")
        print("（档案里最新的一天是 %s；再往后的还没归档。）" % newest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
