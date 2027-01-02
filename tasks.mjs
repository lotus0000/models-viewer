// The shared task list, the marks drawn on models and the print records: the one place that reads and writes them.
// Used by the page's server, by the model-tasks command and by the MCP server, often at the same time.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const STATUSES = ["todo", "doing", "review", "done"], TYPES = ["change", "review", "note"], OWNER = "主人";
export const RESULTS = { good: "合用", adjust: "要調整", failed: "失敗" };
// Something the caller can put right.
export class Refused extends Error {}

/** Where everything is: beside the program's own records unless the environment says otherwise. */
export function places(env = process.env, home = path.join(homedir(), ".config", "models-viewer")) {
  const tasks = env.MODEL_TASKS_FILE || path.join(home, "tasks.jsonl");
  return { tasks, deleted: path.join(path.dirname(tasks), "deleted.json"), drops: path.join(path.dirname(tasks), "drops.json"), printlog: env.MODELS_PRINTLOG || path.join(home, "printlog"), marks: env.MODELS_MARKS || path.join(home, "marks") };
}
const read = (file) => { try { return readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

// Every line is something that happened to a task. Returns the tasks as they are now, by number.
const given = (x) => (Array.isArray(x) ? x.length > 0 : Boolean(x)), kept = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== "" && x !== null));
export function fold(events) {
  const tasks = new Map();
  for (const e of events) {
    if (!Number.isInteger(e?.task)) continue; // a line that was damaged
    const t = tasks.get(e.task) || { id: e.task, title: "", project: "", models: [], status: "todo", hold: {}, next: "", ask: [], answers: {}, log: [] };
    if (e.status && e.status !== t.status) t.next = "";
    for (const k of ["title", "project", "models", "status", "next", "ask"]) if (given(e[k])) t[k] = e[k];
    t.hold = t.status === "done" ? {} : kept({ ...t.hold, ...e.hold });
    t.answers = kept({ ...t.answers, ...e.answers });
    t.log.push(e);
    tasks.set(e.task, t);
  }
  return tasks;
}
export const readTasks = (at) => fold((read(at.tasks) || "").split("\n").map(parse));

