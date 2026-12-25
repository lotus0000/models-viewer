#!/usr/bin/env python3.14
"""Shared task list for 3D model work. Shown top right on the page.

  model-tasks list [--all]                      open tasks (--all: finished ones too)
  model-tasks show 3
  model-tasks prints [--model connector]        what the owner printed and how it came out
  model-tasks add '<title>' --by Claude --project '手把抽屜收納' [--model dualsense_contour_168] [--status todo|doing|review|done] [--text '...']
  model-tasks log 3 --by Grok --type change|review|note --text '<what you did or found>' [--status ...]
  model-tasks shot lid                          pictures of a model on the page, or of any STL file by its path

  model-tasks log 3 --by Claude --type note --text '...' --hold 'xbox_contour_168=<why, one plain sentence>'
  model-tasks log 3 --by Claude --type change --text '...' --ready xbox_contour_168

--hold marks a model 「還不能印」 on the page, with the reason above its download buttons.
--ready takes the mark away again, and so does setting the task to done.

  model-tasks log 3 --by Claude --type change --text '...' --next '先量手把底下要墊多高，量好前不要印。'
  model-tasks log 7 --by Claude --type note --text '...' --ask '[{"id": "desk", "label": "桌板多厚", "unit": "mm", "hint": "..."}]'

--next is one plain sentence for the owner: what to do now, or that there is nothing to do.
No part names or jargon. The page shows it under the title and folds the AIs' notes away.
It goes away when the status changes, so give a new one then.

--ask gives the task a form with sizes for the owner to fill in: id, label, and unit (mm or cm)
or options (a list to pick from); hint says how to measure, and model is the STL that waits
for the answer. It replaces the task's earlier questions; answers stay. `list` prints them.

--project is the folder name on the page. --model is an STL file name without .stl,
or a figure's series, such as Thunderjaw; repeat it for several. The page shows a task only on those models, or on every model in
the folder when no --model is given. `log` can also set --project and --model.

The owner can mark places on a model. `show` then lists them, in the STL file's own
coordinates (mm), with pictures. Open the pictures before you change anything.

  model-tasks shot some/folder/new_part.stl     one picture with every side, and the size, volume and whether it is closed
  model-tasks shot asm-box --cut x=12.5         cut open there; see: model-tasks shot --help

`shot` takes pictures without changing anything. Look at them before and after you change a model.

After changing or reviewing a model: log it on the matching task, or add one.
Status: todo 待辦, doing 進行中, review 待 review, done 完成. A review that finds
problems sets the task back to todo.
"""
SHOT = """Pictures of a model, for an AI to look at. Prints where the PNG files are, and the size
in mm, the volume and whether the model is closed. Changes nothing.

  model-tasks shot lid                          a model on the page: an STL file name without .stl
  model-tasks shot some/folder/new_part.stl     any STL file, by its path
  model-tasks shot asm-box                      an assembly, by its id or folder name
  model-tasks shot 'Robot whole'                a figure, by series and name

Without options: one picture with front, back, left, right, top, bottom and a diagonal view.

  model-tasks shot lid.stl --view front --view iso        larger pictures, one a view
  model-tasks shot lid.stl --cut x=12.5 --cut z=3         cut open there, seen straight on
  model-tasks shot lid.stl --cut x=12.5 --view iso        the same cut, seen from another side
  model-tasks shot lid.stl --at 10,20,5 --radius 8        close to one spot, from where it can be seen

Positions are in mm in the STL file's own coordinates, the ones `model-tasks show` prints for
the owner's marks. A mark on a part of an assembly counts from that part's own file, so give
the part's name to `shot`, not the assembly's. --at also works with --view and --cut.

  model-tasks shot asm-box --apart                        the parts taken apart
  model-tasks shot 'Robot whole' --pose walking           a figure in one of its poses
  model-tasks shot lid --compare                          against the version before: green is new, red is gone

Models on the page need the page to be running on this Mac. A file does not.
"""
import argparse, datetime, fcntl, json, os, re, shutil, sys

FILE = os.environ.get("MODEL_TASKS_FILE", os.path.expanduser("~/.config/models-viewer/tasks.jsonl"))
NAMES = os.path.join(os.path.dirname(os.path.realpath(__file__)), "names.json")
PRINTLOG = os.environ.get("MODELS_PRINTLOG", os.path.expanduser("~/.config/models-viewer/printlog"))
MARKS = os.environ.get("MODELS_MARKS", os.path.expanduser("~/.config/models-viewer/marks"))
RESULT = {"good": "合用", "adjust": "要調整", "failed": "失敗"}
STATUS = ["todo", "doing", "review", "done"]

