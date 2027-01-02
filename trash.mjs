// The recycle bin. A model that the owner deletes is first only hidden: it is written down in deleted.json, and nothing else happens.
// Only with `trashDays` in config.json are its files really deleted, that many days later: exactly those that were on the list the
// owner saw, and only if each of them is still what it was. Whenever something is unclear, nothing is deleted and the bin says why.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createReadStream, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { locked } from "./tasks.mjs";

const run = promisify(execFile);
export const DAY = 86400000;
/** `trashDays` of the settings: a number above 0, or null, which means that files are never deleted. */
export const daysOf = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);

// ---- the list of what was deleted ----

/** The file cannot be read as a recycle bin. Then nothing is deleted and nothing is written over it. */
export class Damaged extends Error {}
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
export function readBin(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return { entries: {}, gone: [] }; throw new Damaged(e.message); }
  let bin;
  try { bin = JSON.parse(text); } catch (e) { throw new Damaged(e.message); }
  if (!isObject(bin) || !isObject(bin.entries) || !Object.values(bin.entries).every(isObject) || !Array.isArray(bin.gone)) throw new Damaged("not a recycle bin");
  return bin;
}
/** Change the list with nobody else at it, in this program or another one: `work` gets it as it is on the disk now. */
export function changeBin(file, work) {
  return locked({ tasks: file }, () => {
    const bin = readBin(file), before = JSON.stringify(bin);
    const result = work(bin);
    if (JSON.stringify(bin) !== before) { writeFileSync(file + ".new", JSON.stringify(bin, null, 1)); renameSync(file + ".new", file); }
    return result;
  });
}

// Which model an entry means. An STL is known by its place, "<project>/<path in it>", which is the same in every worktree of a project
// and does not change when the file is built again. `tag` is the folder of the settings for a folder of projects, and "" for
// one of worktrees: those hold copies of any project.
const near = (a, b) => !a || !b || a === b;
export const copyOf = (a, b) => a.info.key === b.info.key && (near(a.place[0], b.place[0]) || a.info.hash === b.info.hash);
export function holds(entry, hit) {
  if (Array.isArray(entry.ids) && entry.ids.includes(hit.info.id)) return true;
  if (hit.place) return Array.isArray(entry.places) && entry.places.some((p) => Array.isArray(p) && p[1] === hit.place[1] && near(p[0], hit.place[0]));
  // A print is known by its content; once saved in Lumina's library it is the same one. A figure that was made again has the same name.
  return Boolean(entry.sha && entry.sha === hit.sha && !(entry.work && hit.work)) || Boolean(entry.name && entry.name === nameOf(hit));
}
export const nameOf = ({ info }) => (info.figure ? JSON.stringify([info.title, info.series || "", info.label]) : null);

// ---- what belongs to a model ----

