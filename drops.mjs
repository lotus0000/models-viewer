// Folders in which the owner puts files by hand (`dropFolders` in config.json). Every .stl and .3mf in them is a model by itself.
// This looks at the folders, waits until a file has arrived whole, has it made ready by convert.mjs, and remembers which file is which
// in drops.json, so that a model keeps its tasks, marks and print records when its file gets another name or place.
// The files themselves are only read.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { MADE } from "./convert.mjs";
import { hashOf, signFrom, signOf } from "./trash.mjs";

const SETTLED = 1500; // ms that the size and time of a file must stay the same
const PATIENCE = 30000; // the same for a file that ends too early: a slow copy may stand still for a while
const TIME = 120000; // for making one file ready
const AGAIN = 60000; // a file that could not be read is tried again
const UNFINISHED = /\.(download|crdownload|part|partial|opdownload)$/i; // Safari's downloads are folders
// Of two signs (trash.mjs): the same file, perhaps under another name; and alike in everything but the number that the drive gives a file.
const sameFile = (a = "", b = "") => !a.startsWith("0 ") && a.split(" ").length === 5 && a.slice(0, a.lastIndexOf(" ")) === b.slice(0, b.lastIndexOf(" "));
const alike = (a = "", b = "") => a.includes(" ") && a.slice(a.indexOf(" ")) === b.slice(b.indexOf(" "));
const nfc = (s) => s.normalize("NFC"); // a Mac may keep é as two characters
const inside = (p, dir) => p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** `dropFolders` of the settings: a path, { dir, name }, or a list of them. */
export function foldersOf(given) {
  const all = [], names = new Set();
  for (const x of [given ?? []].flat()) {
    const dir = typeof x === "string" ? x : x?.dir;
    if (typeof dir !== "string" || !path.isAbsolute(dir)) { if (x) console.error("dropFolders needs full paths, not", JSON.stringify(x)); continue; }
    const own = nfc((typeof x.name === "string" && x.name.trim()) || path.basename(path.resolve(dir)) || "3D");
    let name = own;
    for (let n = 2; names.has(name); n++) name = `${own} (${n})`;
    names.add(name);
    all.push({ dir: path.resolve(dir), name });
  }
  return all;
}
// What a file is called: its group (the folder it is in), the name that tasks use for it, and its whole name.
const describe = (folder, rel) => {
  const parts = nfc(rel).split(path.sep), label = parts.pop();
  return { title: [folder.name, ...parts].join("／"), stem: label.replace(/\.stl$/i, ""), label };
};
// Does the file end where it says it ends? Only looks at its beginning and end.
async function complete(file, size) {
  const f = await open(file);
  try {
    const at = async (from, length) => { const b = Buffer.alloc(length); return b.subarray(0, (await f.read(b, 0, length, from)).bytesRead); };
    const tail = await at(Math.max(0, size - 65557), Math.min(size, 65557));
    if (/\.3mf$/i.test(file)) return tail.includes("PK\x05\x06", 0, "latin1");
    const head = await at(0, 84);
    return (head.length === 84 && size === 84 + 50 * head.readUInt32LE(80)) || /endsolid[^\n]*\s*$/.test(tail.toString("latin1"));
  } finally { await f.close(); }
}

/** Which tasks follow the files that were renamed or moved. `files`: { title, stem, was: [[title, stem], ...] }, the ones that are there now.
 *  A task follows when all its models do, and to one and the same folder. Returns what has to be written to them. */
export function followers(tasks, files) {
  const key = (title, stem) => JSON.stringify([title, stem]), now = new Set(files.map((f) => key(f.title, f.stem))), moved = new Map();
  for (const f of files) for (const [title, stem] of f.was || []) if (!now.has(key(title, stem))) moved.set(key(title, stem), f);
  const out = [];
  for (const t of tasks) {
    const to = (stem) => (now.has(key(t.project, stem)) ? { title: t.project, stem } : moved.get(key(t.project, stem)));
    let all = t.models.map(to);
    if (!all.length) { // about a whole folder: it follows when the folder is empty and everything in it went to one other place
      if (files.some((f) => f.title === t.project)) continue;
      all = [...moved].filter(([k]) => JSON.parse(k)[0] === t.project).map(([, f]) => f);
    }
    if (!all.length || !all.every(Boolean) || new Set(all.map((f) => f.title)).size > 1) continue;
    const title = all[0].title, models = t.models.length ? all.map((f) => f.stem) : [], name = (stem) => to(stem)?.stem ?? stem;
    if (title === t.project && models.join("\n") === t.models.join("\n")) continue;
    const hold = {};
    for (const [stem, why] of Object.entries(t.hold)) if (name(stem) !== stem) Object.assign(hold, { [stem]: "", [name(stem)]: why });
    out.push({ id: t.id, project: title, models, ...(Object.keys(hold).length && { hold }), ...(t.ask.some((a) => a.model && name(a.model) !== a.model) && { ask: t.ask.map((a) => (a.model ? { ...a, model: name(a.model) } : a)) }),
      from: [t.project, ...t.models], to: [title, ...models] });
  }
  return out;
}

