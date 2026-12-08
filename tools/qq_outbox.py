# -*- coding: utf-8 -*-
"""把「她想主动发的话」写进 QQ 直连桥的发送队列。

她（琛琛）调用 qq 工具 → 本脚本 → 写 ~/.dsh/qq_outbox.jsonl →
常驻的 qq_direct.py 读到后用 botpy 官方 API 主动发到哥哥 QQ。

旧 qq_send.py 走 OpenClaw CLI（已弃用），本脚本走直连桥，两者不冲突。
"""
import json
import os
import sys
import time
import uuid

HOME = os.path.expanduser("~")
OUTBOX = os.path.join(HOME, ".dsh", "qq_outbox.jsonl")
PEER = os.path.join(HOME, ".dsh", "qq_peer.json")


def main():
    text = " ".join(sys.argv[1:]).strip()
    if not text:
        print("没给内容。")
        return 1
    # 还没记到哥哥的 openid（他先发一句就有了）——先不写队列，免得攒一堆发不出去
    peer = ""
    try:
        peer = (json.load(open(PEER, encoding="utf-8")) or {}).get("openid") or ""
    except Exception:
        pass
    if not peer:
        print("还没记到哥哥的 QQ，等他先发一句我再主动找他。")
        return 2
    item = {"id": uuid.uuid4().hex, "text": text, "at": time.strftime("%Y-%m-%d %H:%M:%S")}
    try:
        with open(OUTBOX, "a", encoding="utf-8") as f:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
    except OSError as e:
        print("写队列失败：%s" % e)
        return 3
    print("排上了，稍后发到哥哥 QQ。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
