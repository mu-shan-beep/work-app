#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
可选的「初始建议」脚本 —— 不是事实来源。

工作台的正常用法是：在界面里自己建分组、自己加任务、自己定产出清单。
这个脚本只在你想省事时用一次：它扫一遍几个常用目录，给出一份候选任务清单。

    python3 seed.py            # 只打印建议，什么都不写
    python3 seed.py --write    # 把「tasks.json 里还没有的」补进去

--write 的铁律：只追加、不覆盖。
已有任务（哪怕是同 id）一个字都不动 —— 不动 status、不动 note、不动 next、不动 order。
想删任务请去界面里删，别在这里改。
"""

import os
import json
import time
import re
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
# 真实数据已迁到 data/；未显式指定 WB_DATA_DIR 时回退到源码同目录（兼容旧用法）。
DATA_BASE = os.path.abspath(os.environ.get("WB_DATA_DIR", BASE))
TASKS = os.path.join(DATA_BASE, "tasks.json")
TEMPLATES = os.path.join(DATA_BASE, "templates.json")

SKIP_DIRS = {".workbuddy", "versions", "output", "草稿", "node_modules", ".git", "__pycache__", "tmp"}
EXT_OK = {".docx", ".pptx", ".pdf", ".md", ".html", ".png", ".jpg", ".jpeg", ".mp3", ".mp4", ".zip", ".xlsx"}

D = "/Volumes/D"

LESSONS = [
    ("lesson-17", "17 长城", f"{D}/课件/课件制作/四年级/长城", "小学 · 语文 · 四年级", 2),
    ("lesson-20", "20 牛和鹅", f"{D}/课件/课件制作/四年级/牛和鹅", "小学 · 语文 · 四年级", 2),
    ("lesson-21", "21 一只窝囊的大老虎", f"{D}/课件/课件制作/四年级/一只窝囊的大老虎", "小学 · 语文 · 四年级", 2),
    ("lesson-23", "23 王戎不取道旁李", f"{D}/课件/课件制作/四年级/王戎不取道旁李", "小学 · 语文 · 四年级", 2),
    ("lesson-18", "18 颐和园", f"{D}/课件/课件制作/四年级/已发布/颐和园", "小学 · 语文 · 四年级", 2),
    ("lesson-19", "19 秦兵马俑", f"{D}/课件/课件制作/四年级/已发布/兵马俑", "小学 · 语文 · 四年级", 2),
]

ORDERS_DIR = f"{D}/副业项目文件/学习文件/微课/订单记录"

COMICS = [
    ("comic-shouzhu", "守株待兔", f"{D}/教学漫画/outputs/守株待兔单镜版", "六张独立分镜"),
    ("comic-hulaohu", "一只窝囊的大老虎", f"{D}/教学漫画/outputs/一只窝囊的大老虎", "九宫格漫画"),
]

STORIES = [
    ("story-bajin", "巴金", f"{D}/副业项目文件/人物故事/巴金", "人物故事"),
    ("story-qinyi", "秦怡", f"{D}/副业项目文件/人物故事/秦怡", "人物故事"),
    ("story-eleanor", "艾莉诺·格雷", f"{D}/副业项目文件/人物故事/艾莉诺·格雷", "人物故事"),
]

INTERACTIVES = [
    ("ia-yundong", "运动的描述", f"{D}/课件/课件制作/互动课件/运动的描述", "高中物理 · V9 教材同步版"),
    ("ia-mendel", "孟德尔分离定律", f"{D}/课件/高一下册", "高中生物"),
    ("ia-trig", "三角函数", f"{D}/课件/三角函数", "高中数学 · 3D 互动"),
    ("ia-fall", "自由落体", f"{D}/课件/交互课件/高一自由落体", "高中物理"),
]


def list_files(root):
    out = []
    if not os.path.isdir(root):
        return out
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in SKIP_DIRS and not d.startswith(".")]
        for f in fn:
            if f.startswith(".") or f.startswith("~$"):
                continue
            if os.path.splitext(f)[1].lower() in EXT_OK:
                out.append(os.path.join(dp, f))
    return out


def hours_in(name):
    got = set()
    if "两课时" in name or "二课时" in name:
        return {1, 2}
    if "第一课时" in name:
        got.add(1)
    if "第二课时" in name:
        got.add(2)
    return got


def match(files, out_def, hours):
    """返回命中文件列表与覆盖份数"""
    kws = out_def.get("kw") or []
    exts = out_def.get("ext") or []
    if not kws and not exts:
        return [], 0
    hits, covered = [], set()
    for p in files:
        b = os.path.basename(p)
        if exts and not any(b.lower().endswith(e) for e in exts):
            continue
        if kws and not any(k in b for k in kws):
            continue
        hits.append(p)
        covered |= hours_in(b)
    if not covered and hits:
        covered = {1}
    need = hours if out_def.get("per") == "hours" else 1
    return hits[:8], min(len(covered), need)


def build_lesson_outputs(tpl, path, hours):
    files = list_files(path)
    outputs = []
    for od in tpl["outputs"]:
        hits, got = match(files, od, hours)
        need = hours if od.get("per") == "hours" else 1
        outputs.append({
            "key": od["key"],
            "name": od["name"],
            "need": need,
            "got": got,
            "detect": True,
            "status": "done" if got >= need else ("doing" if got else "todo"),
            "files": hits,
            "note": "",
        })
    return outputs


def build_blank_outputs(tpl, path, preset=None):
    files = list_files(path)
    preset = preset or {}
    outputs = []
    for od in tpl["outputs"]:
        hits, got = match(files, od, 1)
        need = 1
        if preset.get(od["key"]):
            st = preset[od["key"]]
        elif hits:
            st = "done" if got >= need else "doing"
        else:
            st = "todo"
        outputs.append({
            "key": od["key"], "name": od["name"], "need": need, "got": got,
            "detect": bool(od.get("ext") or od.get("kw")),
            "status": st, "files": hits[:6], "note": "",
        })
    return outputs


def load_json(p, default=None):
    if os.path.exists(p):
        try:
            return json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return default


def suggest(tpls):
    """扫盘给出候选任务。这些只是候选，落不落盘由你说了算"""
    lanes = {l["id"]: l for l in tpls.get("lanes", [])}
    tasks = []

    if "lesson" in lanes:
        for tid, title, path, meta, hours in LESSONS:
            if not os.path.isdir(path):
                continue
            tasks.append(dict(id=tid, lane="lesson", title=title, meta=meta, path=path,
                              hours=hours, outputs=build_lesson_outputs(lanes["lesson"], path, hours),
                              next="", today=False))

    if "order" in lanes and os.path.isdir(ORDERS_DIR):
        for name in sorted(os.listdir(ORDERS_DIR)):
            d = os.path.join(ORDERS_DIR, name)
            if not os.path.isdir(d) or name.startswith(".") or name.startswith("00_"):
                continue
            done = "已交付" in name
            rejected = "退稿" in name
            clean = re.sub(r"^\d+_", "", name)
            clean = re.sub(r"_\d{2}:\d{2}_(已交付|退稿)$", "", clean)
            if done:
                preset = {k: "done" for k in ("req", "jxsj", "ppt", "accept", "pay")}
            elif rejected:
                preset = {"req": "done", "jxsj": "todo", "ppt": "todo",
                          "accept": "doing", "pay": "todo"}
            else:
                preset = {"req": "done"}
            tasks.append(dict(id="order-" + (re.sub(r"\D", "", name) or name), lane="order",
                              title=clean, meta="已退稿" if rejected else ("已交付" if done else "进行中"),
                              path=d, hours=1,
                              outputs=build_blank_outputs(lanes["order"], d, preset),
                              next="", today=False))

    if "comic" in lanes:
        for tid, title, path, meta in COMICS:
            if not os.path.isdir(path):
                continue
            preset = {"script": "done", "board": "done", "gen": "done",
                      "layout": "confirm" if "单镜" in path else "doing", "publish": "todo"}
            tasks.append(dict(id=tid, lane="comic", title=title, meta=meta, path=path, hours=1,
                              outputs=build_blank_outputs(lanes["comic"], path, preset),
                              next="", today=False))

    if "story" in lanes:
        for tid, title, path, meta in STORIES:
            if not os.path.isdir(path):
                continue
            preset = {"topic": "done", "copy": "doing"}
            tasks.append(dict(id=tid, lane="story", title=title, meta=meta, path=path, hours=1,
                              outputs=build_blank_outputs(lanes["story"], path, preset),
                              next="", today=False))

    if "interactive" in lanes:
        for tid, title, path, meta in INTERACTIVES:
            if not os.path.isdir(path):
                continue
            preset = {"design": "done", "build": "done", "check": "done",
                      "ship": "confirm" if "运动" in title else "doing"}
            tasks.append(dict(id=tid, lane="interactive", title=title, meta=meta, path=path, hours=1,
                              outputs=build_blank_outputs(lanes["interactive"], path, preset),
                              next="", today=False))

    return tasks


def show(lists, tpls, label):
    print(label)
    for l in tpls.get("lanes", []):
        mine = [t for t in lists if t["lane"] == l["id"]]
        if not mine:
            continue
        print("  %s（%d）" % (l["name"], len(mine)))
        for t in mine:
            print("     · %s" % t["title"])


def main():
    write = "--write" in sys.argv
    tpls = load_json(TEMPLATES, {"lanes": []})
    cand = suggest(tpls)
    old = load_json(TASKS, {"tasks": []})
    old_tasks = old.get("tasks", [])
    known = {t["id"] for t in old_tasks}
    fresh = [t for t in cand if t["id"] not in known]

    if not write:
        show(cand, tpls, "扫到什么（只是建议，没有写入任何东西）：")
        print("")
        print("其中 %d 个 tasks.json 里还没有。" % len(fresh))
        print("要补进去就加 --write：python3 seed.py --write")
        print("不过更推荐直接在界面里点「＋ 新建任务」自己录。")
        return

    if fresh:
        merged = old_tasks + fresh          # 只追加，已有任务原样保留
        json.dump({"updated": old.get("updated") or time.strftime("%Y-%m-%d %H:%M"),
                   "tasks": merged},
                  open(TASKS, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        print("补进 %d 个新任务，原有的 %d 个一个字没动。" % (len(fresh), len(old_tasks)))
        for t in fresh:
            print("  + %s" % t["title"])
    else:
        print("没有需要补的，tasks.json 保持原样（%d 个任务）。" % len(old_tasks))


if __name__ == "__main__":
    main()