const inside = (p, dir) => p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const look = (p) => { try { return lstatSync(p); } catch { return null; } };
export const real = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
/** Which file this is, and that nobody touched it: its number on the drive, when it was made, its size, and when its content and its name or anything else last changed. */
export const signFrom = (s) => [s.ino, s.birthtimeNs, s.size, s.mtimeNs, s.ctimeNs].join(" ");
export const signOf = (p) => { try { return signFrom(lstatSync(p, { bigint: true })); } catch { return ""; } };
const names = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const SCRIPT = /\.(py|sh|js|mjs|cjs|ts|jscad|bat|ps1)$/i, SCAD = /\.scad$/i, CAD = /\.(scad|step|stp|f3d|fcstd|blend|jscad)$/i, WORDS = /\.(md|txt|html)$/i;
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Comments often mention other models, so they count as a use but not as a reason to delete.
const code = (file, text) => (/\.(py|sh|ps1)$/i.test(file) ? text.replace(/#.*$/gm, "") : text.replace(/\/\*[^]*?\*\//g, "").replace(/\/\/.*$/gm, ""));
const literal = (text, stem) => new RegExp(`(["'\`])${quote(stem)}\\1`).test(text);
function makes(file, text, stem) {
  const own = code(file, text);
  if (SCAD.test(file)) return literal(own, stem);
  return new RegExp(`(?<![\\p{L}\\p{N}_.-])${quote(stem)}\\.(stl|3mf|step|stp)(?![\\p{L}\\p{N}_])`, "iu").test(own) || (literal(own, stem) && /\.stl\b/i.test(own));
}
const mentions = (text, stem) => new RegExp(`(?<![\\p{L}\\p{N}_])${quote(stem)}(?![\\p{L}\\p{N}_])`, "u").test(text);
const beside = (name, stem) => name.startsWith(stem) && /^(\.[A-Za-z0-9]{1,8}|\.gcode\.3mf)$/i.test(name.slice(stem.length));

/** Looks at the files for one list. Made new each time, so that it sees them as they are now.
 *  `world`: { roots, drops, stores, folders, never, skip, skipInDrops, scads }, all real paths.
 *  roots: the folders with models. stores: folders in which the page keeps prints and versions. folders: others that the settings allow.
 *  drops: those of the roots in which every model is a file by itself (drops.mjs), with their own names of folders that are left out.
 *  never: this program, its data and the home folder. skip: names of folders that are not looked into. scads: every design that is known. */
export class Finder {
  constructor(world) { this.world = world; this.texts = new Map(); this.listings = new Map(); this.sets = new Map(); this.needed = new Map(); this.origins = new Map(); this.reached = new Map(); this.unread = []; }
  text(file) {
    if (!this.texts.has(file)) {
      let text = "";
      try { if (lstatSync(file).size < 2e7) text = readFileSync(file, "utf8"); else this.unread.push(file); } catch { this.unread.push(file); }
      this.texts.set(file, text);
    }
    return this.texts.get(file);
  }
  // Every file of a project, also in folders called archive, which the page itself leaves out.
  listing(dir) {
    if (!this.listings.has(dir)) {
      const files = [], folders = [dir];
      while (folders.length) {
        const at = folders.pop();
        let entries;
        try { entries = readdirSync(at, { withFileTypes: true }); } catch { this.unread.push(at); continue; }
        for (const e of entries) {
          if (e.name.startsWith(".") || (this.world.skip.has(e.name) && e.name !== "archive")) continue;
          if (e.isDirectory()) folders.push(path.join(at, e.name)); else if (e.isFile()) files.push(path.join(at, e.name));
        }
      }
      this.listings.set(dir, files);
    }
    return this.listings.get(dir);
  }
  sources(dir) { return this.listing(dir).filter((f) => (SCAD.test(f) || SCRIPT.test(f)) && !path.relative(dir, f).split(path.sep).includes("archive")); }
  // The designs that a design is made from: include <...>, use <...> and import("...").
  parts(file) {
    if (!SCAD.test(file)) return [];
    const found = [...code(file, this.text(file)).matchAll(/\b(?:include|use)\s*<([^>]+)>|\bimport\s*\(\s*(?:file\s*=\s*)?"([^"]+)"/g)].map((m) => m[1] || m[2]);
    return found.flatMap((f) => [path.dirname(file), ...this.world.roots].map((d) => path.resolve(d, f)).find((p) => look(p)?.isFile()) || []).map(real);
  }
  // The scripts and designs of its project that a script names or imports.
  scripts(file, projects) {
    if (!SCRIPT.test(file)) return [];
    const text = this.text(file);
    return projects.filter((d) => inside(file, d)).flatMap((d) => this.sources(d)).filter((f) => f !== file && (text.includes(path.basename(f)) || (SCRIPT.test(f) && new RegExp(`\\b(import|from|require)\\b.*\\b${quote(path.parse(f).name)}\\b`).test(text))));
  }
  closure(files) {
    const all = new Set(files), todo = [...files];
    while (todo.length) for (const p of this.parts(todo.pop())) if (!all.has(p)) { all.add(p); todo.push(p); }
    return all;
  }
  /** The files that belong to a model, each with the reason, which is always something that can be pointed at. */
  belongs(unit) {
    if (this.sets.has(unit)) return this.sets.get(unit);
    const found = new Map(), kept = [], add = (file, why) => { if (!found.has(file)) found.set(file, why); };
    for (const f of unit.own) add(f, "模型檔");
    for (const f of unit.slices) add(f, "切片檔");
    if (unit.stem && !unit.alone) for (const f of unit.own) for (const e of names(path.dirname(f))) if (e.isFile() && beside(e.name, unit.stem)) add(path.join(path.dirname(f), e.name), "同資料夾、同檔名");
    // An earlier export that a project put aside keeps its place: archive/<any name>/stl/lid.stl was stl/lid.stl.
    if (!unit.copy) for (const dir of unit.projects) for (const f of this.listing(dir)) {
      const parts = path.relative(dir, f).split(path.sep), i = parts.indexOf("archive");
      if (i >= 0 && [1, 2].some((n) => i + n < parts.length && found.has(path.join(dir, ...parts.slice(0, i), ...parts.slice(i + n))))) kept.push(f);
    }
    for (const f of kept) add(f, "封存的舊匯出檔");
    if (!unit.copy) {
      for (const f of unit.declared) add(f, "設定裡登記的");
      for (const f of unit.tune) add(f, "「調整尺寸」用的設計檔");
      if (unit.stem) for (const dir of unit.projects) for (const f of this.sources(dir)) if (makes(f, this.text(f), unit.stem)) add(f, "檔案裡寫著這個模型的名字");
      for (const f of this.closure([...found.keys()])) if (!/\.stl$/i.test(f) && unit.projects.some((d) => inside(f, d))) add(f, "上面的設計檔會用到"); // one from elsewhere may be anybody's library
      for (const f of unit.versions) add(f, "保留的舊版本");
    }
    this.sets.set(unit, found);
    return found;
  }
  // More than what belongs to it: for keeping something, a word in a comment is enough.
  needs(unit) {
    if (!this.needed.has(unit)) {
      const loose = unit.copy || !unit.stem ? [] : unit.projects.flatMap((dir) => this.sources(dir).filter((f) => mentions(this.text(f), unit.stem)));
      const all = new Set([...this.belongs(unit).keys(), ...loose]), todo = [...all];
      while (todo.length) { const f = todo.pop(); for (const p of [...this.parts(f), ...this.scripts(f, unit.projects)]) if (!all.has(p)) { all.add(p); todo.push(p); } }
      this.needed.set(unit, all);
    }
    return this.needed.get(unit);
  }
  /** Why `file` has to stay for another model: its name, or null. */
  usedBy(unit, file, folder) {
    if ([...this.needs(unit)].some((p) => p === file || (folder && inside(p, file)))) return unit.name;
    if (unit.copy || !unit.stem) return null;
    // When nothing says what that model is made from, it may be this.
    const source = (f) => SCRIPT.test(f) || CAD.test(f);
    for (const dir of unit.projects) {
      if (!inside(file, dir) || !(folder ? this.listing(dir).some((f) => source(f) && inside(f, file)) : source(file))) continue;
      const cad = this.listing(dir).some((f) => CAD.test(f));
      if (![...this.belongs(unit).keys()].some((f) => CAD.test(f) || (!cad && SCRIPT.test(f)))) return `${unit.name}？`;
    }
    return null;
  }
  /** Who still uses a file or folder of `unit`, by name: other models, and designs in other projects that are made from it, also by way of
   *  another design. The list for the owner and the end of the time both ask here, so that what was said to stay does stay. */
  users(unit, others, p, folder) {
    const mine = this.belongs(unit), own = (f) => mine.has(f) || (folder && inside(f, p)) || unit.projects.some((d) => inside(f, d));
    const strangers = this.world.scads.filter((f) => !own(f) && this.madeFrom(f).some((q) => q === p || (folder && inside(q, p))));
    // What is left over in its own project counts only while that project has another model: with the last one everything goes.
    const left = this.leftovers(unit, others, p, folder).filter((x) => !x.last).map((x) => x.file);
    return [...new Set([...others.map((o) => this.usedBy(o, p, folder)).filter(Boolean), ...[...strangers, ...left].map((f) => path.basename(f))])];
  }
  // The designs and scripts in the projects of `unit` that belong to no model and use `p`. `last`: no other model is in that project.
  leftovers(unit, others, p, folder) {
    const mine = this.belongs(unit), found = [], files = folder ? this.listing(p) : [p];
    for (const dir of unit.projects) for (const f of this.sources(dir)) {
      if (mine.has(f) || f === p || (folder && inside(f, p)) || others.some((o) => this.belongs(o).has(f))) continue;
      const names = SCRIPT.test(f) && files.some((q) => this.text(f).includes(path.basename(q)) && mentions(this.text(f), path.basename(q)));
      if (names || this.reach(f, dir).some((q) => q === p || (folder && inside(q, p)))) found.push({ file: f, last: !others.some((o) => o.projects.includes(dir)) });
    }
    return found;
  }
  // Everything in its project that a design or script includes or names, step by step.
  reach(file, dir) {
    if (!this.reached.has(file)) {
      const all = new Set([file]), todo = [file];
      while (todo.length) { const f = todo.pop(); for (const q of [...this.parts(f), ...this.scripts(f, [dir])]) if (!all.has(q)) { all.add(q); todo.push(q); } }
      all.delete(file);
      this.reached.set(file, [...all]);
    }
    return this.reached.get(file);
  }
  madeFrom(file) {
    if (!this.origins.has(file)) this.origins.set(file, [...this.closure([file])].filter((f) => f !== file));
    return this.origins.get(file);
  }
  // A folder on another drive than the one it is in is a drive of its own.
  drive(dir) { const up = path.dirname(dir); return up === dir || look(dir)?.dev !== look(up)?.dev; }
  /** Why this may never be deleted, or null. */
  forbidden(p, { folder = false, why = "" } = {}) {
    const { roots, drops = [], stores, folders, never } = this.world, s = look(p), declared = why === "設定裡登記的", archive = why === "封存的舊匯出檔";
    if (!s || real(p) !== p) return "不是一般的檔案";
    if (folder ? !s.isDirectory() : !s.isFile()) return "不是一般的檔案";
    if (folder && (this.drive(p) || [...roots, ...stores, ...never].some((d) => d === p || inside(d, p)))) return "這個資料夾不能刪";
    if (!folder && stores.some((d) => path.dirname(p) === d)) return null; // the page's own copies, named one by one
    const root = roots.filter((d) => inside(p, d)).sort((a, b) => b.length - a.length)[0];
    const allowed = declared && folders.some((d) => (folder && d === p) || inside(p, d));
    if (!root && !allowed) return "在設定的資料夾外面";
    const drop = drops.some((d) => inside(p, d)), skip = drop ? this.world.skipInDrops : this.world.skip;
    if (drop && why !== (folder ? "" : "模型檔")) return "這個資料夾不能刪"; // only the models in it, one by one, and folders that are then empty
    if (never.some((d) => inside(p, d) && !(root && inside(root, d)) && d !== this.world.home)) return "這個資料夾不能刪";
    if (!declared && path.relative(root, p).split(path.sep).some((n) => n.startsWith(".") || (skip.has(n) && !(archive && n === "archive")))) return "在略過的資料夾裡";
    return null;
  }
  /** The list for one model: what goes, what stays because others use it, and what may belong to it without anything that says so. */
  plan(unit, others) {
    const going = [], shared = [], loose = [], mine = this.belongs(unit);
    for (const [p, why] of mine) {
      const s = look(p), folder = Boolean(s?.isDirectory()), bad = this.forbidden(p, { folder, why });
      if (!s) { if (why === "設定裡登記的") loose.push({ path: p, why: "登記的檔案不在" }); continue; }
      if (bad) { loose.push({ path: p, why: bad, own: why === "模型檔" }); continue; }
      const by = this.users(unit, others, p, folder);
      (by.length ? shared : going).push({ path: p, why, ...(folder && { folder: true }), ...(by.length && { by }) });
    }
    // A file in a folder that goes as a whole is not listed again.
    const whole = going.filter((x) => x.folder).map((x) => x.path), covered = (x) => whole.some((d) => inside(x.path, d));
    const kept = going.filter((x) => !covered(x) || x.why === "模型檔");
    // A leftover that loses a file it uses is named, with that file.
    const loses = new Map();
    for (const x of kept) for (const { file } of this.leftovers(unit, others, x.path, Boolean(x.folder))) if (!covered({ path: file })) loses.set(file, [...(loses.get(file) || []), path.basename(x.path)]);
    for (const [file, used] of loses) loose.push({ path: file, why: `用到會刪除的檔案：${used.join("、")}` });
    for (const dir of unit.copy ? [] : unit.projects) {
      const taken = new Set([...going, ...shared, ...loose].map((x) => x.path));
      for (const f of this.listing(dir)) {
        if (taken.has(f) || whole.some((d) => inside(f, d))) continue;
        const name = path.basename(f), same = name === unit.stem || (name.startsWith(unit.stem) && /^[._ -]/.test(name.slice(unit.stem.length)));
        if (others.some((o) => this.belongs(o).has(f))) continue;
        if (same) loose.push({ path: f, why: "檔名像這個模型" });
        else if ((SCAD.test(f) || SCRIPT.test(f) || WORDS.test(f)) && mentions(this.text(f), unit.stem)) loose.push({ path: f, why: "裡面提到這個模型" });
      }
      const rest = this.listing(dir).filter((f) => !going.some((x) => x.path === f || (x.folder && inside(f, x.path))));
      if (rest.length && !whole.includes(dir) && !others.some((o) => [...this.belongs(o).keys()].some((f) => inside(f, dir)))) loose.push({ path: dir, why: "這個專案資料夾沒有別的模型，但還有其他檔案" });
    }
    if (!unit.copy && !unit.alone && !unit.declared.length && ![...mine.keys()].some((f) => CAD.test(f) || SCRIPT.test(f))) loose.push({ path: "", why: "沒有登記設計檔在哪裡" });
    return { going: kept, shared, loose, empty: this.emptied(kept) };
  }
  // The folders that a file is in, up to the folder with the models, as far as they may be deleted.
  above(p, why) {
    const all = [];
    for (let d = path.dirname(p); this.world.roots.some((r) => inside(d, r)) && !this.forbidden(d, { folder: true, why: why === "封存的舊匯出檔" ? why : "" }); d = path.dirname(d)) all.push(d);
    return all;
  }
  // Folders that have nothing left in them afterwards.
  emptied(going) {
    const gone = new Set(going.map((x) => x.path)), empty = [];
    for (const x of going) for (const d of this.above(x.path, x.why)) {
      if (gone.has(d)) break;
      let left;
      try { left = readdirSync(d).filter((n) => n !== ".DS_Store" && !gone.has(path.join(d, n))); } catch { break; }
      if (left.length) break;
      gone.add(d); empty.push(d);
    }
    return empty;
  }
}

// ---- what exactly is in a file or folder ----

export async function hashOf(file) {
  const h = createHash("sha256");
  for await (const part of createReadStream(file)) h.update(part);
  return h.digest("hex");
}
const PLAIN = new Set([".DS_Store", path.join(".git", "index"), path.join(".git", "FETCH_HEAD")]); // written again just by looking
/** Everything in a folder. Links are taken as links and never followed. Throws for a drive inside it, or something that is neither. */
export async function contentsOf(dir, hashes = true) {
  const files = [], dirs = [], { dev } = lstatSync(dir);
  const walk = async (rel) => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = path.join(rel, e.name), s = lstatSync(path.join(dir, at));
      if (s.dev !== dev) throw new Error(`${at} is on another drive`);
      if (s.isDirectory()) { dirs.push(at); await walk(at); } else if (s.isSymbolicLink()) files.push({ rel: at, s, hash: "link " + readlinkSync(path.join(dir, at)) });
      else if (s.isFile()) files.push({ rel: at, s, hash: PLAIN.has(at) || e.name === ".DS_Store" ? "" : hashes ? await hashOf(path.join(dir, at)) : `${s.size} ${s.mtimeMs}` });
      else throw new Error(`${at} is not a file`);
    }
  };
  await walk("");
  return { files, dirs };
}
export const digestOf = ({ files, dirs }) => createHash("sha256").update(JSON.stringify([files.filter((f) => f.hash).map((f) => [f.rel, f.hash]), dirs])).digest("hex");

// Git: what is known about a path. Only reads, and does not even refresh the index.
// A git hook, for one, sets GIT_DIR and others, and then every git command is about that repository, wherever it is started.
const plainEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))), GIT_OPTIONAL_LOCKS: "0" });
const git = async (dir, ...args) => (await run("git", ["-c", "core.fsmonitor=false", "-C", dir, ...args], { encoding: "utf8", maxBuffer: 5e7, timeout: 20000, env: plainEnv() })).stdout;
function repoOf(p) { for (let d = p; ; d = path.dirname(d)) { if (look(path.join(d, ".git"))) return d; if (path.dirname(d) === d) return null; } }
/** "": not in git. "saved": git has it as it is now. "unsaved": in a repository, but git does not have this content. "only": a repository whose history is nowhere else. */
export async function gitOf(p, folder, cache = new Map()) {
  const repo = repoOf(folder ? p : path.dirname(p));
  if (!repo) return "";
  if (!cache.has(repo)) cache.set(repo, (async () => {
    try {
      const [files, dirty] = await Promise.all([git(repo, "ls-files", "-z"), git(repo, "status", "--porcelain", "-z", "--untracked-files=no")]);
      const [remote, ahead, stash] = await Promise.all([git(repo, "remote"), git(repo, "log", "--branches", "--not", "--remotes", "-1", "--format=%H"), git(repo, "stash", "list")]);
      return { files: new Set(files.split("\0")), dirty: new Set(dirty.split("\0").map((l) => l.slice(3))), alone: !remote.trim() || Boolean(ahead.trim() || stash.trim() || dirty.trim()) };
    } catch { return { files: new Set(), dirty: new Set(), alone: true }; } // not known, so the careful answer
  })());
  const { files, dirty, alone } = await cache.get(repo);
  if (folder && repo === p) return alone || (await git(repo, "status", "--porcelain").catch(() => "?")).trim() ? "only" : "saved";
  const rel = path.relative(repo, p).split(path.sep).join("/");
  if (folder) return [...files].some((f) => f.startsWith(rel + "/")) && !(await git(repo, "status", "--porcelain", "--ignored", "--", rel).catch(() => "?")).trim() ? "saved" : "unsaved";
  return files.has(rel) && !dirty.has(rel) ? "saved" : "unsaved";
}
// Another worktree keeps its history in this repository.
const hasWorktrees = (dir) => names(path.join(dir, ".git", "worktrees")).length > 0;

