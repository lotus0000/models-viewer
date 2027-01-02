#!/usr/bin/env node
// The task list on the command line, for the AIs. `model-tasks --help` explains it.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { OWNER, places, printName, readMarks, readPrints, readTasks, Refused, RESULTS, STATUSES, TYPES, writeTask } from "./tasks.mjs";

const HELP = {
  main: `usage: model-tasks [-h] {list,show,prints,shot,add,log} ...

Shared task list for 3D model work. Shown top right on the page.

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
for the answer. It replaces the task's earlier questions; answers stay. \`list\` prints them.

--project is the folder name on the page. --model is an STL file name without .stl,
or a figure's series, such as Robot; repeat it for several. The page shows a task only on those models, or on every model in
the folder when no --model is given. \`log\` can also set --project and --model.

The owner can mark places on a model. \`show\` then lists them, in the STL file's own
coordinates (mm), with pictures. Open the pictures before you change anything.

  model-tasks shot some/folder/new_part.stl     one picture with every side, and the size, volume and whether it is closed
  model-tasks shot asm-box --cut x=12.5         cut open there; see: model-tasks shot --help

\`shot\` takes pictures without changing anything. Look at them before and after you change a model.

After changing or reviewing a model: log it on the matching task, or add one.
Status: todo 待辦, doing 進行中, review 待 review, done 完成. A review that finds
problems sets the task back to todo.

positional arguments:
  {list,show,prints,shot,add,log}

options:
  -h, --help            show this help message and exit`,
  list: `usage: model-tasks list [-h] [--all]

options:
  -h, --help  show this help message and exit
  --all`,
  show: `usage: model-tasks show [-h] id

positional arguments:
  id

options:
  -h, --help  show this help message and exit`,
  prints: `usage: model-tasks prints [-h] [--model MODEL]

options:
  -h, --help     show this help message and exit
  --model MODEL`,
  shot: `usage: model-tasks shot [-h] [--view {front,back,left,right,top,bottom,iso}]
                        [--cut x=12.5] [--at 10,20,5] [--radius MM] [--apart]
                        [--pose NAME] [--compare] [--out FOLDER]
                        model

Pictures of a model, for an AI to look at. Prints where the PNG files are, and the size
in mm, the volume and whether the model is closed. Changes nothing.

  model-tasks shot lid                          a model on the page: an STL file name without .stl
  model-tasks shot some/folder/new_part.stl     any STL file, by its path
  model-tasks shot 'dragon v2.3mf'              a 3MF in the drop folder, by its file name
  model-tasks shot asm-box                      an assembly, by its id or folder name
  model-tasks shot 'Robot whole'                a figure, by series and name

Without options: one picture with front, back, left, right, top, bottom and a diagonal view.

  model-tasks shot lid.stl --view front --view iso        larger pictures, one a view
  model-tasks shot lid.stl --cut x=12.5 --cut z=3         cut open there, seen straight on
  model-tasks shot lid.stl --cut x=12.5 --view iso        the same cut, seen from another side
  model-tasks shot lid.stl --at 10,20,5 --radius 8        close to one spot, from where it can be seen

Positions are in mm in the STL file's own coordinates, the ones \`model-tasks show\` prints for
the owner's marks. A mark on a part of an assembly counts from that part's own file, so give
the part's name to \`shot\`, not the assembly's. --at also works with --view and --cut.

  model-tasks shot asm-box --apart                        the parts taken apart
  model-tasks shot 'Robot whole' --pose walking           a figure in one of its poses
  model-tasks shot lid --compare                          against the version before: green is new, red is gone

Models on the page need the page to be running on this Mac. A file does not.

positional arguments:
  model

options:
  -h, --help            show this help message and exit
  --view {front,back,left,right,top,bottom,iso}
  --cut x=12.5
  --at 10,20,5
  --radius MM           how much to show around --at (10)
  --apart
  --pose NAME
  --compare
  --out FOLDER          where the pictures go; without it, a new temporary
                        folder`,
  add: `usage: model-tasks add [-h] [--text TEXT] --by BY [--project PROJECT]
                       [--model MODEL] [--status {todo,doing,review,done}]
                       [--hold MODEL=WHY] [--ready MODEL] [--next NEXT]
                       [--ask JSON]
                       title

positional arguments:
  title

options:
  -h, --help            show this help message and exit
  --text TEXT
  --by BY
  --project PROJECT
  --model MODEL
  --status {todo,doing,review,done}
  --hold MODEL=WHY
  --ready MODEL
  --next NEXT
  --ask JSON`,
  log: `usage: model-tasks log [-h] --type {change,review,note} --text TEXT --by BY
                       [--project PROJECT] [--model MODEL]
                       [--status {todo,doing,review,done}] [--hold MODEL=WHY]
                       [--ready MODEL] [--next NEXT] [--ask JSON]
                       id

positional arguments:
  id

options:
  -h, --help            show this help message and exit
  --type {change,review,note}
  --text TEXT
  --by BY
  --project PROJECT
  --model MODEL
  --status {todo,doing,review,done}
  --hold MODEL=WHY
  --ready MODEL
  --next NEXT
  --ask JSON`,
};

