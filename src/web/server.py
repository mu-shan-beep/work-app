#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
个人工作台 · 本地服务

只监听 127.0.0.1，仅本机可访问。负责：
  - 提供界面
  - 读写 tasks.json（点一下状态就落盘）
  - 打开本地文件 / 在访达中定位
  - 按文件重新检测产出份数

启动：python3 server.py    或双击 启动工作台.command
"""

import os
import sys
import json
import time
import hashlib
import re
import subprocess
import webbrowser
import threading
import uuid
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_BASE = os.path.abspath(os.environ.get("WB_DATA_DIR", BASE))


def resolve_web_base():
    """界面资源目录。默认由 App 显式把 WB_WEB_DIR 指到包内 Resources/，构成自包含黑盒；
    若 WB_WEB_DIR 指向外部源码目录，则改用外部（改界面免重新打包）。

    顺序为 WB_WEB_DIR（显式指定）→ 数据目录（本机即 data/）→ 程序自身目录
    （打包后的包内快照）。只有目录里确实存在 app.html 才算数。
    """
    for cand in (os.environ.get("WB_WEB_DIR"), DATA_BASE, BASE):
        if not cand:
            continue
        cand = os.path.abspath(cand)
        if os.path.isfile(os.path.join(cand, "app.html")):
            return cand
    return BASE


WEB_BASE = resolve_web_base()
WEB_FILES = ("app.html", "workbench.js", "workbench.css", "studio.css", "shortcuts.js",
             "native_folder_picker.js", "tokens.css", "design-system.css", "atelier.css")
TASKS = os.path.join(DATA_BASE, "tasks.json")
TEMPLATES = os.path.join(DATA_BASE, "templates.json")
LIFE = os.path.join(DATA_BASE, "life.json")
APP = os.path.join(WEB_BASE, "app.html")
PORT = int(os.environ.get("WB_PORT", "8765"))


def web_stamp():
    """界面指纹：任一端文件改动都会变，用于前端判断要不要自动刷新。"""
    h = hashlib.sha1()
    for name in WEB_FILES:
        try:
            st = os.stat(os.path.join(WEB_BASE, name))
            h.update(("%s:%d:%d|" % (name, st.st_mtime_ns, st.st_size)).encode())
        except OSError:
            h.update((name + ":-|").encode())
    return h.hexdigest()[:12]


def web_info():
    """bundled 为真表示界面取自打包快照（文件不会变），前端据此停掉轮询。"""
    return {
        "base": WEB_BASE,
        "external": WEB_BASE != BASE,
        "bundled": WEB_BASE == BASE and bool(getattr(sys, "frozen", False) or hasattr(sys, "_MEIPASS")),
        "stamp": web_stamp(),
    }


def web_path(name):
    """取界面资源实际路径：外部目录有就用外部的，否则回退包内副本。"""
    fp = os.path.join(WEB_BASE, name)
    return fp if os.path.isfile(fp) else os.path.join(BASE, name)

SKIP_DIRS = {".workbuddy", "versions", "output", "草稿", "node_modules", ".git", "__pycache__", "tmp"}
EXT_OK = {".docx", ".pptx", ".pdf", ".md", ".html", ".png", ".jpg", ".jpeg", ".mp3", ".mp4", ".zip", ".xlsx"}


def read(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# ── 数据备份 ──────────────────────────────────────────────────────────────
# 三份 JSON 是唯一事实来源，备份必须原样带上 _trash / _archive / _history，
# 否则回收站、换组归档与结期历史都会在一次导入后静默丢失。
BACKUP_FORMAT = "workbench-backup"
BACKUP_VERSION = 1


def backup_doc():
    return {
        "format": BACKUP_FORMAT,
        "version": BACKUP_VERSION,
        "exportedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "tasks": read(TASKS, {"tasks": []}),
        "templates": read(TEMPLATES, {"lanes": []}),
        "life": read(LIFE, {"items": []}),
    }


def backup_summary(doc):
    tasks = (doc.get("tasks") or {}).get("tasks") or []
    outputs = sum(len(x.get("outputs") or []) for x in tasks if isinstance(x, dict))
    return {
        "tasks": len(tasks),
        "outputs": outputs,
        "life": len((doc.get("life") or {}).get("items") or []),
        "lanes": len((doc.get("templates") or {}).get("lanes") or []),
        "presets": len((doc.get("templates") or {}).get("presets") or []),
        "trash": (len((doc.get("tasks") or {}).get("_trash") or [])
                  + len((doc.get("life") or {}).get("_trash") or [])),
    }


def validate_backup(doc):
    """导入前校验：宁可拒绝，也不要让半份垃圾数据覆盖三份真实文件。"""
    if not isinstance(doc, dict):
        return "文件内容不是有效的备份对象"
    if doc.get("format") != BACKUP_FORMAT:
        return "所选文件不是工作台备份"
    try:
        version = int(doc.get("version") or 0)
    except (TypeError, ValueError):
        version = 0
    if version != BACKUP_VERSION:
        return "备份版本不兼容（当前支持 v%d）" % BACKUP_VERSION
    for key, field, label in (("tasks", "tasks", "任务"),
                              ("templates", "lanes", "分组"),
                              ("life", "items", "生活记录")):
        part = doc.get(key)
        if not isinstance(part, dict) or not isinstance(part.get(field), list):
            return "备份缺少%s数据或格式不正确" % label
    for t in doc["tasks"]["tasks"]:
        if not isinstance(t, dict) or not t.get("id") or not isinstance(t.get("outputs") or [], list):
            return "备份中的任务数据不完整"
    for lane in doc["templates"]["lanes"]:
        if not isinstance(lane, dict) or not lane.get("id"):
            return "备份中的分组数据不完整"
    return None


def restore_backup(doc):
    """整体覆盖：先备好三份 tmp，再依次原子替换；中途失败按字节快照回滚。"""
    payloads = {TASKS: doc["tasks"], TEMPLATES: doc["templates"], LIFE: doc["life"]}
    snapshots = {}
    for path in payloads:
        try:
            with open(path, "rb") as f:
                snapshots[path] = f.read()
        except OSError:
            snapshots[path] = None
    staged = {}
    try:
        for path, data in payloads.items():
            tmp = path + ".restore.tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            staged[path] = tmp
        for path, tmp in staged.items():
            os.replace(tmp, path)
    except Exception:
        # 逐个 payload 路径清理，不能只清 staged：写入中途抛错时，
        # 出问题的那个 tmp 已创建但还没登记进 staged，会留下半截文件。
        for path in payloads:
            try:
                os.unlink(path + ".restore.tmp")
            except OSError:
                pass
        for path, raw in snapshots.items():
            try:
                if raw is None:
                    os.unlink(path)
                else:
                    with open(path, "wb") as f:
                        f.write(raw)
            except OSError:
                pass
        raise


FOLDER_PICKER_LOCK = threading.Lock()
DATA_LOCK = threading.RLock()


def choose_native_folder(start=""):
    """调用系统文件夹选择器；取消返回 None，不写入任何数据。"""
    if sys.platform != "darwin":
        raise RuntimeError("当前系统暂不支持原生文件夹选择器")
    initial = os.path.realpath(os.path.expanduser(start or "~"))
    if not os.path.isdir(initial):
        initial = os.path.expanduser("~")
    result = subprocess.run(
        ["/usr/bin/osascript", "-l", "JavaScript",
         web_path("native_folder_picker.js"), initial],
        capture_output=True, text=True, timeout=600,
    )
    if result.returncode:
        raise RuntimeError("系统文件夹选择器未能打开，请重新尝试")
    selected = result.stdout.strip()
    if not selected:
        return None
    selected = os.path.realpath(selected)
    if not os.path.isdir(selected):
        raise RuntimeError("选中的文件夹已不存在，请重新选择")
    return selected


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


def calc_streak(logs):
    """当前连续天数：今天没打就从昨天往前数"""
    if not logs:
        return 0
    s = set(logs)
    d = date.today()
    if d.isoformat() not in s:
        d = d - timedelta(days=1)
    n = 0
    while d.isoformat() in s:
        n += 1
        d = d - timedelta(days=1)
    return n


def calc_best(logs):
    """历史最长连续"""
    if not logs:
        return 0
    ds = sorted({date.fromisoformat(x) for x in logs})
    best = run = 1
    for prev, cur in zip(ds, ds[1:]):
        run = run + 1 if (cur - prev).days == 1 else 1
        best = max(best, run)
    return best


def decorate_life(items):
    """补上 streak / best / 今天是否已打，供前端直接用"""
    today = date.today().isoformat()
    out = []
    for it in items:
        it = dict(it)
        if it.get("kind") == "habit":
            logs = it.get("logs") or []
            it["streak"] = calc_streak(logs)
            it["best"] = max(it.get("best") or 0, calc_best(logs))
            it["doneToday"] = today in logs
            it["last"] = logs[-1] if logs else ""
        out.append(it)
    return out


def inside(path, root):
    return path == root or path.startswith(root + os.sep)


def new_id(prefix):
    """够用的唯一 id：前缀 + 毫秒时间戳"""
    return "%s%s" % (prefix, uuid.uuid4().hex[:16])


def normalize_task(task):
    """老数据补齐产出契约，只补缺失字段，不覆盖人工录入的状态与份数。

    source 默认按文件识别；per 未存时按「需求份数是否等于课时」推断：
    相等说明当初是按课时生成的（如 2 课时需要 2 份逐字稿），否则按固定 1 份。
    """
    hours = task.get("hours") or 1
    for o in task.get("outputs") or []:
        o.setdefault("source", "file")
        if "per" not in o:
            try:
                same = int(hours) > 1 and int(o.get("need") or 1) == int(hours)
            except (TypeError, ValueError):
                same = False
            o["per"] = "hours" if same else 1
    return task


def norm_outputs(raw):
    """把界面传来的一串产出定义整理成模板格式。key 沿用旧的，新项自动生成。
    产出项的顺序 = 用户排的顺序，不重排"""
    out = []
    for i, o in enumerate(raw or []):
        name = (o.get("name") or "").strip()
        if not name:
            continue
        per = o.get("per")
        per = "hours" if per in ("hours", "h", "课时") else 1
        key = (o.get("key") or "").strip()
        if not key:
            key = "k%s_%d" % (int(time.time() * 1000) % 1000000, i)
        def _list(v):
            if isinstance(v, str):
                v = v.replace("，", ",").split(",")
            return [str(x).strip().lower() for x in (v or []) if str(x).strip()]
        if "detect" in o and o.get("detect") is not None:
            # 界面里只有一个「认文件」输入框：.docx 这类算扩展名，其余算关键词
            toks = _list(o.get("detect"))
            ext = [t for t in toks if t.startswith(".")]
            kw = [t for t in toks if not t.startswith(".")]
        else:
            ext = _list(o.get("ext"))
            kw = _list(o.get("kw"))
        source = "online" if o.get("source") == "online" else "file"
        out.append({
            "key": key, "name": name, "per": per,
            "ext": [] if source == "online" else ext,
            "kw": [] if source == "online" else kw,
            "source": source,
        })
    return out


REPEATS = ("once", "weekly", "monthly", "ongoing")


def norm_repeat(v):
    return v if v in REPEATS else "once"


def norm_preset(raw):
    """把一条任务模板整理成存储格式。outputs 为空表示沿用所属分组的默认清单。"""
    if not isinstance(raw, dict):
        return None
    name = (raw.get("name") or "").strip()
    if not name:
        return None
    try:
        hours = max(1, min(12, int(raw.get("hours") or 1)))
    except Exception:
        hours = 1
    outs = raw.get("outputs")
    outs = norm_outputs(outs) if isinstance(outs, list) else []
    return {
        "id": (raw.get("id") or "").strip() or new_id("p"),
        "name": name[:24],
        "lane": (raw.get("lane") or "").strip(),
        "hours": hours,
        "next": (raw.get("next") or "").strip()[:200],
        "meta": (raw.get("meta") or "").strip()[:80],
        "repeat": norm_repeat(raw.get("repeat")),
        "outputs": outs or None,
    }


def make_task(lane, preset, title, hours, path, parent, next_text, meta, custom_outputs=None, repeat=None):
    """按分组模板（可被任务模板覆盖）生成一条任务，不写盘。
    custom_outputs 非 None 时用它当这次的产出清单，优先于模板与分组默认。"""
    eff = lane
    if custom_outputs is not None:
        eff = dict(lane)
        eff["outputs"] = custom_outputs
    elif preset and preset.get("outputs"):
        eff = dict(lane)
        eff["outputs"] = preset["outputs"]
    if not path and parent:
        # 关联的文件夹就是这一课的文件所在目录，不再按任务名往下找同名子文件夹
        path = os.path.normpath(parent)
    task = {
        "id": new_id("t"), "lane": lane["id"], "title": title[:40],
        "hours": hours, "meta": (meta or "").strip()[:80], "path": path, "today": False,
        "repeat": norm_repeat(repeat or (preset or {}).get("repeat")),
        "next": (next_text or "").strip()[:200], "order": -1,
        "touched": time.strftime("%Y-%m-%d %H:%M"),
        "outputs": build_outputs(eff, {"hours": hours, "_archive": {}}),
    }
    if not task["meta"]:
        holder = os.path.dirname(path.rstrip("/")) if path else (parent.rstrip("/") if parent else "")
        part = os.path.basename(holder) if holder else ""
        seg = [x for x in [part, ("%d 课时" % hours if hours > 1 else "")] if x]
        task["meta"] = " · ".join(seg)
    if path and os.path.isdir(path):
        rescan_task(task, eff)
    return task


def lane_sort_key(l):
    return l.get("order", 0)


def archive_outputs(task):
    """把当前产出清单归档到 _archive（按 key 保存），换归类时用来还原状态。
    got 取最大值：换到需求份数更少的分组时会被裁小，来回切不能越切越少"""
    arch = dict(task.get("_archive") or {})
    for o in task.get("outputs") or []:
        k = o.get("key")
        prev = arch.get(k) or {}
        arch[k] = {
            "got": max(int(prev.get("got") or 0), int(o.get("got") or 0)),
            "status": o.get("status") or "todo",
            "files": o.get("files") or prev.get("files") or [],
            "note": o.get("note") or prev.get("note") or "",
        }
    task["_archive"] = arch


def match_rule(od):
    """这一项怎么认文件：自己填了关键词或后缀就照填的来；没填就按产出名称认。
    名称里带斜杠/逗号（如「配图 / 音频」）的不自动认，交给她自己写规则。"""
    kws = [k for k in (od.get("kw") or []) if k]
    exts = [e for e in (od.get("ext") or []) if e]
    if not kws and not exts:
        name = (od.get("name") or "").strip()
        if name and not any(c in name for c in " /／、,+＋"):
            kws = [name.lower()]
            # 「课件ppt」「课件 PPT」这类名字，去掉尾巴上的英文再认一次
            bare = re.sub(r"[A-Za-z0-9]+$", "", name).strip(" -_·")
            if len(bare) >= 2 and bare != name:
                kws.append(bare.lower())
    return kws, exts


def build_outputs(lane_tpl, task):
    """按泳道模板重建产出清单。同名 key 复用旧状态，来回换归类不丢打过的勾"""
    hours = task.get("hours") or 1
    arch = task.get("_archive") or {}
    old = {o.get("key"): o for o in (task.get("outputs") or [])}
    out = []
    for od in lane_tpl.get("outputs") or []:
        per = od.get("per", 1)
        need = hours if per == "hours" else int(per or 1)
        po = old.get(od["key"]) or {}
        pa = arch.get(od["key"]) or {}
        got = max(int(po.get("got") or 0), int(pa.get("got") or 0))
        out.append({
            "key": od["key"],
            "name": od["name"],
            "need": need,
            "per": per,
            "got": min(got, need),
            "kw": [k for k in (od.get("kw") or []) if k],
            "ext": [e for e in (od.get("ext") or []) if e],
            "source": "online" if od.get("source") == "online" else "file",
            "detect": bool(any(match_rule(od))) if od.get("source") != "online" else False,
            "status": po.get("status") or pa.get("status") or "todo",
            "files": po.get("files") or pa.get("files") or [],
            "note": po.get("note") or pa.get("note") or "",
        })
    return out


def rescan_task(task, tpl=None):
    """按文件重新统计某任务的产出份数，返回是否有变化。
    认文件规则跟着这一单自己的产出项走；老数据没存规则的，回退到分组/模板的定义"""
    if not os.path.isdir(task.get("path") or ""):
        return False
    files = list_files(task["path"])
    defs = {od.get("key"): od for od in ((tpl or {}).get("outputs") or [])}
    changed = False
    for out in task["outputs"]:
        # 线上成果不落盘：份数由本人登记，扫盘不得覆盖
        if out.get("source") == "online":
            continue
        rule = {"name": out.get("name"), "kw": out.get("kw"), "ext": out.get("ext")}
        if not (rule["kw"] or rule["ext"]):
            base = defs.get(out.get("key")) or {}
            rule = {"name": out.get("name"), "kw": base.get("kw"), "ext": base.get("ext")}
        kws, exts = match_rule(rule)
        if not kws and not exts:
            continue
        hits, covered = [], set()
        for p in files:
            b = os.path.basename(p)
            bl = b.lower()
            if exts and not any(bl.endswith(e) for e in exts):
                continue
            if kws and not any(k in bl for k in kws):
                continue
            hits.append(p)
            covered |= hours_in(b)
        if not covered and hits:
            covered = {1}
        got = min(len(covered), out["need"]) if out["need"] > 1 else min(len(hits), 1)
        if got != out["got"] or hits[:8] != out["files"]:
            out["got"] = got
            out["files"] = hits[:8]
            changed = True
        if got >= out["need"] and out["status"] == "todo":
            out["status"] = "done"
            changed = True
    return changed


class Handler(BaseHTTPRequestHandler):
    server_version = "Workbench/1.0"

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        p = urlparse(self.path).path
        if p in ("/", "/index.html"):
            try:
                with open(APP, encoding="utf-8") as f:
                    return self._send(200, f.read(), "text/html; charset=utf-8")
            except Exception as e:
                return self._send(500, {"error": str(e)})
        if p == "/api/state":
            life = read(LIFE, {"items": []})
            life["items"] = decorate_life(life.get("items", []))
            state = read(TASKS, {"tasks": []})
            # 读时归一：老数据没有 source/per 的按课时推断，只作用于下发给界面的副本
            for t in state.get("tasks") or []:
                normalize_task(t)
            # 回收站：把两份数据里的软删除记录合成一份列表，供配置页查看与恢复
            trash = []
            for path, scope in ((TASKS, "任务"), (LIFE, "生活")):
                doc = read(path, {})
                for e in doc.get("_trash") or []:
                    item = e.get("item") or {}
                    kind = e.get("kind") or ("life" if scope == "生活" else "task")
                    trash.append({
                        "id": e.get("id"), "kind": kind, "taskId": e.get("taskId"),
                        "title": item.get("title") or item.get("name") or "（未命名）",
                        "scope": "产出项" if kind == "output" else scope,
                        "deletedAt": e.get("deletedAt") or "",
                    })
            trash.sort(key=lambda x: x["deletedAt"], reverse=True)
            return self._send(200, {
                "templates": read(TEMPLATES, {"lanes": []}),
                "state": state,
                "life": life,
                "trash": trash,
                "features": {"nativeFolderPicker": sys.platform == "darwin"},
                "web": web_info(),
            })
        if p == "/api/webinfo":
            return self._send(200, web_info())
        if p == "/api/backup/export":
            return self._send(200, backup_doc())
        if p == "/favicon.ico":
            return self._send(204, b"")
        if p == "/api/browse":
            q = parse_qs(urlparse(self.path).query)
            target = (q.get("path", [""])[0] or os.path.expanduser("~")).strip()
            target = os.path.realpath(os.path.expanduser(target))
            home = os.path.realpath(os.path.expanduser("~"))
            roots = [home, "/Volumes"]
            if not any(inside(target, r) for r in roots):
                return self._send(403, {"error": "只能浏览本机个人目录"})
            if not os.path.isdir(target):
                return self._send(404, {"error": "目录不存在", "path": target})
            dirs = []
            try:
                for name in sorted(os.listdir(target)):
                    if name.startswith("."):
                        continue
                    fp = os.path.join(target, name)
                    if os.path.isdir(fp):
                        dirs.append({"name": name, "path": fp})
            except Exception as e:
                return self._send(500, {"error": str(e)})
            parent = os.path.dirname(target)
            if not any(inside(parent, r) for r in roots):
                parent = None
            jumps = []
            for label, jp in (("个人目录", home), ("桌面", home + "/Desktop"),
                              ("文稿", home + "/Documents"), ("下载", home + "/Downloads"),
                              ("Volumes", "/Volumes"), ("D 盘", "/Volumes/D")):
                if os.path.isdir(jp):
                    jumps.append({"name": label, "path": jp})
            return self._send(200, {"path": target, "parent": parent, "dirs": dirs,
                                    "home": home, "jumps": jumps})
        # 静态文件：只允许 WEB_BASE 目录内的文件
        rel = p.lstrip("/")
        if rel and ".." not in rel:
            fp = os.path.normpath(os.path.join(WEB_BASE, rel))
            if fp.startswith(WEB_BASE + os.sep) and os.path.isfile(fp):
                ctype = {
                    ".html": "text/html; charset=utf-8",
                    ".css": "text/css; charset=utf-8",
                    ".js": "application/javascript; charset=utf-8",
                    ".json": "application/json; charset=utf-8",
                    ".svg": "image/svg+xml",
                    ".png": "image/png",
                    ".jpg": "image/jpeg",
                    ".jpeg": "image/jpeg",
                    ".webp": "image/webp",
                    ".woff2": "font/woff2",
                }.get(os.path.splitext(fp)[1].lower(), "application/octet-stream")
                with open(fp, "rb") as f:
                    return self._send(200, f.read(), ctype)
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        if urlparse(self.path).path == "/api/pick-folder":
            return self._post()
        with DATA_LOCK:
            return self._post()

    def _post(self):
        p = urlparse(self.path).path
        body = self._body()

        if p == "/api/pick-folder":
            origin = self.headers.get("Origin")
            if origin and urlparse(origin).netloc not in (self.headers.get("Host"),):
                return self._send(403, {"error": "请在本机工作台中选择文件夹"})
            if not FOLDER_PICKER_LOCK.acquire(blocking=False):
                return self._send(409, {"error": "文件夹选择窗口已经打开"})
            try:
                selected = choose_native_folder(body.get("start") or "")
                return self._send(200, {"cancelled": selected is None, "path": selected})
            except (RuntimeError, subprocess.TimeoutExpired) as e:
                return self._send(500, {"error": str(e) if isinstance(e, RuntimeError) else "选择超时，请重新打开文件夹选择窗口"})
            finally:
                FOLDER_PICKER_LOCK.release()

        if p in ("/api/record/remove", "/api/record/restore"):
            kind = body.get("kind")
            if kind not in ("task", "life", "output"):
                return self._send(400, {"error": "记录类型无效"})
            path = LIFE if kind == "life" else TASKS
            doc = read(path, {})
            collection = doc.setdefault("items" if kind == "life" else "tasks", [])
            records = collection
            if kind == "output":
                parent = next((t for t in collection if t["id"] == body.get("taskId")), None)
                if not parent:
                    return self._send(404, {"error": "任务不存在"})
                records = parent.setdefault("outputs", [])
            trash = doc.setdefault("_trash", [])
            key = "key" if kind == "output" else "id"
            if p.endswith("remove"):
                index = next((i for i, x in enumerate(records) if x[key] == body.get("id")), None)
                if index is None:
                    return self._send(404, {"error": "记录不存在"})
                entry = {"id": uuid.uuid4().hex, "kind": kind, "taskId": body.get("taskId"),
                         "index": index, "item": records.pop(index), "deletedAt": time.strftime("%Y-%m-%d %H:%M")}
                trash.append(entry)
                write(path, doc)
                return self._send(200, {"ok": True, "trashId": entry["id"]})
            entry = next((x for x in trash if x["id"] == body.get("trashId") and x["kind"] == kind), None)
            if not entry:
                return self._send(404, {"error": "找不到可恢复记录"})
            if any(x[key] == entry["item"][key] for x in records):
                return self._send(409, {"error": "记录已经存在"})
            if kind == "output" and entry.get("taskId") != body.get("taskId"):
                return self._send(400, {"error": "任务不匹配"})
            records.insert(min(entry["index"], len(records)), entry["item"])
            trash.remove(entry)
            write(path, doc)
            return self._send(200, {"ok": True})

        if p == "/api/output":
            st = read(TASKS, {"tasks": []})
            for t in st["tasks"]:
                if t["id"] != body.get("taskId"):
                    continue
                for o in t["outputs"]:
                    if o["key"] != body.get("key"):
                        continue
                    if "status" in body:
                        o["status"] = body["status"]
                    if "note" in body:
                        o["note"] = str(body["note"])
                    if "name" in body and str(body["name"]).strip():
                        o["name"] = str(body["name"]).strip()[:40]
                    if "need" in body:
                        try:
                            o["need"] = max(1, min(100, int(body["need"])))
                        except (TypeError, ValueError):
                            return self._send(400, {"error": "份数应为正整数"})
                    if "source" in body:
                        o["source"] = "online" if body["source"] == "online" else "file"
                    if "got" in body:
                        try:
                            g = max(0, min(int(o["need"]), int(body["got"])))
                        except (TypeError, ValueError):
                            return self._send(400, {"error": "完成份数应为非负整数"})
                        o["got"] = g
                        # 线上成果登记到需求份数时自动置为完成；回退份数则退回进行中
                        if o["source"] == "online":
                            if g >= int(o["need"]) and o["status"] == "todo":
                                o["status"] = "done"
                            elif g < int(o["need"]) and o["status"] == "done":
                                o["status"] = "doing"

                    t["touched"] = time.strftime("%Y-%m-%d %H:%M")
                    write(TASKS, st)
                    return self._send(200, {"ok": True, "output": o})
            return self._send(404, {"error": "task or output not found"})

        if p == "/api/task":
            st = read(TASKS, {"tasks": []})
            lanes = {l["id"]: l for l in read(TEMPLATES, {"lanes": []})["lanes"]}
            for t in st["tasks"]:
                if t["id"] != body.get("taskId"):
                    continue
                normalize_task(t)
                for k in ("next", "today", "meta", "title", "path", "repeat"):
                    if k in body:
                        t[k] = norm_repeat(body[k]) if k == "repeat" else body[k]
                # 课时数改了：按新课时重建产出，同名 key 复用已打的状态
                nh = body.get("hours")
                if nh not in (None, ""):
                    try:
                        nh = max(1, min(12, int(nh)))
                    except Exception:
                        nh = None
                    if nh and nh != t.get("hours"):
                        # 产出清单由使用者或模板录入：课时变化只缩放标记为按课时的项。
                        # 存量数据没有 per 字段时保持原清单，绝不用分组定义重建。
                        t["hours"] = nh
                        for o in t.get("outputs") or []:
                            if o.get("per") == "hours":
                                o["need"] = nh
                                o["got"] = min(int(o.get("got") or 0), nh)
                # 换归类：只改归属，产出清单由使用者掌控，不重套分组定义；旧状态进归档
                nl = body.get("lane")
                if nl and nl != t.get("lane"):
                    tpl = lanes.get(nl)
                    if not tpl or tpl.get("kind") != "work":
                        return self._send(400, {"error": "目标分组不可放置"})
                    archive_outputs(t)
                    t["lane"] = nl
                    # 刚移入的排到该分组最前，避免落在卡片第 7 位而看不见
                    t["order"] = -1
                # 看板拖拽：整件事的产出一起改状态
                allst = body.get("allStatus")
                if allst in ("todo", "doing", "confirm", "done"):
                    for o in t.get("outputs") or []:
                        o["status"] = allst
                # 编辑表单整份提交产出定义：按 key 合并，人工状态/份数/文件/备注一律保留。
                # 只改这一单自己录入的结构与规则，不引入分组默认清单。
                defs = body.get("outputDefs")
                if isinstance(defs, list):
                    defs = norm_outputs(defs)
                    hours_now = t.get("hours") or 1
                    old = {o.get("key"): o for o in (t.get("outputs") or [])}
                    arch = t.get("_archive") or {}
                    merged = []
                    for od in defs:
                        per = od.get("per", 1)
                        need = hours_now if per == "hours" else int(per or 1)
                        po = old.get(od["key"]) or {}
                        pa = arch.get(od["key"]) or {}
                        got = min(max(int(po.get("got") or 0), int(pa.get("got") or 0)), need)
                        kws, exts = match_rule(od)
                        merged.append({
                            "key": od["key"], "name": od["name"], "need": need,
                            "per": per, "got": got,
                            "kw": od.get("kw") or [], "ext": od.get("ext") or [],
                            "source": od.get("source") or "file",
                            "detect": bool(any((kws, exts))) if od.get("source") != "online" else False,
                            "status": po.get("status") or pa.get("status") or "todo",
                            "files": po.get("files") or pa.get("files") or [],
                            "note": po.get("note") or pa.get("note") or "",
                        })
                    # 在表单里删掉的行进回收站，仍可恢复；不直接抹掉打过的状态
                    kept = {od["key"] for od in defs}
                    trash = st.setdefault("_trash", [])
                    for o in (t.get("outputs") or []):
                        if o.get("key") not in kept:
                            trash.append({
                                "id": uuid.uuid4().hex, "kind": "output", "taskId": t["id"],
                                "index": 0, "item": o,
                                "deletedAt": time.strftime("%Y-%m-%d %H:%M"),
                            })
                    t["outputs"] = merged
                # 撤销用：整份还原产出状态
                elif isinstance(body.get("outputs"), list):
                    t["outputs"] = body["outputs"]
                t["touched"] = time.strftime("%Y-%m-%d %H:%M")
                write(TASKS, st)
                return self._send(200, {"ok": True, "task": t})
            return self._send(404, {"error": "task not found"})

        # ── 周期/长期任务：本人点一次才结期，系统不自动派生新任务 ──
        if p == "/api/task/restart":
            st = read(TASKS, {"tasks": []})
            for t in st["tasks"]:
                if t["id"] != body.get("taskId"):
                    continue
                if norm_repeat(t.get("repeat")) == "once":
                    return self._send(400, {"error": "仅周期或长期任务可结期"})
                hist = t.setdefault("_history", [])
                hist.append({
                    "closedAt": time.strftime("%Y-%m-%d %H:%M"),
                    "outputs": [{
                        "key": o.get("key"), "name": o.get("name"),
                        "status": o.get("status"), "got": o.get("got"),
                        "need": o.get("need"), "note": o.get("note") or "",
                        "files": o.get("files") or [],
                    } for o in (t.get("outputs") or [])],
                })
                for o in t.get("outputs") or []:
                    o["status"] = "todo"
                    o["got"] = 0
                    o["files"] = []
                    # 备注是本人录入的内容，结期不清空
                t["touched"] = time.strftime("%Y-%m-%d %H:%M")
                write(TASKS, st)
                return self._send(200, {"ok": True, "task": t, "periods": len(hist)})
            return self._send(404, {"error": "task not found"})

        # ── 分组（泳道）：自己建、自己改、自己删 ──
        if p == "/api/lane/add":
            doc = read(TEMPLATES, {"lanes": []})
            lanes = doc.setdefault("lanes", [])
            name = (body.get("name") or "").strip()
            if not name:
                return self._send(400, {"error": "分组名称不能为空"})
            kind = body.get("kind") if body.get("kind") in ("work", "life") else "work"
            lane = {
                "id": new_id("l"),
                "name": name[:24],
                "kind": kind,
                "model": body.get("model") or ("project" if kind == "work" else "wish"),
                "accent": body.get("accent") or "var(--ds-lane-1)",
                "template": (body.get("template") or "").strip(),
                "outputs": norm_outputs(body.get("outputs")) if kind == "work" else [],
                "order": len(lanes),
            }
            lanes.append(lane)
            write(TEMPLATES, doc)
            return self._send(200, {"ok": True, "lane": lane})

        if p == "/api/lane/item":
            doc = read(TEMPLATES, {"lanes": []})
            for lane in doc.get("lanes") or []:
                if lane["id"] != body.get("laneId"):
                    continue
                if (body.get("name") or "").strip():
                    lane["name"] = body["name"].strip()[:24]
                if "accent" in body and body["accent"]:
                    lane["accent"] = body["accent"]
                if "template" in body:
                    lane["template"] = (body["template"] or "").strip()
                if isinstance(body.get("outputs"), list) and lane.get("kind") == "work":
                    # 分组定义只作为认文件规则的回退，不再重建已有任务的产出清单
                    lane["outputs"] = norm_outputs(body["outputs"])
                write(TEMPLATES, doc)
                return self._send(200, {"ok": True, "lane": lane})
            return self._send(404, {"error": "分组不存在"})

        if p == "/api/lane/del":
            lid = body.get("laneId")
            doc = read(TEMPLATES, {"lanes": []})
            st = read(TASKS, {"tasks": []})
            life = read(LIFE, {"items": []})
            n_work = len([t for t in st["tasks"] if t.get("lane") == lid])
            n_life = len([i for i in life.get("items", []) if i.get("lane") == lid])
            if n_work or n_life:
                return self._send(400, {
                    "error": "分组里还有 %d 个任务、%d 条生活条目，先删掉或移走" % (n_work, n_life)})
            doc["lanes"] = [l for l in (doc.get("lanes") or []) if l.get("id") != lid]
            write(TEMPLATES, doc)
            return self._send(200, {"ok": True})

        # ── 任务模板：新建时预填一层，只作用于套用它的新任务 ──
        if p in ("/api/preset/add", "/api/preset/item"):
            doc = read(TEMPLATES, {"lanes": []})
            lanes = {l["id"]: l for l in (doc.get("lanes") or [])}
            presets = doc.get("presets") or []
            pid = (body.get("id") or "").strip()
            cur = next((x for x in presets if x.get("id") == pid), None)
            if p.endswith("/item") and not cur:
                return self._send(404, {"error": "模板不存在"})
            merged = dict(cur or {})
            for k in ("name", "lane", "parent", "next", "meta", "hours", "repeat"):
                if k in body:
                    merged[k] = body[k]
            if "outputs" in body:
                merged["outputs"] = body["outputs"]
            if not (merged.get("name") or "").strip():
                return self._send(400, {"error": "模板名称不能为空"})
            if merged.get("lane") not in lanes or lanes[merged["lane"]].get("kind") != "work":
                return self._send(400, {"error": "请选一个工作分组"})
            preset = norm_preset(merged)
            if cur:
                presets = [preset if x.get("id") == pid else x for x in presets]
            else:
                presets.append(preset)
            doc["presets"] = presets
            write(TEMPLATES, doc)
            return self._send(200, {"ok": True, "preset": preset})

        if p == "/api/preset/del":
            doc = read(TEMPLATES, {"lanes": []})
            presets = doc.get("presets") or []
            left = [x for x in presets if x.get("id") != body.get("id")]
            if len(left) == len(presets):
                return self._send(404, {"error": "模板不存在"})
            doc["presets"] = left
            write(TEMPLATES, doc)
            return self._send(200, {"ok": True})

        # ── 任务：新建 / 删除（产出项可单加单删） ──
        if p == "/api/task/add":
            doc_t = read(TEMPLATES, {"lanes": []})
            lanes = {l["id"]: l for l in (doc_t.get("lanes") or [])}
            presets = {x.get("id"): x for x in (doc_t.get("presets") or [])}
            preset = presets.get(body.get("presetId") or "") or {}
            lane = lanes.get(body.get("lane") or preset.get("lane"))
            title = (body.get("title") or "").strip()
            if not lane or lane.get("kind") != "work":
                return self._send(400, {"error": "请选一个工作分组"})
            if not title:
                return self._send(400, {"error": "任务名称不能为空"})
            try:
                hours = max(1, min(12, int(body["hours"] if "hours" in body else (preset.get("hours") or 1))))
            except Exception:
                hours = 1
            parent = (body.get("parent") or "").strip()
            next_text = (body["next"] if "next" in body else preset.get("next", "")) or ""
            meta = (body["meta"] if "meta" in body else preset.get("meta", "")) or ""
            # 新建弹窗里改过的产出表整份传上来；空数组表示这一单暂时不设产出清单
            custom = None
            if isinstance(body.get("outputs"), list):
                custom = norm_outputs(body.get("outputs"))
            task = make_task(lane, preset, title, hours, (body.get("path") or "").strip(),
                             parent.strip(), next_text, meta, custom, body.get("repeat"))
            st = read(TASKS, {"tasks": []})
            st["tasks"].insert(0, task)
            write(TASKS, st)
            return self._send(200, {"ok": True, "task": task})

        if p == "/api/task/batch":
            doc_t = read(TEMPLATES, {"lanes": []})
            lanes = {l["id"]: l for l in (doc_t.get("lanes") or [])}
            presets = {x.get("id"): x for x in (doc_t.get("presets") or [])}
            preset = presets.get(body.get("presetId") or "") or {}
            lane = lanes.get(body.get("lane") or preset.get("lane"))
            if not lane or lane.get("kind") != "work":
                return self._send(400, {"error": "请选一个工作分组"})
            raw = body.get("titles")
            if isinstance(raw, str):
                raw = raw.replace("，", "\n").replace(",", "\n").split("\n")
            titles, seen = [], set()
            for x in raw or []:
                t = (x or "").strip()[:40]
                if t and t not in seen:
                    seen.add(t)
                    titles.append(t)
            if not titles:
                return self._send(400, {"error": "至少填一个任务名称"})
            if len(titles) > 60:
                return self._send(400, {"error": "一次最多建 60 条，请分批"})
            try:
                hours = max(1, min(12, int(body["hours"] if "hours" in body else (preset.get("hours") or 1))))
            except Exception:
                hours = 1
            parent = (body["parent"] if "parent" in body else preset.get("parent", "")) or ""
            next_text = (body["next"] if "next" in body else preset.get("next", "")) or ""
            meta = (body["meta"] if "meta" in body else preset.get("meta", "")) or ""
            st = read(TASKS, {"tasks": []})
            made, matched = [], 0
            for title in titles:
                task = make_task(lane, preset, title, hours, "", parent.strip(), next_text, meta)
                if task.get("path"):
                    matched += 1
                st["tasks"].insert(0, task)
                made.append(task)
            write(TASKS, st)
            return self._send(200, {"ok": True, "tasks": made, "paths": matched})

        if p == "/api/task/del":
            st = read(TASKS, {"tasks": []})
            before = len(st["tasks"])
            st["tasks"] = [t for t in st["tasks"] if t["id"] != body.get("taskId")]
            if len(st["tasks"]) == before:
                return self._send(404, {"error": "任务不存在"})
            write(TASKS, st)
            return self._send(200, {"ok": True})

        if p == "/api/output/add":
            st = read(TASKS, {"tasks": []})
            for t in st["tasks"]:
                if t["id"] != body.get("taskId"):
                    continue
                name = (body.get("name") or "").strip()
                if not name:
                    return self._send(400, {"error": "名称不能为空"})
                t.setdefault("outputs", []).append({
                    "key": new_id("o"), "name": name[:20], "need": 1, "got": 0,
                    "source": "file", "detect": False, "status": "todo", "files": [], "note": "", 
                })
                t["touched"] = time.strftime("%Y-%m-%d %H:%M")
                write(TASKS, st)
                return self._send(200, {"ok": True, "task": t})
            return self._send(404, {"error": "任务不存在"})

        if p == "/api/output/del":
            st = read(TASKS, {"tasks": []})
            for t in st["tasks"]:
                if t["id"] != body.get("taskId"):
                    continue
                k = body.get("key")
                n = len(t.get("outputs") or [])
                t["outputs"] = [o for o in (t.get("outputs") or []) if o.get("key") != k]
                if len(t["outputs"]) == n:
                    return self._send(404, {"error": "产出项不存在"})
                t["touched"] = time.strftime("%Y-%m-%d %H:%M")
                write(TASKS, st)
                return self._send(200, {"ok": True, "task": t})
            return self._send(404, {"error": "任务不存在"})

        if p == "/api/reorder":
            st = read(TASKS, {"tasks": []})
            lane, ids = body.get("lane"), body.get("ids") or []
            pos = {tid: i for i, tid in enumerate(ids)}
            hit = 0
            for t in st["tasks"]:
                if t.get("lane") == lane and t["id"] in pos:
                    t["order"] = pos[t["id"]]
                    hit += 1
            if hit:
                write(TASKS, st)
            return self._send(200, {"ok": True, "changed": hit})

        if p == "/api/sync":
            st = read(TASKS, {"tasks": []})
            tpls = {l["id"]: l for l in read(TEMPLATES, {"lanes": []})["lanes"]}
            n = 0
            for t in st["tasks"]:
                if body.get("taskId") and t["id"] != body["taskId"]:
                    continue
                if rescan_task(t, tpls.get(t["lane"])):
                    n += 1
            st["updated"] = time.strftime("%Y-%m-%d %H:%M")
            write(TASKS, st)
            return self._send(200, {"ok": True, "changed": n, "state": st})

        if p in ("/api/life/check", "/api/life/item", "/api/life/add", "/api/life/del"):
            life = read(LIFE, {"version": 1, "items": []})
            items = life.setdefault("items", [])
            iid = body.get("id")

            if p == "/api/life/check":
                for it in items:
                    if it.get("id") != iid:
                        continue
                    day = body.get("day") or date.today().isoformat()
                    logs = set(it.get("logs") or [])
                    if body.get("on") is True:
                        logs.add(day)
                    elif body.get("on") is False:
                        logs.discard(day)
                    elif day in logs:
                        logs.discard(day)
                    else:
                        logs.add(day)
                    it["logs"] = sorted(logs)
                    it["best"] = max(it.get("best") or 0, calc_best(it["logs"]))
                    write(LIFE, life)
                    return self._send(200, {"ok": True, "item": decorate_life([it])[0]})
                return self._send(404, {"error": "habit not found"})

            if p == "/api/life/item":
                for it in items:
                    if it.get("id") != iid:
                        continue
                    for k in ("title", "note", "amount", "dueDay", "paidMonth", "doneAt", "lane"):
                        if k in body:
                            it[k] = body[k]
                    write(LIFE, life)
                    return self._send(200, {"ok": True, "item": decorate_life([it])[0]})
                return self._send(404, {"error": "item not found"})

            if p == "/api/life/add":
                kind = body.get("kind") or "wish"
                lane = body.get("lane") or ("health" if kind == "habit" else "learn")
                nid = new_id("n")
                it = {"id": nid, "lane": lane, "kind": kind,
                      "title": body.get("title") or "新的", "note": body.get("note") or ""}
                if kind == "habit":
                    it.update({"freq": "daily", "logs": [], "best": 0})
                elif kind == "bill":
                    it.update({"amount": max(0, float(body.get("amount") or 0)), "dueDay": max(1, min(31, int(body.get("dueDay") or 1))), "paidMonth": ""})
                else:
                    it["doneAt"] = None
                items.append(it)
                write(LIFE, life)
                return self._send(200, {"ok": True, "item": decorate_life([it])[0]})

            if p == "/api/life/del":
                life["items"] = [x for x in items if x.get("id") != iid]
                write(LIFE, life)
                return self._send(200, {"ok": True})

        if p == "/api/open":
            path = body.get("path") or ""
            reveal = bool(body.get("reveal"))
            if not path or not os.path.exists(path):
                return self._send(404, {"error": "路径不存在", "path": path})
            try:
                if os.path.isdir(path):
                    subprocess.Popen(["open", path])
                elif reveal:
                    subprocess.Popen(["open", "-R", path])
                else:
                    subprocess.Popen(["open", path])
                return self._send(200, {"ok": True})
            except Exception as e:
                return self._send(500, {"error": str(e)})

        if p == "/api/quit":
            self._send(200, {"ok": True})
            os._exit(0)

        # 校验选中的备份，返回「当前 / 备份」两份摘要供界面做差异确认
        if p == "/api/backup/inspect":
            err = validate_backup(body.get("doc"))
            if err:
                return self._send(400, {"error": err})
            return self._send(200, {
                "current": backup_summary(backup_doc()),
                "incoming": backup_summary(body["doc"]),
                "exportedAt": body["doc"].get("exportedAt") or "",
            })

        if p == "/api/backup/import":
            if not body.get("confirm"):
                return self._send(400, {"error": "导入需要显式确认"})
            doc = body.get("doc")
            err = validate_backup(doc)
            if err:
                return self._send(400, {"error": err})
            before = backup_summary(backup_doc())
            try:
                restore_backup(doc)
            except Exception as e:
                return self._send(500, {"error": "导入未完成，数据已回滚：%s" % e})
            return self._send(200, {"ok": True, "before": before,
                                    "after": backup_summary(backup_doc())})

        return self._send(404, {"error": "not found"})

    def log_message(self, *a):
        pass


def open_browser(url):
    """优先用独立宽窗口打开，保证三栏分区能显示出来"""
    chrome = "/Applications/Google Chrome.app"
    edge = "/Applications/Microsoft Edge.app"
    if os.path.isdir(chrome):
        subprocess.Popen(["open", "-na", "Google Chrome", "--args",
                          "--window-size=1480,940", "--new-window", url])
    elif os.path.isdir(edge):
        subprocess.Popen(["open", "-na", "Microsoft Edge", "--args",
                          "--window-size=1480,940", url])
    else:
        webbrowser.open(url)


def main():
    global PORT
    if not os.path.exists(TASKS):
        print("未找到 tasks.json，请先运行 seed.py")
        sys.exit(1)
    url = "http://127.0.0.1:%d/" % PORT
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        print("端口 %d 已被占用，可能工作台已在运行：%s" % (PORT, url))
        open_browser(url)
        return
    PORT = httpd.server_address[1]
    url = "http://127.0.0.1:%d/" % PORT
    if os.environ.get("WB_APP"):
        print("WB_READY=%d" % PORT, flush=True)
    print("工作台已启动：%s" % url)
    print("界面目录：%s%s" % (WEB_BASE, "" if WEB_BASE == BASE else "（外部源码，改完自动生效）"))
    print("关闭此窗口或按 Ctrl+C 退出")
    if not os.environ.get("WB_NO_OPEN"):
        open_browser(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出")


if __name__ == "__main__":
    main()
