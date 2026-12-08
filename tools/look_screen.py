"""给她看一眼屏幕：截屏存进她的房间。

用法：python look_screen.py
产物：<world>/room/屏幕.jpg（下采样到长边 1280、JPEG 78，兼顾清晰与体积）
"""

import os
import sys
import time

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 宿舍公共区：主人的屏幕是公用的，住哪间房看到的是同一块
DORM = os.environ.get("CHENCHEN_DORM") or os.path.join(os.path.expanduser("~"), ".dsh", "dorm")
OUT = os.path.join(DORM, "屏幕.jpg")
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "logs", "look_screen.log")


def log(msg):
    line = time.strftime("%H:%M:%S ") + msg
    print(line, flush=True)
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def _blur(img):
    """DSH 那扇窗先糊掉再给她看：那边是我们聊的东西，不该跟着截图出去。"""
    try:
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        ws_tools = os.path.join(root, "tools")
        if ws_tools not in sys.path:
            sys.path.insert(0, ws_tools)
        from screen_blur import blur_dsh

        return blur_dsh(img)
    except Exception:
        # 糊不了就照旧给整张，别因为这一步把「看屏幕」弄坏
        return img


def capture():
    from PIL import ImageGrab

    img = ImageGrab.grab(all_screens=True)
    img = _blur(img)
    w, h = img.size
    longest = max(w, h)
    if longest > 1280:
        scale = 1280 / longest
        img = img.resize((int(w * scale), int(h * scale)))
    os.makedirs(DORM, exist_ok=True)
    tmp = OUT + ".tmp.jpg"
    img.convert("RGB").save(tmp, "JPEG", quality=78, optimize=True)
    os.replace(tmp, OUT)
    size = os.path.getsize(OUT)
    log("captured %dx%d -> %s (%d KB)" % (img.size[0], img.size[1], OUT, size // 1024))
    return OUT, size


if __name__ == "__main__":
    path, size = capture()
    print("OK", path, size)