/** Sizes for the list the owner reads, and a code that changes when anything on it does. */
export async function describe(plan) {
  const cache = new Map(), stamp = [];
  for (const x of [...plan.going, ...plan.shared]) {
    if (x.folder) {
      const all = hasWorktrees(x.path) ? null : await contentsOf(x.path, false).catch(() => null);
      if (!all) { // another worktree needs this repository, or there is something in it that is not a file
        for (const k of ["going", "shared"]) plan[k] = plan[k].filter((y) => y !== x);
        plan.loose.push({ path: x.path, why: "這個資料夾不能刪" });
        continue;
      }
      Object.assign(x, { files: all.files.length, bytes: all.files.reduce((n, f) => n + f.s.size, 0) });
      stamp.push([x.path, digestOf(all), x.by]);
    } else { const s = lstatSync(x.path); x.bytes = s.size; stamp.push([x.path, s.size, s.mtimeMs, x.by]); }
    x.git = await gitOf(x.path, x.folder, cache);
  }
  plan.code = createHash("sha256").update(JSON.stringify([stamp, plan.empty])).digest("hex").slice(0, 32);
  return plan;
}
/** The list as it is kept in the bin: with the content of everything on it, and the folder each thing is in, to know a missing drive from a missing file. */
export async function seal(plan, bases) {
  const keep = async ({ path: p, why, folder, by }) => {
    const base = bases.filter((d) => d === p || inside(p, d)).sort((a, b) => b.length - a.length)[0];
    if (!base) throw new Error(`${p} is outside every folder`);
    const at = folder && base === p ? path.dirname(p) : base, b = statSync(at);
    return { path: p, why, ...(folder && { folder: true }), ...(by && { by }), base: at, ino: b.ino, ...(lstatSync(p).dev !== b.dev && { drive: true }), hash: folder ? digestOf(await contentsOf(p)) : await hashOf(p) };
  };
  const all = async (list) => { const out = []; for (const x of list) out.push(await keep(x)); return out; };
  return { items: await all(plan.going), shared: await all(plan.shared), empty: plan.empty };
}

