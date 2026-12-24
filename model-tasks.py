#!/usr/bin/env python3
"""Shared task list for 3D model work. Shown top right on https://models.noidea.work

  model-tasks list [--all]                      open tasks (--all: finished ones too)
  model-tasks show 3
  model-tasks prints [--model connector]        what the owner printed and how it came out
  model-tasks add '<title>' --by Claude --project '手把抽屜收納' [--model dualsense_contour_168] [--status todo|doing|review|done] [--text '...']
  model-tasks log 3 --by Grok --type change|review|note --text '<what you did or found>' [--status ...]

--project is the folder name on the page. --model is an STL file name without .stl;
repeat it for several. The page shows a task only on those models, or on every model in
the folder when no --model is given. `log` can also set --project and --model.

After changing or reviewing a model: log it on the matching task, or add one.
Status: todo 待辦, doing 進行中, review 待 review, done 完成. A review that finds
problems sets the task back to todo.
"""
import argparse, datetime, fcntl, json, os, sys

FILE = os.environ.get("MODEL_TASKS_FILE", os.path.expanduser("~/.config/models-viewer/tasks.jsonl"))
NAMES = os.path.join(os.path.dirname(os.path.realpath(__file__)), "names.json")
PRINTLOG = os.environ.get("MODELS_PRINTLOG", os.path.expanduser("~/.config/models-viewer/printlog"))
RESULT = {"good": "合用", "adjust": "要調整", "failed": "失敗"}
STATUS = ["todo", "doing", "review", "done"]

def fold(lines):
    tasks = {}
    for line in lines:
        if not line.strip(): continue
        e = json.loads(line)
        t = tasks.setdefault(e["task"], {"id": e["task"], "title": "", "project": "", "models": [], "status": "todo", "log": []})
        for k in ("title", "project", "models", "status"):
            if e.get(k): t[k] = e[k]
        t["log"].append(e)
    return tasks

def show(t, full=False):
    print(f'{t["id"]}. [{t["status"]}] {t["title"]}' + (f'（{t["project"]}{"：" if t["models"] else ""}{"、".join(t["models"])}）' if t["project"] else ""))
    for e in t["log"] if full else t["log"][-1:]:
        print(f'   {e["at"][:16]} {e["by"]} {e["type"]}{" → " + e["status"] if e.get("status") else ""}: {e.get("text") or "-"}')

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

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="cmd", required=True)
    c = s.add_parser("list"); c.add_argument("--all", action="store_true")
    c = s.add_parser("show"); c.add_argument("id", type=int)
    c = s.add_parser("prints"); c.add_argument("--model", default="")
    a = s.add_parser("add"); a.add_argument("title"); a.set_defaults(type="add")
    l = s.add_parser("log"); l.add_argument("id", type=int); l.add_argument("--type", required=True, choices=["change", "review", "note"])
    a.add_argument("--text", default=""); l.add_argument("--text", required=True)
    for c in (a, l):
        c.add_argument("--by", required=True); c.add_argument("--project", default=""); c.add_argument("--model", action="append", default=[]); c.add_argument("--status", choices=STATUS)
        c.add_argument("--at", help=argparse.SUPPRESS)
    o = p.parse_args()
    if o.cmd == "prints": return prints(o.model)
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
        if o.project: e["project"] = o.project
        if o.model: e["models"] = [m.removesuffix(".stl") for m in o.model]
        project = o.project or tasks.get(e["task"], {}).get("project", "")
        known = [x["title"] for x in json.load(open(NAMES, encoding="utf-8"))]
        if project not in known:
            print(f'warning: project "{project}" is not a folder on the page, so this shows only under 看全部. Folders: {", ".join(known)}', file=sys.stderr)
        f.write(json.dumps(e, ensure_ascii=False) + "\n"); f.flush()
        print(f'saved to task {e["task"]}')
main()
