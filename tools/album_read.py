#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""只读相册库：给「世界」面板的列表面和单张原图。

用法：
  python album_read.py list  <相册.sqlite>
  python album_read.py blob  <相册.sqlite> <照片 id>

约定：
  - 全程 mode=ro，一个字节都不写库；
  - list 不吐 BLOB（只给描述、标签、尺寸），原图走 blob 单独取；
  - 库不存在、表不在、id 找不到，都安静地给空结果，由后端翻成「还没存过」。
"""
import base64
import json
import os
import sqlite3
import sys


def connect(db):
    if not os.path.isfile(db):
        return None
    try:
        return sqlite3.connect("file:%s?mode=ro" % db.replace("\\", "/"), uri=True)
    except Exception:
        return None


def do_list(con):
    try:
        rows = con.execute(
            "select id, savedAt, ref, description, tags from photos order by savedAt desc limit 200"
        ).fetchall()
    except Exception:
        return []
    out = []
    for photo_id, saved_at, ref, description, tags in rows:
        meta = {}
        try:
            meta = json.loads(ref or "{}")
        except Exception:
            pass
        names = []
        if isinstance(tags, str):
            try:
                parsed = json.loads(tags)
                if isinstance(parsed, list):
                    names = [str(x) for x in parsed]
            except Exception:
                names = [t.strip() for t in tags.strip("[]").split(",") if t.strip()]
        elif isinstance(tags, (list, tuple)):
            names = [str(x) for x in tags]
        name = str(meta.get("name") or "")
        media = str(meta.get("mediaType") or "image/webp")
        out.append({
            "id": str(photo_id),
            "name": name,
            "savedAt": str(saved_at or ""),
            "description": str(description or ""),
            "tags": names[:12],
            "width": int(meta.get("width") or 0),
            "height": int(meta.get("height") or 0),
            "bytes": int(meta.get("bytes") or 0),
            "mime": media if media.startswith("image/") else "image/webp",
        })
    return out


def do_blob(con, photo_id):
    try:
        row = con.execute("select data, ref from photos where id=? limit 1", (photo_id,)).fetchone()
    except Exception:
        return None
    if not row or not row[0]:
        return None
    meta = {}
    try:
        meta = json.loads(row[1] or "{}")
    except Exception:
        pass
    media = str(meta.get("mediaType") or "image/webp")
    if not media.startswith("image/"):
        media = "image/webp"
    return {"mime": media, "base64": base64.b64encode(row[0]).decode("ascii")}


def main():
    if len(sys.argv) < 3:
        sys.stdout.write("[]\n")
        return
    mode, db = sys.argv[1], sys.argv[2]
    con = connect(db)
    if not con:
        sys.stdout.write("[]\n" if mode == "list" else "\n")
        return
    try:
        if mode == "list":
            sys.stdout.write(json.dumps(do_list(con), ensure_ascii=False) + "\n")
        elif mode == "blob" and len(sys.argv) >= 4:
            result = do_blob(con, sys.argv[3])
            sys.stdout.write(json.dumps(result or {}, ensure_ascii=False) + "\n")
        else:
            sys.stdout.write("[]\n")
    finally:
        con.close()


if __name__ == "__main__":
    main()