// ---- the end of the time ----

const isItem = (x) => isObject(x) && [x.path, x.base].every((p) => typeof p === "string" && path.isAbsolute(p) && path.normalize(p) === p) && /^[0-9a-f]{64}$/.test(x.hash) && typeof x.ino === "number" && typeof x.why === "string";
/** When the files of an entry may go, or null: it has no list (only hidden), or the entry is damaged. */
export function dueAt(entry, days) {
  const { at, plan } = entry;
  if (!daysOf(days) || !daysOf(entry.days) || !Number.isFinite(at) || at <= 0 || !isObject(plan)) return null;
  if (![plan.items, plan.shared].every((l) => Array.isArray(l) && l.every(isItem)) || !Array.isArray(plan.empty) || !plan.empty.every((p) => typeof p === "string") || !plan.items.some((x) => x.why === "模型檔")) return null;
  return at + Math.max(days, entry.days) * DAY; // never sooner than the owner was told
}
class Stay extends Error {} // with the reason, in the words of the page
const sign = (s) => `${s.dev} ${s.ino} ${s.size} ${s.mtimeMs} ${s.ctimeMs}`;

/** Look at everything on the list again. Returns what can be deleted now; throws Stay when nothing may be.
 *  `unit`: the model as it is now. `others`: every other model on the page or in the bin. */