def fold(lines):
    tasks = {}
    for line in lines:
        if not line.strip(): continue
        e = json.loads(line)
        t = tasks.setdefault(e["task"], {"id": e["task"], "title": "", "project": "", "models": [], "status": "todo", "hold": {}, "next": "", "ask": [], "answers": {}, "log": []})
        if e.get("status", t["status"]) != t["status"]: t["next"] = ""
        for k in ("title", "project", "models", "status", "next", "ask"):
            if e.get(k): t[k] = e[k]
        t["hold"] = {} if t["status"] == "done" else {m: why for m, why in {**t["hold"], **e.get("hold", {})}.items() if why}
        t["answers"] = {k: v for k, v in {**t["answers"], **e.get("answers", {})}.items() if v != ""}
        t["log"].append(e)
    return tasks

def show(t, full=False):
    print(f'{t["id"]}. [{t["status"]}] {t["title"]}' + (f'（{t["project"]}{"：" if t["models"] else ""}{"、".join(t["models"])}）' if t["project"] else ""))
    for m, why in t["hold"].items(): print(f"   還不能印 {m}：{why}")
    if t["next"]: print(f'   要主人做：{t["next"]}')
    for a in t["ask"]:
        got = t["answers"].get(a["id"])
        print(f'   {"量到" if got is not None else "還沒量"} {a["id"]}｜{a["label"]}' + (f'：{got} {a.get("unit", "")}'.rstrip() if got is not None else "") + (f'（{a["model"]}）' if a.get("model") else ""))
    for e in t["log"] if full else t["log"][-1:]:
        print(f'   {e["at"][:16]} {e["by"]} {e["type"]}{" → " + e["status"] if e.get("status") else ""}: {e.get("text") or "-"}')
        if e.get("marks"): marks(e["marks"], full)

def marks(id, full):
    """The places the owner marked on the model, and the pictures of them."""
    try: doc = json.load(open(os.path.join(MARKS, id + ".json"), encoding="utf-8"))
    except FileNotFoundError: return print("      標記的檔案不見了")
    if not full: return print(f'      有 {len(doc["marks"])} 個標記，用 model-tasks show 看位置和圖片')
    print("      標記（座標是模型檔自己的，單位 mm）：")
    for i, m in enumerate(doc["marks"], 1):
        axis = max(range(3), key=lambda k: abs(m["normal"][k]))
        where = "在剖面上" if m["inside"] else "表面朝 " + ("+" if m["normal"][axis] > 0 else "-") + "XYZ"[axis]
        spot = f'({", ".join(f"{n:g}" for n in m["at"])})'
        if m.get("line"):
            spot = "畫線圈出 " + "、".join(f'{"XYZ"[k]} {min(p[k] for p in m["line"]):g}~{max(p[k] for p in m["line"]):g}' for k in range(3)) + f"，起點 {spot}"
        print(f'      {i}. {m["part"]} {spot}，{where}' + (f'，這裡厚 {m["thick"]:g}' if m["thick"] else "") + f'，圖 {m["shot"] + 1}')
    for i, f in enumerate(doc["shots"], 1): print(f"      圖 {i}: {os.path.join(MARKS, f)}")

def prints(model="", problems=False):
    """The owner's print results. With problems, only models whose latest print was not good."""
    try: log = json.load(open(os.path.join(PRINTLOG, "log.json"), encoding="utf-8"))
    except FileNotFoundError: log = {}
    for key, entries in log.items():
        if not entries or (model and key.split("/")[-1].removesuffix(".stl") != model.removesuffix(".stl")): continue
        if problems and entries[-1]["result"] == "good": continue
        print(f'列印 {key}')
        for e in entries[-1:] if problems else entries:
            at = datetime.datetime.fromtimestamp(e["at"] / 1000).isoformat(timespec="minutes")
            print(f'   {at} 主人 {RESULT.get(e["result"], e["result"])}: {e["text"] or "-"}' + "".join(f'\n      {PRINTLOG}/{p}.jpg' for p in e["photos"]))

def questions(text):
    try: ask = json.loads(text)
    except ValueError: sys.exit("--ask is not JSON")
    if not isinstance(ask, list) or not all(isinstance(a, dict) and a.get("id") and a.get("label") and (a.get("unit") in ("mm", "cm") or isinstance(a.get("options"), list)) for a in ask) or len({a["id"] for a in ask}) != len(ask):
        sys.exit("--ask needs a list, each with its own id, a label, and a unit (mm or cm) or options")
    return ask

def spot(text):
    try: at = [float(x) for x in text.split(",")]
    except ValueError: at = []
    if len(at) != 3: raise argparse.ArgumentTypeError(f"{text!r} is not three numbers, such as 10,20,5")
    return at

def cut(text):
    m = re.fullmatch(r"([xyz])=(-?\d+(?:\.\d+)?|-?\.\d+)", text.strip().lower())
    if not m: raise argparse.ArgumentTypeError(f"{text!r} is not a position, such as x=12.5")
    return {"axis": m[1], "at": float(m[2])}

