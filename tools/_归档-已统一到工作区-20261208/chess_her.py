# -*- coding: utf-8 -*-
"""琛琛自己的下棋入口：开棋盘、看盘、开新局、落子（她执 X 先手）。

跟哥哥的桌面快捷方式（ensure_open.py chess）不一样的地方：
  - 那是哥哥主动摆棋盘，会递一句「哥哥把棋盘摆好了」到她的会话；
  - 这是她自己要下棋，所以**不递话给自己**——结果从 stdout 读，直接回到她这轮对话里。

棋盘规则、棋局文件全复用 chess_box.py（房间/游戏/棋局.json 同一份），
哥哥手机上点格子、和她这边落子，下的是同一盘。常驻服务不用重启：
它盯的是那份 json 文件，这边一落子它就推给哥哥。
"""

import os
import socket
import subprocess
import sys
import time
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
# chess_box.py 在上一级 tools/
SHARED = os.path.normpath(os.path.join(HERE, "..", "..", "tools"))
if SHARED not in sys.path:
    sys.path.insert(0, SHARED)
import chess_box as cb

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def port_up(port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.3)
    try:
        return s.connect_ex(("127.0.0.1", port)) == 0
    finally:
        s.close()


def board_now():
    d = cb.read_game()
    if not d.get("board"):
        return "还没有棋局。"
    lines = ["【%s】" % d.get("game")]
    lines.append(cb.board_text(d))
    if d.get("winner"):
        lines.append("结果：" + d["winner"])
    elif d.get("turn") == cb.HER:
        lines.append("轮到你了（你执 X）。")
    else:
        lines.append("轮到哥哥了（他执 O）。")
    return "\n".join(lines)


def do_open():
    port = int(cb.CONF.get("port") or 18901)
    if not port_up(port):
        py = sys.executable or "python"
        pyw = py[:-len("python.exe")] + "pythonw.exe" if py.lower().endswith("python.exe") else py
        if not os.path.exists(pyw):
            pyw = py
        flags = 0
        if os.name == "nt":
            flags = 0x00000008 | 0x00000200  # DETACHED | NEW_PROCESS_GROUP
        try:
            subprocess.Popen(
                [pyw, os.path.join(SHARED, "chess_box.py"), "--loop"],
                cwd=cb.ROOT, creationflags=flags, close_fds=True,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except OSError as e:
            return False, "棋盘起不来：%s" % e
        for _ in range(20):
            time.sleep(0.3)
            if port_up(port):
                break
    if not port_up(port):
        return False, "棋盘没能打开，等下再试。"
    if os.environ.get("DSH_NO_BROWSER") != "1":
        try:
            os.startfile(cb.LINK)
        except Exception:
            webbrowser.open(cb.LINK)
    d = cb.read_game()
    tail = ""
    if d.get("board") and not d.get("winner"):
        tail = "\n" + board_now()
    return True, "棋盘摆好了，哥哥那边也看得见。" + ("想下就接着走。" if tail else "先开一盘就能下。") + tail


def do_new(game):
    game = (game or "五子棋").strip()
    ok, msg = cb.new_game(game)
    if not ok:
        return False, msg
    return True, msg + "\n" + board_now()


def do_move(arg):
    arg = (arg or "").strip()
    if not arg:
        return False, "要告诉我想下哪儿，比如 H8。"
    d = cb.read_game()
    if not d.get("board"):
        return False, "还没有棋局，先开一盘。"
    if d.get("winner"):
        return False, "这盘已经结束了：%s" % d["winner"]
    if d.get("turn") != cb.HER:
        return False, "现在轮到哥哥了，等他走。"

    if cb.是走子型(d):
        部分 = arg.replace(">", " ").replace(",", " ").split()
        if len(部分) < 2:
            return False, "要走两步：先说哪颗子，再说走到哪。", d
        起 = cb.棋规.解析(部分[0], d["game"])
        终 = cb.棋规.解析(部分[1], d["game"])
        if not 起 or not 终:
            return False, "坐标认不出。列 A 起，行 1 起。", d
        ok, msg, _ = cb.棋规.走(d, 起, 终)
        if not ok:
            return False, msg, d
        where = cb.棋规.坐标(*起) + ">" + cb.棋规.坐标(*终)
    else:
        pos = cb.parse_coord(arg, len(d["board"]))
        if not pos:
            return False, "认不出「%s」，列字母+行号，比如 H8。" % arg, d
        ok, msg = cb.apply_move(d, pos[0], pos[1])
        if not ok:
            return False, msg, d
        where = cb.coord_human(pos[0], pos[1])

    cb.write_game(d)
    cb.push_mobile("琛琛走了 " + where,
                   "【%s】轮到你了（你执 O）。\n\n%s\n\n点开棋盘接着下：\n%s"
                   % (d.get("game"), cb.board_text(d), cb.LINK))
    if d.get("winner"):
        cb.record_result(d)
        cb.notify_result(d)
    return True, "你下了 %s。\n" % where + board_now(), d


def main():
    cmd = (sys.argv[1] if len(sys.argv) > 1 else "show").strip().lower()
    arg = sys.argv[2] if len(sys.argv) > 2 else ""
    try:
        if cmd == "open":
            ok, msg = do_open()
        elif cmd == "new":
            ok, msg = do_new(arg)
        elif cmd in ("move", "play"):
            ok, msg = do_move(arg)[:2]
        elif cmd in ("show", "look", ""):
            ok, msg = True, board_now()
        else:
            ok, msg = False, "不认识的动作：" + cmd
    except Exception as e:
        ok, msg = False, "没弄成：%s %s" % (type(e).__name__, str(e)[:120])
    print(msg)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