export async function inspect(entry, finder, others, unit) {
  const { items, shared } = entry.plan, say = (p) => path.basename(p), go = [];
  for (const d of finder.world.roots) if (!look(d) || !canRead(d)) throw new Stay("檔案所在的磁碟沒有接上，晚點會再試");
  const listed = new Set(items.filter((x) => x.why === "模型檔").map((x) => x.path)), fresh = unit.own.find((p) => !listed.has(p));
  if (fresh) throw new Stay(`放進回收區之後有新的檔案，所以沒有刪：${say(fresh)}`);
  // In a drop folder the owner moves and renames files by hand, so a file with the name and the content of the deleted one may be another one, which was kept.
  // `sign` says which one was deleted. Without it nothing is deleted.
  const own = (x) => x.why === "模型檔", hand = entry.sign !== undefined || items.some((x) => own(x) && (finder.world.drops || []).some((d) => inside(x.path, d)));
  for (const x of hand ? items.filter(own) : []) if (typeof entry.sign !== "string" || !entry.sign || (look(x.path) && signOf(x.path) !== entry.sign)) throw new Stay(`這個位置的檔案不一定是當時刪除的那一個，所以沒有刪：${say(x.path)}`);
  for (const x of [...items, ...shared]) {
    const s = look(x.path), b = (() => { try { return statSync(x.base); } catch { return null; } })();
    if (!b || b.ino !== x.ino) throw new Stay("檔案所在的磁碟沒有接上，晚點會再試");
    if (!s) { if (x.drive) throw new Stay("檔案所在的磁碟沒有接上，晚點會再試"); continue; } // somebody deleted it already
    const [by] = finder.users(unit, others, x.path, Boolean(x.folder));
    if (by && x.why === "模型檔") throw new Stay(`還有別的模型或設計檔在用它的檔案：${by}`);
    if (by) continue;
    if (finder.forbidden(x.path, { folder: Boolean(x.folder), why: x.why }) || (x.folder && hasWorktrees(x.path))) throw new Stay(`這個檔案現在不能刪：${say(x.path)}`);
    try {
      if (x.folder) {
        const all = await contentsOf(x.path);
        if (digestOf(all) !== x.hash) throw new Stay(`放進回收區之後改過，所以沒有刪：${say(x.path)}`);
        go.push({ ...x, all, s, above: finder.above(x.path, x.why) });
      } else {
        if (await hashOf(x.path) !== x.hash) throw new Stay(`放進回收區之後改過，所以沒有刪：${say(x.path)}`);
        go.push({ ...x, s, ...(hand && own(x) && { sign: entry.sign }), above: finder.above(x.path, x.why) });
      }
      accessSync(path.dirname(x.path), constants.W_OK);
    } catch (e) { if (e instanceof Stay) throw e; throw new Stay(`刪不掉，晚點會再試：${say(x.path)}`); }
  }
  if (finder.unread.length) throw new Stay("有檔案讀不到，不能確定別的模型有沒有在用，晚點會再試");
  return go;
}
const canRead = (d) => { try { readdirSync(d); return true; } catch { return false; } };