def shot(o):
    """shot.mjs takes the pictures. It replaces this program, so Ctrl-C goes straight to it."""
    node = shutil.which("node")
    if not node: sys.exit("node is missing; install Node.js 22 or later")
    options = {k: v for k, v in vars(o).items() if k != "cmd" and v is not None}
    script = os.path.join(os.path.dirname(os.path.realpath(__file__)), "shot.mjs")
    os.execv(node, [node, script, json.dumps(options, ensure_ascii=False)])

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="cmd", required=True)
    c = s.add_parser("list"); c.add_argument("--all", action="store_true")
    c = s.add_parser("show"); c.add_argument("id", type=int)
    c = s.add_parser("prints"); c.add_argument("--model", default="")
    c = s.add_parser("shot", description=SHOT, formatter_class=argparse.RawDescriptionHelpFormatter); c.add_argument("model")
    c.add_argument("--view", dest="views", action="append", default=[], choices=["front", "back", "left", "right", "top", "bottom", "iso"])
    c.add_argument("--cut", dest="cuts", action="append", default=[], type=cut, metavar="x=12.5"); c.add_argument("--at", type=spot, metavar="10,20,5")
    c.add_argument("--radius", type=float, metavar="MM", help="how much to show around --at (10)")
    c.add_argument("--apart", action="store_true"); c.add_argument("--pose", metavar="NAME"); c.add_argument("--compare", action="store_true")
    c.add_argument("--out", metavar="FOLDER", help="where the pictures go; without it, a new temporary folder")
    a = s.add_parser("add"); a.add_argument("title"); a.set_defaults(type="add")
    l = s.add_parser("log"); l.add_argument("id", type=int); l.add_argument("--type", required=True, choices=["change", "review", "note"])
    a.add_argument("--text", default=""); l.add_argument("--text", required=True)
    for c in (a, l):
        c.add_argument("--by", required=True); c.add_argument("--project", default=""); c.add_argument("--model", action="append", default=[]); c.add_argument("--status", choices=STATUS)
        c.add_argument("--hold", action="append", default=[], metavar="MODEL=WHY"); c.add_argument("--ready", action="append", default=[], metavar="MODEL")
        c.add_argument("--at", help=argparse.SUPPRESS); c.add_argument("--marks", help=argparse.SUPPRESS); c.add_argument("--answers", help=argparse.SUPPRESS)
        c.add_argument("--next", default=""); c.add_argument("--ask", metavar="JSON")
    o = p.parse_args()
    if o.cmd == "prints": return prints(o.model)
    if o.cmd == "shot": return shot(o)
    with open(FILE, "a+", encoding="utf-8") as f:
        fcntl.flock(f, fcntl.LOCK_EX if o.cmd in ("add", "log") else fcntl.LOCK_SH)
        f.seek(0); tasks = fold(f)
        if o.cmd == "list":
            for t in tasks.values():
                if o.all or t["status"] != "done": show(t)
            return prints(problems=True)
        if o.cmd != "add" and o.id not in tasks: sys.exit(f"no task {o.id}; run: model-tasks list --all")
        if o.cmd == "show": return show(tasks[o.id], True)
        if not o.by.strip() or (o.cmd == "add" and not o.title.strip()): sys.exit("--by and the title can't be empty")
        e = {"task": o.id if o.cmd == "log" else max(tasks, default=0) + 1, "by": o.by.strip(), "type": o.type,
             "at": o.at or datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "text": o.text}
        if o.cmd == "add": e.update(title=o.title.strip(), status=o.status or "todo")
        elif o.status: e["status"] = o.status
        if o.marks: e["marks"] = o.marks
        if o.next.strip(): e["next"] = o.next.strip()
        if o.ask: e["ask"] = questions(o.ask)
        if o.answers: e["answers"] = json.loads(o.answers)
        if o.project: e["project"] = o.project
        if o.model: e["models"] = [m.removesuffix(".stl") for m in o.model]
        hold = {m.strip().removesuffix(".stl"): why.strip() for m, _, why in (h.partition("=") for h in o.hold)}
        if not all(m and why for m, why in hold.items()): sys.exit("--hold needs MODEL=WHY")
        hold.update({m.removesuffix(".stl"): "" for m in o.ready})
        if hold: e["hold"] = hold
        project = o.project or tasks.get(e["task"], {}).get("project", "")
        known = [x["title"] for x in json.load(open(NAMES, encoding="utf-8"))] + ["手辦"]
        if project and project not in known:
            print(f'warning: project "{project}" is not a folder on the page, so this shows only under 看全部. Folders: {", ".join(known)}', file=sys.stderr)
        f.write(json.dumps(e, ensure_ascii=False) + "\n"); f.flush()
        t = fold([json.dumps(x) for x in tasks.get(e["task"], {"log": []})["log"]] + [json.dumps(e)])[e["task"]]
        if not t["next"] and t["status"] != "done": print("tip: add --next '<一句白話：現在要主人做什麼>', shown under the title on the page", file=sys.stderr)
        print(f'saved to task {e["task"]}')
main()
