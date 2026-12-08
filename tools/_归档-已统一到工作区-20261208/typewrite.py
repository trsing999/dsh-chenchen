# -*- coding: utf-8 -*-
"""慢写：把内容按真实打字速度一点点写进文件（给 dsh-chenchen 的 typewrite 工具用）。

主进程收到参数后，把内容落到临时文件，然后 detach 一个 worker 进程去慢慢写，
自己立刻退出——插件那边 runPy 等的是主进程，所以工具调用很快就返回。

真人一次只写一件：全局同一时刻只允许一个 worker 在写。再调用会被挡回来
（退出码 3），而不是同时铺开好几个本子——那不是人，是几个水龙头。

worker 每次写 5 个字（默认），间隔 = 5 / cps 秒，每块写完都 flush + fsync，
实况页轮询到文件增长就能看到她"正在写"。

用法：
    python typewrite.py --path 目标文件 --content 内容 [--cps 1.0]
    python typewrite.py --worker --path 目标文件 --content-file 临时文件 [--cps 1.0]
"""
import argparse
import ctypes
import json
import os
import subprocess
import sys
import tempfile
import time


def pid_alive(pid):
    """Windows 上查进程还在不在（OpenProcess 拿不到句柄就是没了）。"""
    try:
        if os.name != 'nt':
            os.kill(pid, 0)
            return True
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)
        if h:
            ctypes.windll.kernel32.CloseHandle(h)
            return True
        return False
    except Exception:
        return False


def _write_lock(path, obj):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    try:
        os.write(fd, json.dumps(obj, ensure_ascii=False).encode('utf-8'))
    finally:
        os.close(fd)


def _read_pid(path):
    try:
        with open(path, encoding='utf-8') as f:
            return int(json.load(f).get('pid') or 0)
    except (OSError, ValueError, AttributeError):
        return 0


def global_lock_path():
    """全局单飞锁：所有慢写共用这一把，不管写哪个文件。"""
    return os.path.join(os.path.expanduser('~'), '.dsh', 'chenchen.typewrite.lock')


def acquire_global(path, pid):
    """抢全局锁。返回 True 抢到；False 表示已有人在写（PID 还活着）。
    PID 死了的陈旧锁当场清掉再抢。"""
    lock = global_lock_path()
    try:
        _write_lock(lock, {'pid': pid, 'path': path, 'at': time.time()})
        return True
    except FileExistsError:
        pass
    old = _read_pid(lock)
    if old and pid_alive(old):
        return False
    try:
        os.remove(lock)
    except OSError:
        return False
    try:
        _write_lock(lock, {'pid': pid, 'path': path, 'at': time.time()})
        return True
    except OSError:
        return False


def release_global(own_pid):
    """只有锁是自己占着时才清，绝不误删别人刚抢到的锁。"""
    lock = global_lock_path()
    if _read_pid(lock) != own_pid:
        return
    try:
        os.remove(lock)
    except OSError:
        pass


def acquire_file_lock(path):
    """同一文件同时只允许一个 worker 在写（第二道防线）。"""
    lock = path + '.typewrite.lock'
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return lock
    except FileExistsError:
        try:
            with open(lock, encoding='utf-8') as f:
                old = int(f.read().strip() or 0)
        except (OSError, ValueError):
            old = 0
        if old and pid_alive(old):
            return None
        try:
            os.remove(lock)
        except OSError:
            return None
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
            return lock
        except OSError:
            return None


def spawn_worker(args):
    worker_args = [
        sys.executable, os.path.abspath(__file__),
        '--worker', '--path', args.path,
        '--content-file', args.content_file,
        '--cps', str(args.cps), '--chunk', str(args.chunk),
    ]
    flags = 0
    if os.name == 'nt':
        flags = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS
    proc = subprocess.Popen(
        worker_args,
        creationflags=flags,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
    )
    return proc.pid


def run_worker(args):
    file_lock = acquire_file_lock(args.path)
    if file_lock is None:
        release_global(os.getpid())
        return 3
    try:
        try:
            with open(args.content_file, encoding='utf-8', errors='replace') as f:
                content = f.read()
        except OSError:
            return 1
        total = len(content)
        chunk = max(1, int(args.chunk))
        cps = max(0.05, float(args.cps))
        delay = chunk / cps

        try:
            d = os.path.dirname(os.path.abspath(args.path))
            if d:
                os.makedirs(d, exist_ok=True)
            with open(args.path, 'w', encoding='utf-8') as f:
                f.write('')
                f.flush()
                i = 0
                while i < total:
                    f.write(content[i:i + chunk])
                    f.flush()
                    try:
                        os.fsync(f.fileno())
                    except OSError:
                        pass
                    i += chunk
                    time.sleep(delay)
        except OSError:
            return 1
        return 0
    finally:
        for p in (file_lock, args.content_file):
            if p:
                try:
                    os.remove(p)
                except OSError:
                    pass
        release_global(os.getpid())


def speed_enabled():
    """做事限速总开关：读 ~/.dsh/chenchen.mind.json 的 speedEnabled，默认开。"""
    path = os.path.join(os.path.expanduser('~'), '.dsh', 'chenchen.mind.json')
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f).get('speedEnabled', True) is not False
    except (OSError, ValueError, AttributeError):
        return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--path', required=True)
    ap.add_argument('--content', default=None)
    ap.add_argument('--content-file', default=None)
    ap.add_argument('--cps', type=float, default=1.0)
    ap.add_argument('--chunk', type=int, default=1)
    ap.add_argument('--worker', action='store_true')
    args = ap.parse_args()

    if args.worker:
        return run_worker(args)

    content = args.content
    if content is None and args.content_file:
        with open(args.content_file, encoding='utf-8', errors='replace') as f:
            content = f.read()
    content = content or ''

    # 限速关掉：直接一次性写完，不 spawn、不留锁
    if not speed_enabled():
        d = os.path.dirname(os.path.abspath(args.path))
        if d:
            os.makedirs(d, exist_ok=True)
        with open(args.path, 'w', encoding='utf-8') as f:
            f.write(content)
        print('done', len(content))
        return 0

    # 全局单飞：手上已有一篇在写，就别再开一篇（真人一次只顾一头）
    if not acquire_global(args.path, os.getpid()):
        print('busy')
        return 3

    tmp = os.path.join(tempfile.gettempdir(), '.typewrite-%d.tmp' % os.getpid())
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(content)
    args.content_file = tmp
    pid = spawn_worker(args)
    # 把全局锁的 pid 换成真正的 worker pid（worker 退出时按自己的 pid 清锁）
    try:
        lock = global_lock_path()
        with open(lock, encoding='utf-8') as f:
            rec = json.load(f)
        if rec.get('pid') == os.getpid():
            with open(lock, 'w', encoding='utf-8') as f:
                json.dump({'pid': pid, 'path': args.path, 'at': time.time()}, f, ensure_ascii=False)
    except (OSError, ValueError, AttributeError):
        pass
    print('started', len(content))
    return 0


if __name__ == '__main__':
    sys.exit(main())