/** Delete what `inspect` allowed. Runs in one go: nothing else in this program happens in between, and the lock keeps other programs away.
 *  First everything is looked at once more, and only then is the first file deleted. The model's own files go last. Returns whether it is finished. */
export function erase(file, id, entry, go, log, now = Date.now()) {
  return changeBin(file, (bin) => {
    const mine = Object.hasOwn(bin.entries, id) ? bin.entries[id] : null;
    if (!mine || JSON.stringify(mine) !== JSON.stringify(entry)) return false; // put back, or changed, a moment ago
    const same = (p, s) => { const n = look(p); return n && sign(n) === sign(s) && real(path.dirname(p)) === path.dirname(p); };
    for (const x of go) {
      const changed = !same(x.path, x.s) || (x.sign && signOf(x.path) !== x.sign) || (x.folder && x.all.files.some((f) => !same(path.join(x.path, f.rel), f.s)));
      if (changed) { mine.stays = `放進回收區之後改過，所以沒有刪：${path.basename(x.path)}`; return false; }
    }
    const failed = [], remove = (p) => { try { unlinkSync(p); log(p); return true; } catch (e) { if (e.code === "ENOENT") return true; failed.push(p); return false; } };
    const rmdir = (d) => { try { rmdirSync(d); log(d + path.sep); } catch { /* not empty, or not ours to delete: it stays */ } };
    for (const x of go.sort((a, b) => (a.why === "模型檔") - (b.why === "模型檔"))) {
      if (x.why === "模型檔" && failed.length) break;
      if (!x.folder) { if (remove(x.path)) drop(x); continue; }
      const left = x.all.files.filter((f) => !remove(path.join(x.path, f.rel)));
      for (const d of [...x.all.dirs].reverse()) rmdir(path.join(x.path, d));
      rmdir(x.path);
      if (!left.length && !look(x.path)) drop(x);
      else { // the rest is tried again, and is still compared
        const dirs = x.all.dirs.filter((d) => look(path.join(x.path, d)));
        for (const l of [mine.plan.items, mine.plan.shared]) for (const y of l) if (y.path === x.path) y.hash = digestOf({ files: left, dirs });
        if (!left.length) failed.push(x.path);
      }
    }
    function drop(x) { for (const k of ["items", "shared"]) mine.plan[k] = mine.plan[k].filter((y) => y.path !== x.path); }
    if (failed.length) { mine.stays = `刪不掉，晚點會再試：${path.basename(failed[0])}`; return false; }
    // Folders with nothing left in them, from the inside out. Also one whose last other file belonged to a model that went earlier.
    for (const d of [...new Set(go.flatMap((x) => x.above))].sort((a, b) => b.length - a.length)) {
      if (!look(d)?.isDirectory() || real(d) !== d) continue;
      const left = names(d).map((e) => e.name);
      if (left.length === 1 && left[0] === ".DS_Store") try { unlinkSync(path.join(d, ".DS_Store")); } catch { /* then the folder stays */ }
      if (left.every((n) => n === ".DS_Store")) rmdir(d);
    }
    delete bin.entries[id];
    bin.gone = [...bin.gone, { ...entry.info, at: now, ids: entry.ids }].slice(-500); // so that its tasks can say what happened
    return true;
  });
}
/** Write down why an entry stays. */
export function stays(file, id, why) {
  changeBin(file, (bin) => { if (Object.hasOwn(bin.entries, id) && bin.entries[id].stays !== why) bin.entries[id].stays = why; });
}
export { Stay };