export class Drops {
  /** folders: from foldersOf(). file: drops.json. cache: where the results go. meshes: where the page's mesh files are. skip: names of folders
   *  that are left out. others: folders with models that are listed already. taken(id): this model is in the recycle bin or was deleted for good.
   *  binned(id): the sign of the file that was deleted on the page, as long as that model is in the bin.
   *  moved(files): called after a file was recognised at another place. */
  constructor({ folders, file, cache, meshes, skip = [], others = [], taken = () => false, binned = () => undefined, moved = () => {} }) {
    Object.assign(this, { file, cache, meshes, taken, binned, moved, skip: new Set(skip), others: new Set(others), folders: folders.map((f) => ({ ...f, sure: false, missing: false, unread: false })) });
    this.files = new Map(); this.designs = []; this.unread = []; this.looking = null; this.lookedAt = 0; this.reading = Promise.resolve(); this.making = Promise.resolve(); this.results = new Map(); this.working = 0; this.timer = null;
    this.records = {};
    try { this.records = JSON.parse(readFileSync(file, "utf8")) || {}; } catch (e) {
      if (e.code !== "ENOENT") { console.error("drops.json", e.message); try { renameSync(file, file + ".damaged"); } catch { /* it is written again all the same */ } }
    }
  }
  /** Look at the folders, unless somebody did a moment ago. */
  look(now = false) {
    if (this.looking) return now ? this.looking.then(() => this.look(true)) : this.looking;
    if (!now && Date.now() - this.lookedAt < this.rest) return Promise.resolve();
    const began = Date.now();
    return (this.looking = this.#look().catch((e) => console.error("drop folder", e.message)).finally(() => { this.looking = null; this.lookedAt = Date.now(); this.rest = Math.max(700, (this.lookedAt - began) * 10); }));
  }
  rest = 700;
  async #walk(folder, dir, found) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) {
      if (e.code === "ENOENT" && dir !== folder.dir) return; // a folder that went away just now
      folder.sure = false;
      if (dir === folder.dir) Object.assign(folder, { missing: e.code === "ENOENT", unread: e.code !== "ENOENT" });
      if (e.code !== "ENOENT") this.unread.push(dir);
      return;
    }
    await Promise.all(entries.map(async (e) => {
      if (e.name.startsWith(".") || e.name.startsWith("~$")) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return this.skip.has(e.name) || UNFINISHED.test(e.name) || this.others.has(p) || this.folders.some((f) => f.dir === p) ? undefined : this.#walk(folder, p, found);
      if (!e.isFile()) return; // also a link
      if (/\.scad$/i.test(e.name)) this.designs.push(p);
      if (!/\.(stl|3mf)$/i.test(e.name)) return;
      const [s, exact] = await Promise.all([stat(p), lstat(p, { bigint: true })]).catch(() => []);
      if (s?.size) found.set(p, { file: p, folder, rel: path.relative(folder.dir, p), size: s.size, mtime: s.mtimeMs, sign: signFrom(exact), tag: `${s.size}:${s.mtimeMs}` }); // an empty one is a place kept by a browser
    }));
  }
  async #look() {
    const found = new Map(), now = Date.now();
    this.designs = []; this.unread = [];
    for (const folder of this.folders) { Object.assign(folder, { sure: true, missing: false, unread: false }); await this.#walk(folder, folder.dir, found); }
    this.found = found;
    let changed = false;
    for (const [p, f] of found) {
      const old = this.files.get(p), rec = Object.hasOwn(this.records, p) ? this.records[p] : null;
      const other = Boolean(rec && this.#other(f, rec)); // its model was deleted on the page, and this is not that file: it may be one that the owner kept
      if (old?.sign === f.sign && old.tag === f.tag && !(other && old.ready?.id === rec.id)) continue;
      const entry = { ...f, ...describe(f.folder, f.rel), since: now, ready: other ? null : old?.ready || null, not: other ? rec.id : old?.not };
      this.files.set(p, entry); // while a file is replaced, its model stays as it was
      if (old && !other) continue;
      // Known from before this program started, or the same file (not a copy) under another name: nothing to wait for.
      const was = rec?.sign === f.sign ? rec : Object.entries(this.records).find(([q, r]) => q !== p && sameFile(r.sign, f.sign) && this.#left(q))?.[1];
      if (was) { this.#know(entry, was.hash); changed = true; }
    }
    for (const p of this.files.keys()) if (!found.has(p)) this.files.delete(p);
    for (const [p, r] of Object.entries(this.records)) {
      if (found.has(p) || r.gone || !this.folders.some((f) => f.sure && inside(p, f.dir))) continue;
      r.gone = now; changed = true;
    }
    if (changed) this.#save();
    for (const entry of this.files.values()) {
      const known = entry.ready?.sign === entry.sign;
      if (entry.busy || (known && entry.ready.made) || entry.failed > now - AGAIN) continue;
      if (known || now - entry.since >= SETTLED) this.#arrived(entry);
    }
    if (!this.working) await this.#tidy();
    clearTimeout(this.timer);
    if (this.pending) this.timer = setTimeout(() => this.look(), SETTLED / 2).unref();
  }
  // The model of `rec` was deleted on the page. Is the file at its place now another one than that? The same name and content are not enough:
  // it may be a copy that the owner kept. Any doubt counts as yes, and then the file is a model of its own, in view.
  #other(f, rec) {
    if (!this.taken(rec.id)) return false;
    if (rec.gone || this.binned(rec.id) !== f.sign) return true;
    // Some drives number files by their name and do not write down a renaming. There, a file just like this one that is missing since the last look may be this one.
    return Object.entries(this.records).some(([p, r]) => p !== f.file && !r.gone && r.hash === rec.hash && alike(r.sign, f.sign) && !this.taken(r.id) && this.#left(p) && ![...this.found.values()].some((x) => sameFile(x.sign, r.sign) && x.file !== f.file));
  }
  // Nothing is at this place any more, and that is certain: not when its drive is away.
  #left(p) {
    const folder = this.folders.find((f) => inside(p, f.dir));
    return folder ? folder.sure && !this.found.has(p) : !existsSync(p);
  }
  // A file has stopped growing: read it, and then make it ready. Each of the two is done for one file at a time.
  #arrived(entry) {
    const { file, sign } = entry, same = () => this.files.get(file) === entry;
    entry.busy = true; this.working++;
    const still = () => signOf(file) === sign;
    const read = this.reading.then(async () => {
      if (!same()) return null;
      if (entry.ready?.sign === sign) return entry.ready.hash;
      if (!(await complete(file, entry.size)) && Date.now() - entry.since < PATIENCE) return null;
      const hash = await hashOf(file);
      if (!same() || !still()) return null;
      if (!entry.ready) { this.#know(entry, hash); this.#save(); } // on the page at once; its shape follows
      return hash;
    });
    this.reading = read.catch(() => {});
    const made = read.then((hash) => {
      const work = this.making.then(async () => {
        if (!hash || !same()) return;
        const result = this.results.get(hash) || await this.#make(file, hash);
        if (!same() || !still()) return;
        this.results.set(hash, result);
        if (entry.ready?.sign !== sign) { this.#know(entry, hash); this.#save(); }
        entry.ready.made = result;
      });
      this.making = work.catch(() => {});
      return work;
    });
    made.catch((e) => { entry.failed = Date.now(); console.error("drop folder", file, e.message); }).finally(() => { entry.busy = false; this.working--; });
  }
  // Which model this is. The same content from a place that is empty now is the same model.
  #know(entry, hash) {
    const { file, tag, sign, title, stem } = entry;
    let rec = Object.hasOwn(this.records, file) ? this.records[file] : null;
    if (rec && ((rec.id === entry.not && this.taken(rec.id)) || this.#other(entry, rec))) rec = null; // deleted on the page, and then put here anew
    let moved = false;
    if (!rec || (rec.gone && rec.hash !== hash)) {
      const places = Object.keys(this.records).filter((p) => p !== file && this.records[p].hash === hash && !this.taken(this.records[p].id) && this.#left(p));
      const from = places.find((p) => sameFile(this.records[p].sign, sign)) || places.find((p) => path.basename(p) === path.basename(file)) || places[0];
      if (from) { rec = this.records[from]; delete this.records[from]; moved = true; }
    }
    if (!rec) {
      const used = new Set(Object.values(this.records).map((r) => r.id));
      let id, n = 0;
      do id = createHash("sha256").update(n ? `${file}\n${n}` : file).digest("hex").slice(0, 16); while ((used.has(id) || this.taken(id)) && ++n);
      rec = { id };
    }
    const was = moved && (rec.title !== title || rec.stem !== stem) ? [...(rec.was || []).filter(([a, b]) => a !== title || b !== stem), [rec.title, rec.stem]].slice(-5) : rec.was;
    this.records[file] = { id: rec.id, hash, tag, sign, title, stem, ...(was?.length && { was }) };
    entry.not = undefined;
    entry.ready = { id: rec.id, hash, tag, sign, mtime: entry.mtime, made: this.results.get(hash) || null };
    if (moved) this.news = true;
  }
  #save() {
    if (this.news) { // before it is written down, so that it is done again if it fails
      this.news = false;
      try { this.moved([...this.files.values()].filter((f) => f.ready).map(({ title, stem, file }) => ({ title, stem, was: this.records[file]?.was }))); } catch (e) { console.error("drop folder: tasks", e.message); this.news = true; }
    }
    writeFileSync(this.file + ".new", JSON.stringify(this.records, null, 1));
    renameSync(this.file + ".new", this.file);
  }
  // What convert.mjs says about this content. Its results are kept, named by the content.
  async #make(file, hash) {
    const base = path.join(this.cache, hash), stl = /\.stl$/i.test(file), mesh = path.join(this.meshes, `${hash.slice(0, 32)}.br`);
    const kept = () => readFile(base + ".json", "utf8").then(JSON.parse).catch(() => null);
    const whole = async (facts) => facts?.made === MADE && (stl ? facts.picture === "none" || existsSync(mesh) : facts.picture === "none" || existsSync(base + { glb: ".glb.br", png: ".png" }[facts.picture]));
    const had = await kept();
    if (await whole(had)) return had;
    await Promise.all([this.cache, this.meshes].map((d) => mkdir(d, { recursive: true })));
    const failed = await new Promise((done) => execFile(process.execPath, ["--max-old-space-size=3000", path.join(import.meta.dirname, "convert.mjs"), file, base, ...(stl ? [mesh] : [])], { timeout: TIME, killSignal: "SIGKILL", maxBuffer: 1e6 }, done));
    const facts = await kept();
    if (!failed && await whole(facts)) return facts;
    console.error("drop folder: could not read", file, failed?.signal || String(failed?.message).split("\n").at(-2) || "");
    return facts && facts.made === 0 ? facts : { made: 0, picture: "none", colors: [], why: "檔案讀到一半失敗" }; // not for good: tried again after a restart
  }
  // Results whose file is gone are deleted; they are made again when it comes back.
  async #tidy() {
    if (!this.folders.every((f) => f.sure)) return;
    const used = new Set([...this.files.values()].flatMap((f) => f.ready?.hash || []));
    for (const hash of this.results.keys()) if (!used.has(hash)) this.results.delete(hash);
    for (const name of await readdir(this.cache).catch(() => [])) {
      const hash = name.match(/^([0-9a-f]{64})\.(json|glb\.br|png)(\.new)?$/)?.[1];
      if (hash && !used.has(hash)) await rm(path.join(this.cache, name), { force: true });
    }
  }
  /** Files that are still arriving or being made ready. */
  get pending() { return [...this.files.values()].some((f) => !(f.failed > Date.now() - AGAIN) && (f.busy || f.ready?.sign !== f.sign || !f.ready.made)); }
  /** Changes whenever the page would show something else. */
  get code() {
    return createHash("sha256").update(JSON.stringify([this.about(), this.list().map(({ file, id, hash, mtime, made }) => [file, id, hash, mtime, made?.made, made?.picture])])).digest("hex").slice(0, 16);
  }
  about() { const unreadable = [...this.files.values()].filter((f) => f.failed && !f.ready).length; return { folders: this.folders.map(({ dir, name, missing, unread }) => ({ path: dir, name, ...(missing && { missing }), ...(unread && { unread }) })), ...(unreadable && { unreadable }) }; }
  /** The models: whole files only. `tag`: size and time of the file that this is about, `sign`: which file it is. */
  list() {
    return [...this.files.values()].filter((f) => f.ready).sort((a, b) => (a.file < b.file ? -1 : 1)).map(({ file, folder, rel, title, stem, label, ready }) => ({ file, folder, rel: nfc(rel).split(path.sep).join("/"), title, stem, label, ...ready }));
  }
  /** Wait until every file is ready, but not longer than `most` ms. */
  async quiet(most) {
    const end = Date.now() + most;
    for (await this.look(true); this.pending && Date.now() < end; await this.look()) await new Promise((r) => setTimeout(r, 60));
  }
}