const at = places(), end = (code, text) => { process.exitCode = code; if (text) console.error(text); throw null; };

// Options work as they always did: --name value or --name=value, a clear start of the name is enough, and -- ends them.
class Wrong extends Error {}
const quoted = (s) => (s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`);
const whole = (s) => { if (!/^\s*[+-]?\d+\s*$/.test(s)) throw new Wrong(`invalid int value: ${quoted(s)}`); return Number(s); };
const number = (s) => { if (!s.trim() || !Number.isFinite(Number(s))) throw new Wrong(`invalid float value: ${quoted(s)}`); return Number(s); };
const spot = (s) => { const n = s.split(",").map((x) => (x.trim() ? Number(x) : NaN)); if (n.length !== 3 || !n.every(Number.isFinite)) throw new Wrong(`${quoted(s)} is not three numbers, such as 10,20,5`); return n; };
const cut = (s) => { const m = s.trim().toLowerCase().match(/^([xyz])=(-?\d+(?:\.\d+)?|-?\.\d+)$/); if (!m) throw new Wrong(`${quoted(s)} is not a position, such as x=12.5`); return { axis: m[1], at: Number(m[2]) }; };
const list = { many: true }, task = { by: { needed: true }, project: {}, model: list, status: { choices: STATUSES }, hold: list, ready: list, at: {}, marks: {}, answers: {}, next: {}, ask: {} };
const COMMANDS = {
  list: { options: { all: { flag: true } } },
  show: { word: ["id", whole], options: {} },
  prints: { options: { model: {} } },
  shot: { word: ["model"], options: { view: { many: true, choices: ["front", "back", "left", "right", "top", "bottom", "iso"] }, cut: { many: true, as: cut }, at: { as: spot }, radius: { as: number }, apart: { flag: true }, pose: {}, compare: { flag: true }, out: {} } },
  add: { word: ["title"], options: { text: {}, ...task } },
  log: { word: ["id", whole], options: { type: { needed: true, choices: TYPES }, text: { needed: true }, ...task } },
};
function parse(args) {
  const usage = (cmd) => HELP[cmd || "main"].split("\n\n")[0], wrong = (cmd, why) => end(2, `${usage(cmd)}\nmodel-tasks${cmd ? " " + cmd : ""}: error: ${why}`);
  const looksLike = (a) => a.length > 1 && a.startsWith("-") && !/^-\.?\d/.test(a), extra = [];
  while (args.length && looksLike(args[0])) {
    if (args[0] === "-h" || (args[0].length > 2 && "--help".startsWith(args[0]))) { console.log(HELP.main); end(0); }
    if (args[0] === "--") { args = args.slice(1); break; }
    extra.push(args[0]);
    args = args.slice(1);
  }
  const [cmd, ...rest] = args;
  if (cmd === undefined) wrong("", "the following arguments are required: cmd");
  if (!Object.hasOwn(COMMANDS, cmd)) wrong("", `argument cmd: invalid choice: ${quoted(cmd)} (choose from ${Object.keys(COMMANDS).map(quoted).join(", ")})`);
  const { word: [word, as = String] = [], options } = COMMANDS[cmd], got = { cmd }, names = ["help", ...Object.keys(options)];
  const value = (name, text, { as = String, choices } = {}) => {
    try { text = as(text); } catch (e) { if (!(e instanceof Wrong)) throw e; wrong(cmd, `argument ${name}: ${e.message}`); }
    if (choices && !choices.includes(text)) wrong(cmd, `argument ${name}: invalid choice: ${quoted(text)} (choose from ${choices.map(quoted).join(", ")})`);
    return text;
  };
  // Which option an argument is: null for a plain word, undefined for one that does not exist.
  const option = (a) => {
    if (!looksLike(a)) return null;
    if (a === "-h") return { name: "help" };
    const [start, ...after] = a.split("="), explicit = after.length ? after.join("=") : undefined;
    const fits = !start.startsWith("--") ? [] : names.includes(start.slice(2)) ? [start.slice(2)] : names.filter((n) => n.startsWith(start.slice(2)));
    if (fits.length > 1) wrong(cmd, `ambiguous option: ${a} could match ${fits.map((n) => "--" + n).join(", ")}`);
    return fits.length ? { name: fits[0], explicit } : a.includes(" ") ? null : undefined;
  };
  const plain = (a) => { if (word && !Object.hasOwn(got, word)) got[word] = value(word, a, { as }); else extra.push(a); };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--") { rest.slice(i + 1).forEach(plain); break; }
    const o = option(rest[i]);
    if (o === null) { plain(rest[i]); continue; }
    if (!o) { extra.push(rest[i]); continue; }
    if (o.name === "help") { console.log(HELP[cmd]); end(0); }
    const rule = options[o.name], name = "--" + o.name;
    if (rule.flag) { if (o.explicit !== undefined) wrong(cmd, `argument ${name}: ignored explicit argument ${quoted(o.explicit)}`); got[o.name] = true; continue; }
    let text = o.explicit;
    if (text === undefined) {
      if (i + 1 >= rest.length || rest[i + 1] === "--" || option(rest[i + 1]) !== null) wrong(cmd, `argument ${name}: expected one argument`);
      text = rest[++i];
    }
    text = value(name, text, rule);
    if (rule.many) (got[o.name] ||= []).push(text); else got[o.name] = text;
  }
  const missing = [...(word && !Object.hasOwn(got, word) ? [word] : []), ...Object.keys(options).filter((n) => options[n].needed && got[n] === undefined).map((n) => "--" + n)];
  if (missing.length) wrong(cmd, `the following arguments are required: ${missing.join(", ")}`);
  if (extra.length) wrong("", `unrecognized arguments: ${extra.join(" ")}`);
  return got;
}

// Six digits at most, as in the pictures and notes of old.
function short(n) {
  const [digits, power] = n.toExponential(5).split("e"), e = Number(power);
  return n && (e < -4 || e > 5) ? `${Number(digits)}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}` : String(Number(n.toPrecision(6)));
}
function show(t, full = false) {
  console.log(`${t.id}. [${t.status}] ${t.title}` + (t.project ? `（${t.project}${t.models.length ? "：" : ""}${t.models.join("、")}）` : ""));
  for (const [m, why] of Object.entries(t.hold)) console.log(`   還不能印 ${m}：${why}`);
  if (t.next) console.log(`   要主人做：${t.next}`);
  for (const a of t.ask) {
    const got = t.answers[a.id];
    console.log(`   ${got !== undefined ? "量到" : "還沒量"} ${a.id}｜${a.label}` + (got !== undefined ? `：${got} ${a.unit || ""}`.trimEnd() : "") + (a.model ? `（${a.model}）` : ""));
  }
  for (const e of full ? t.log : t.log.slice(-1)) {
    console.log(`   ${e.at.slice(0, 16)} ${e.by} ${e.type}${e.status ? " → " + e.status : ""}: ${e.text || "-"}`);
    if (e.marks) marks(e.marks, full);
  }
}
// The places the owner marked on the model, and the pictures of them.
function marks(id, full) {
  const doc = readMarks(at, id);
  if (!doc) return console.log("      標記的檔案不見了");
  if (!full) return console.log(`      有 ${doc.marks.length} 個標記，用 model-tasks show 看位置和圖片`);
  console.log("      標記（座標是模型檔自己的，單位 mm）：");
  doc.marks.forEach((m, i) => {
    const big = m.normal.map(Math.abs), axis = big.indexOf(Math.max(...big));
    const where = m.inside ? "在剖面上" : `表面朝 ${m.normal[axis] > 0 ? "+" : "-"}${"XYZ"[axis]}`;
    let spot = `(${m.at.map(short).join(", ")})`;
    if (m.line?.length) spot = "畫線圈出 " + [0, 1, 2].map((k) => { const n = m.line.map((p) => p[k]); return `${"XYZ"[k]} ${short(Math.min(...n))}~${short(Math.max(...n))}`; }).join("、") + `，起點 ${spot}`;
    console.log(`      ${i + 1}. ${m.part} ${spot}，${where}${m.thick ? `，這裡厚 ${short(m.thick)}` : ""}，圖 ${m.shot + 1}`);
  });
  doc.shots.forEach((f, i) => console.log(`      圖 ${i + 1}: ${path.join(at.marks, f)}`));
}
// The owner's print results. With problems, only models whose latest print was not good.
function prints(model = "", problems = false) {
  for (const [kept, all] of Object.entries(readPrints(at))) {
    const key = printName(at, kept);
    if (!all.length || (model && key.split("/").at(-1).replace(/\.stl$/, "") !== model.replace(/\.stl$/, "")) || (problems && all.at(-1).result === "good")) continue;
    console.log(`列印 ${key}`);
    for (const e of problems ? all.slice(-1) : all) {
      const d = new Date(e.at), two = (n) => String(n).padStart(2, "0");
      console.log(`   ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())} ${OWNER} ${RESULTS[e.result] || e.result}: ${e.text || "-"}` + e.photos.map((p) => `\n      ${at.printlog}/${p}.jpg`).join(""));
    }
  }
}
function save({ cmd, id, title, by, type, text, status, project, model: models, hold: holds = [], ready, next, ask, answers, marks: drawn, at: when }) {
  const json = (s) => { try { return JSON.parse(s); } catch { end(1, "--ask is not JSON"); } };
  const hold = Object.fromEntries(holds.map((h) => { const [m, ...why] = h.split("="); return [m.trim().replace(/\.stl$/, ""), why.join("=").trim()]; }));
  if (!Object.entries(hold).every(([m, why]) => m && why)) throw new Refused("--hold needs MODEL=WHY");
  const t = writeTask(at, { id: cmd === "log" ? id : undefined, title, by, type, text, status, project, models, hold, ready, next, ask: ask ? json(ask) : undefined, answers: answers && JSON.parse(answers), marks: drawn, when });
  // The names of the page these tasks belong to. Without them nothing is known about its folders.
  const { MODELS_NAMES, MODEL_TASKS_FILE } = process.env, names = MODELS_NAMES || path.join(MODEL_TASKS_FILE ? path.dirname(MODEL_TASKS_FILE) : import.meta.dirname, "names.json");
  const rules = JSON.parse((existsSync(names) && readFileSync(names, "utf8")) || "[]"), known = [...rules.map((x) => x.title), "手辦"];
  if (rules.length && t.project && !known.includes(t.project)) console.error(`warning: project "${t.project}" is not a folder on the page, so this shows only under 看全部. Folders: ${known.join(", ")}`);
  if (!t.next && t.status !== "done") console.error("tip: add --next '<一句白話：現在要主人做什麼>', shown under the title on the page");
  console.log(`saved to task ${t.id}`);
}

try {
  const o = parse(process.argv.slice(2));
  if (o.cmd === "add" || o.cmd === "log") save(o);
  else if (o.cmd === "prints") prints(o.model);
  else if (o.cmd === "shot") {
    const { cmd, view: views, cut: cuts, ...options } = o;
    await (await import("./shot.mjs")).shotCommand({ views, cuts, ...options });
  } else {
    const tasks = readTasks(at);
    if (o.cmd === "show") { if (tasks.has(o.id)) show(tasks.get(o.id), true); else end(1, `no task ${o.id}; run: model-tasks list --all`); }
    else {
      for (const t of tasks.values()) if (o.all || t.status !== "done") show(t);
      prints("", true);
    }
  }
} catch (e) {
  if (e instanceof Refused) (console.error(e.message), process.exitCode = 1); else if (e) { console.error(e); process.exitCode = 1; }
}