// Only one program at a time may add a line. The system holds the lock (SQLite asks it for one, on every system), so it is
// gone when the program that had it is: nothing is left to clean up after a crash.
let sqlite;
async function locks() {
  if (sqlite) return;
  const say = process.emitWarning; // Node 22 calls its SQLite experimental, on the error output of every command
  process.emitWarning = () => {};
  try { sqlite = await import("node:sqlite"); } finally { process.emitWarning = say; }
}
await locks();
export function locked(at, work, patience = 10000) {
  mkdirSync(path.dirname(at.tasks), { recursive: true });
  const lock = new sqlite.DatabaseSync(at.tasks + ".lock");
  try {
    lock.exec(`PRAGMA busy_timeout = ${patience}`);
    try { lock.exec("BEGIN EXCLUSIVE"); } catch (e) { throw /locked|busy/.test(e.message) ? new Error("another program has been writing tasks for too long; try again") : e; }
    return work();
  } finally { lock.close(); }
}
/** Keep a file locked until this program ends. Returns false when another program has it. */
export function hold(file) {
  const lock = new sqlite.DatabaseSync(file);
  try { lock.exec("BEGIN EXCLUSIVE"); } catch (e) { lock.close(); if (/locked|busy/.test(e.message)) return false; throw e; }
  held.push(lock); // closed when it is forgotten, so it is not
  return true;
}
const held = [];
// JSON the way the older lines have it.
const line = (x) => (Array.isArray(x) ? `[${x.map(line).join(", ")}]` : x && typeof x === "object" ? `{${Object.entries(x).map(([k, v]) => `${JSON.stringify(k)}: ${line(v)}`).join(", ")}}` : JSON.stringify(x));
function append(file, event) {
  // A writer that died in the middle of a line leaves its beginning, which never counted.
  const size = existsSync(file) ? statSync(file).size : 0, last = Buffer.alloc(1);
  let start = "";
  if (size) {
    const f = openSync(file, "r");
    try { readSync(f, last, 0, 1, size - 1); } finally { closeSync(f); }
    if (last[0] !== 10) {
      const all = readFileSync(file), from = all.lastIndexOf(10) + 1;
      if (parse(all.toString("utf8", from))) start = "\n"; else truncateSync(file, from);
    }
  }
  appendFileSync(file, start + line(event) + "\n");
}
// 2026-12-25T17:00:00+08:00
export function clock(date = new Date()) {
  const two = (n) => String(n).padStart(2, "0"), away = -date.getTimezoneOffset(), off = Math.abs(away);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}${away < 0 ? "-" : "+"}${two(Math.floor(off / 60))}:${two(off % 60)}`;
}
export function questions(ask) {
  if (!Array.isArray(ask) || !ask.every((a) => a && a.id && a.label && (["mm", "cm"].includes(a.unit) || Array.isArray(a.options))) || new Set(ask.map((a) => a.id)).size !== ask.length) {
    throw new Refused("--ask needs a list, each with its own id, a label, and a unit (mm or cm) or options");
  }
  return ask;
}
/** Add a task (no id), or something that happened to one. Returns the task as it is then. */
export function writeTask(at, { id, title = "", by, type, text = "", status, project, models, hold, ready, next, ask, answers, marks, when }, patience) {
  const stem = (m) => m.replace(/\.stl$/, "");
  by = by.trim(); title = title.trim();
  if (!by || (id === undefined && !title)) throw new Refused("--by and the title can't be empty");
  if (status && !STATUSES.includes(status)) throw new Refused(`no status "${status}"`);
  const held = { ...hold, ...Object.fromEntries((ready || []).map((m) => [stem(m), ""])) };
  if (given(ask)) questions(ask);
  return locked(at, () => {
    const tasks = readTasks(at);
    if (id !== undefined && !tasks.has(id)) throw new Refused(`no task ${id}; run: model-tasks list --all`);
    const e = { task: id ?? Math.max(0, ...tasks.keys()) + 1, by, type: id === undefined ? "add" : type, at: when || clock(), text };
    if (id === undefined) Object.assign(e, { title, status: status || "todo" }); else if (status) e.status = status;
    if (marks) e.marks = marks;
    if (next?.trim()) e.next = next.trim();
    if (ask) e.ask = ask;
    if (answers) e.answers = answers;
    if (project) e.project = project;
    if (models?.length) e.models = models.map(stem);
    if (Object.keys(held).length) e.hold = held;
    append(at.tasks, e);
    return fold([...(tasks.get(e.task)?.log || []), e]).get(e.task);
  }, patience);
}

const whole = (file, body) => { writeFileSync(file + ".new", body); renameSync(file + ".new", file); };
/** The places marked on a model ({ text, marks, shots: file names }), or null when the file is gone. */
export const readMarks = (at, id) => (/^[0-9a-f]{16}$/.test(id) ? parse(read(path.join(at.marks, `${id}.json`))) : null);
/** Save marks with their pictures and run `then` with them saved. If that fails, nothing of them stays. */
export function writeMarks(at, id, { photos, ...doc }, then) {
  const shots = photos.map((_, i) => `${id}-${i + 1}.jpg`);
  mkdirSync(at.marks, { recursive: true });
  try {
    photos.forEach((p, i) => writeFileSync(path.join(at.marks, shots[i]), p));
    whole(path.join(at.marks, `${id}.json`), JSON.stringify({ open: doc.open, text: doc.text, shots, marks: doc.marks }));
    return then();
  } catch (e) {
    for (const f of [...shots, `${id}.json`]) rmSync(path.join(at.marks, f), { force: true });
    throw e;
  }
}
/** log.json: what came out of the printer, by model. plates.json: which plates of a figure are printed. */
export const readPrints = (at, name = "log.json") => JSON.parse(read(path.join(at.printlog, name)) || "{}");
/** What a print record is called. Those of files in the drop folders are kept by the model's id, which stays when the file gets another name. */
export function printName(at, key) {
  const id = key.match(/^drop\/([0-9a-f]{16})$/)?.[1], file = id && Object.values(parse(read(at.drops) || "{}") || {}).find((r) => r?.id === id);
  return file ? `${file.title}/${file.stem}` : key;
}
export function writePrints(at, name, data) {
  mkdirSync(at.printlog, { recursive: true });
  whole(path.join(at.printlog, name), JSON.stringify(data, null, 1));
}
