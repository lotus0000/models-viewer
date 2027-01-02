// STL viewer with a shared task list. It has no login of its own: keep it behind one.
// Run by launchd through node@22, which has macOS permission for the external SSD.
import http from "node:http";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, brotliDecompress, constants, createBrotliDecompress, gunzip as gunzipCallback, gzip as gzipCallback } from "node:zlib";
import { Drops, followers, foldersOf } from "./drops.mjs";
import { readLayout } from "./layouts.mjs";
import { pack, wholeStl } from "./mesh.mjs";
import { filamentsOf, sliceFacts } from "./slices.mjs";
import { OWNER, places, readPrints as readLog, readTasks, RESULTS, STATUSES, writeMarks, writePrints, writeTask } from "./tasks.mjs";
import { changeBin, copyOf, Damaged, daysOf, describe, dueAt, erase, Finder, hashOf, holds, inspect, nameOf, readBin, real, seal, signOf, Stay, stays } from "./trash.mjs";
import { makeTuned, readTune, readValues, Refused } from "./tune.mjs";
import { unzip } from "./zip.mjs";

const run = promisify(execFile);
const gzip = promisify(gzipCallback), gunzip = promisify(gunzipCallback);
const brotli = (body, quality) => promisify(brotliCompress)(body, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } }), unbrotli = promisify(brotliDecompress);
const PORT = Number(process.env.MODELS_PORT || 8795);
const TIGHT = process.env.MODELS_QUICK ? 1 : 11; // how hard to compress what is kept; a private copy is used only once
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const NAMES = process.env.MODELS_NAMES || path.join(PUBLIC, "..", "names.json");
const names = async () => JSON.parse(await readFile(NAMES, "utf8").catch((e) => { if (e.code === "ENOENT") return "[]"; throw e; })); // the npm package has none
const RECORDS = places(process.env, path.join(PUBLIC, "..")), { printlog: PRINTLOG, marks: MARKS, deleted: BIN } = RECORDS; // tasks, marks and print records
// depth: 1 = <root>/<project>/..., 2 = <root>/<project>/<worktree>/...
const { roots: ROOTS, hosts, openscad = "/opt/homebrew/bin/openscad", lumina: LUMINA, quick: QUICK, skip = [], dropFolders, trashDays, trashSources = {}, trashFolders = [] } = JSON.parse(await readFile(process.env.MODELS_CONFIG || path.join(PUBLIC, "..", "config.json"), "utf8"));
// QUICK is set when cli.mjs started the server for someone's own folders: the page then follows the browser's language,
// big folders open sooner, and programs that are not installed (openscad or slicer is null) are named on the page.
const ABSENT = QUICK && {
  ...(openscad === null && { openscad: "要在這裡調整尺寸，請安裝 OpenSCAD（openscad.org），再重新啟動" }),
  ...(QUICK.slicer === null && { slicer: "要切片，請安裝 Bambu Studio" }),
};
const SKIP = new Set(["archive", "node_modules", "venv", "__pycache__", "site-packages", "Library", ...skip]); // folder names that are never looked into
if (QUICK) SKIP.delete("archive");
const HOSTS = new Set([...hosts, `127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ORIGINS = new Set([...hosts.map((h) => `https://${h}`), `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

// Folders in which the owner puts files by hand (drops.mjs). One that is also a folder with projects stays that.
const DROPS = foldersOf(dropFolders).filter(({ dir }) => !ROOTS.some((r) => real(r.dir) === real(dir)) || console.error("dropFolders: already one of the roots:", dir));
const APART = new Set(DROPS.flatMap(({ dir }) => [dir, real(dir)]));
const DAYS = daysOf(trashDays); // after this many days in the recycle bin the files are deleted; null: never
let unread = []; // folders that could not be looked into
async function walk(dir, out) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code !== "ENOENT") unread.push(dir); return; }
  await Promise.all(entries.map((e) => {
    if (e.name.startsWith(".") || SKIP.has(e.name)) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return APART.has(p) ? undefined : walk(p, out); // symlinks are neither, so never followed
    if (e.isFile() && /\.(stl|scad|gcode\.3mf)$/i.test(e.name)) out.push(p);
  }));
}

// Every version of a model seen here is kept, compressed, so the page can compare them.
// The model files themselves are never written.
const VERSIONS = process.env.MODELS_VERSIONS || path.join(PUBLIC, "..", "versions");
const versions = JSON.parse(await readFile(path.join(VERSIONS, "index.json"), "utf8").catch((e) => { if (e.code === "ENOENT") return "{}"; throw e; }));
const versionId = (hash) => hash.slice(0, 32);
async function keepVersions(found) {
  let changed = false;
  for (const { file, info } of found) {
    const id = versionId(info.hash), had = Object.hasOwn(versions, info.key) ? versions[info.key] : [];
    if (info.picture) continue; // a .3mf, or nothing that can be read
    if (info.hash.length !== 64 || had.some((v) => v.id === id) || Date.now() - info.mtime < 10000) continue;
    const body = await readFile(file);
    // Skip a file that is still being written; the next scan will see it finished.
    if (!wholeStl(body) || createHash("sha256").update(body).digest("hex") !== info.hash) continue;
    await mkdir(VERSIONS, { recursive: true });
    await writeFile(path.join(VERSIONS, `${id}.stl.gz`), await gzip(body));
    versions[info.key] = [...had, { id, mtime: info.mtime }];
    changed = true;
  }
  if (changed) await writeVersions();
}
async function writeVersions() {
  const index = path.join(VERSIONS, "index.json");
  await writeFile(index + ".new", JSON.stringify(versions, null, 1));
  await rename(index + ".new", index);
}

// The page gets models as small mesh files, named by content and made once.
const MESHES = path.join(VERSIONS, "mesh"), making = new Map();
function meshFile(v) {
  if (!making.has(v)) making.set(v, makeMesh(v).finally(() => making.delete(v)));
  return making.get(v);
}
async function makeMesh(v) {
  const file = path.join(MESHES, `${v}.br`);
  if (await stat(file).catch(() => null)) return file;
  let stl = await readFile(path.join(VERSIONS, `${v}.stl.gz`)).then(gunzip, () => null);
  for (const hit of stl ? [] : index.values()) {
    if (versionOf(hit) !== v || hit.info.picture) continue;
    const body = await readFile(hit.file).catch(() => null);
    if (body && versionId(createHash("sha256").update(body).digest("hex")) === v) { stl = body; break; }
  }
  if (!stl) return null;
  const body = await brotli(pack(stl), QUICK ? 5 : TIGHT);
  await mkdir(MESHES, { recursive: true });
  await writeFile(file + ".new", body);
  await rename(file + ".new", file);
  return file;
}
// Make them ahead of time, one by one, so nobody waits for the first view.
let preparing = false;
async function prepareMeshes() {
  if (preparing) return;
  preparing = true;
  for (const hit of index.values()) if (!hit.info.picture) await meshFile(versionOf(hit)).catch((e) => console.error("mesh", hit.file, e.message));
  preparing = false;
}

// Assembly places come from the projects' designs and are read again only when a design file changes.
// If a design can't be read, the last good places stay and the page says so.
const LAYOUTS = process.env.MODELS_LAYOUTS || path.join(PUBLIC, "..", "layouts"), LAYOUTS_KEPT = path.join(VERSIONS, "layouts.json");
let layouts = new Map(Object.entries(JSON.parse(await readFile(LAYOUTS_KEPT, "utf8").catch(() => "{}"))));
async function updateLayouts(scads, root) {
  const plans = JSON.parse(await readFile(path.join(LAYOUTS, "layouts.json"), "utf8"));
  if (!openscad) {
    layouts = new Map(plans.filter((p) => layouts.has(p.id)).map(({ id }) => [id, { ...layouts.get(id), problem: "沒有安裝 OpenSCAD，零件排列不會跟著設計檔更新" }]));
    return;
  }
  const own = (await readdir(LAYOUTS)).map((f) => path.join(LAYOUTS, f));
  const stamp = async (files) => (await Promise.all(files.sort().map((f) => stat(f).then((s) => `${f}:${s.size}:${s.mtimeMs}`, () => f)))).join("\n");
  const mine = await stamp(own);
  let changed = false;
  const next = new Map(await Promise.all(plans.map(async (plan) => {
    const { id, title, front, source } = plan, old = layouts.get(id);
    const tag = createHash("sha256").update(`${mine}\n${await stamp(scads.filter((f) => f.startsWith(path.join(root, source) + path.sep)))}`).digest("hex");
    if (old?.tag === tag && !(Date.now() - old.failed > 5 * 60000)) return [id, old]; // a failure is tried again later
    changed = true;
    try {
      const { parts, unknown } = await readLayout(plan, { openscad, dir: LAYOUTS, root });
      return [id, { tag, id, title, front, parts, problem: unknown ? `設計檔有 ${unknown} 個零件還沒對應到模型，沒有顯示` : undefined }];
    } catch (e) {
      console.error("layout", id, e.message);
      return [id, { tag, failed: Date.now(), id, title, front, parts: old?.parts || {}, problem: "讀不到設計檔的排列，目前是上次的位置" }];
    }
  })));
  layouts = next;
  if (!changed) return;
  await mkdir(VERSIONS, { recursive: true });
  await writeFile(LAYOUTS_KEPT + ".new", JSON.stringify(Object.fromEntries(next), null, 1));
  await rename(LAYOUTS_KEPT + ".new", LAYOUTS_KEPT);
}

// Sizes that can be tried on the page (tune.json). Nothing is kept: a shape takes about 0.1 s to make.
const TUNE = process.env.MODELS_TUNE || path.join(PUBLIC, "..", "tune.json");
async function attachTunes(hits, scads, root) {
  const plans = JSON.parse(await readFile(TUNE, "utf8"));
  for (const hit of hits) {
    const { stem, kind } = hit.info, project = path.relative(root, hit.file).split(path.sep)[0];
    const plan = kind !== "old" && plans.find((p) => p.project === project && Object.hasOwn(p.models, stem));
    if (!plan) continue;
    try {
      const files = scads.filter((f) => f.startsWith(path.join(root, project) + path.sep)).sort();
      const stamps = await Promise.all(files.map((f) => stat(f).then((s) => `${f}:${s.size}:${s.mtimeMs}`, () => f)));
      const design = createHash("sha256").update(stamps.join("\n")).digest("hex").slice(0, 16);
      hit.info.tune = openscad ? { ...(await readTune(plan, stem, root)), design } : { controls: [], note: ABSENT.openscad, design };
      hit.plan = plan; hit.root = root;
    } catch (e) { console.error("tune", stem, e.message); }
  }
}
// One at a time, and only a few may wait, so the page can't keep the Mac busy.
let tuning = Promise.resolve(), queued = 0;
async function tuned(hit, values) {
  if (queued >= 6) return null;
  queued++;
  const made = tuning.then(() => makeTuned(hit.plan, hit.info.stem, values, { openscad, root: hit.root }));
  tuning = made.catch(() => {}).then(() => { queued--; });
  return made;
}

// names.json gives friendly titles and kinds (main/test/old). Files it doesn't know
// still show up, under their project folder with a tidied file name.
function describeFile(rules, project, rel) {
  const stem = path.basename(rel).replace(/\.stl$/i, "");
  const rule = rules.find((x) => x.project === project && new RegExp(x.path).test(rel));
  const i = rule ? rule.items.findIndex((x) => x[0] === stem) : -1;
  return {
    stem,
    title: rule?.title || project,
    label: i >= 0 ? rule.items[i][1] : stem.replace(/[_-]+/g, " "),
    kind: (i >= 0 && rule.items[i][2]) || "main",
    order: i >= 0 ? i : 999,
    key: i >= 0 ? `${rule.title}/${stem}` : `${project}/${rel}`,
  };
}
const hashes = new Map();
async function contentHash(file, s) {
  const tag = `${s.size}:${s.mtimeMs}`, old = hashes.get(file);
  if (old?.tag === tag) return old.hash;
  const hash = createHash("sha256").update(await readFile(file)).digest("hex");
  hashes.set(file, { tag, hash });
  return hash;
}

// Print facts from a Bambu Studio slice.
const sliceCache = new Map();
async function readSlice(file, s) {
  const tag = `${s.size}:${s.mtimeMs}`, old = sliceCache.get(file);
  if (old?.tag === tag) return old.facts;
  const part = async (name) => (await unzip(file, name)).toString("utf8");
  const [info, settings] = await Promise.all([part("Metadata/slice_info.config"), part("Metadata/project_settings.config").then(JSON.parse)]);
  const facts = sliceFacts(info, settings);
  sliceCache.set(file, { tag, facts });
  return facts;
}
// A slice belongs to the model in the same project whose name is the longest match.
async function attachSlices(files, models) {
  for (const file of files) {
    const name = path.basename(file);
    const fits = models.filter((m) => name.startsWith(m.info.stem) && /^[_.]/.test(name.slice(m.info.stem.length)));
    const longest = Math.max(0, ...fits.map((m) => m.info.stem.length));
    const s = await stat(file).catch(() => null);
    const facts = s && longest && await readSlice(file, s).catch((e) => console.error("slice", file, e.message));
    if (!facts) continue;
    const id = idOf(file);
    slices.set(id, file);
    for (const m of fits) {
      if (m.info.stem.length !== longest) continue;
      m.info.slices.push({ id, stale: s.mtimeMs < m.info.mtime, ...facts });
      m.info.slices.sort((a, b) => a.copies - b.copies);
    }
  }
}
// Colour prints saved in Lumina Studio's own library. Its database is copied before it is opened,
// so Lumina's files are only ever read.
let pictures = new Map(), allPictures = [], library = new Map(), libraryTag = "";
async function readLibrary() {
  if (!LUMINA) return;
  const db = path.join(LUMINA.library, "index.sqlite3");
  const tags = await Promise.all([db, db + "-wal"].map((f) => stat(f).then((s) => `${s.size}:${s.mtimeMs}`, () => "")));
  if (!tags[0]) { library = new Map(); libraryTag = ""; return; } // Lumina not installed or not used yet
  if (tags.join() === libraryTag) return;
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await mkdtemp(path.join(tmpdir(), "models-viewer-"));
  try {
    await copyFile(db, path.join(dir, "a.db"));
    if (tags[1]) await copyFile(db + "-wal", path.join(dir, "a.db-wal"));
    const copy = new DatabaseSync(path.join(dir, "a.db"));
    let rows, libraryId;
    try {
      libraryId = JSON.parse(await readFile(path.join(LUMINA.library, "library.json"), "utf8")).libraryId;
      rows = copy.prepare(`SELECT w.id AS work, w.title, g.created_at AS at, a.format, a.summary_json AS summary,
          a.thumbnail_relpath AS thumb, e.sha256, o.relpath
        FROM work w JOIN generation g ON g.work_id = w.id JOIN edge e ON e.generation_id = g.id AND e.role = 'output'
        JOIN asset a ON a.id = e.asset_id LEFT JOIN object o ON o.sha256 = e.sha256
        ORDER BY g.created_at DESC, e.ordinal`).all();
    } finally { copy.close(); }
    const next = new Map(), works = new Set();
    const inside = (base, rel) => { const p = path.resolve(base, rel); return p.startsWith(path.resolve(base) + path.sep) ? p : null; };
    for (const r of rows) { // newest version of each work
      if (works.has(r.work) || !/^[0-9a-f]{64}$/.test(r.sha256 || "")) continue;
      const files = {
        glb: path.join(LUMINA.library, "previews", "v1", `${r.sha256}.glb`),
        png: r.thumb && inside(path.join(LUMINA.cache, "library", libraryId), r.thumb),
        print: r.relpath && inside(LUMINA.library, r.relpath),
      };
      for (const k of Object.keys(files)) if (!files[k] || !(await stat(files[k]).catch(() => null))) delete files[k];
      if (!files.glb && !files.png) continue;
      works.add(r.work);
      const info = JSON.parse(r.summary || "{}"), id = idOf(`lumina/${r.work}`);
      next.set(id, { files, sha: r.sha256, work: true, name: `${r.title}.${r.format}`, info: {
        id, title: "Lumina 疊色", label: r.title, kind: "main", order: 0, mtime: Date.parse(r.at), slices: [], versions: [],
        source: "Lumina 作品庫", file: r.title, picture: files.glb ? "glb" : "png", print: Boolean(files.print),
        colors: (info.filamentColors || []).filter((c) => /^#[0-9a-f]{6}/i.test(c)).map((c) => c.slice(0, 7)),
        layer: info.layerHeightMm, swaps: info.plannedToolChanges, size: info.dimensionsMm,
      } });
    }
    library = next;
    libraryTag = tags.join();
  } finally { await rm(dir, { recursive: true, force: true }); }
}
// Prints made in Lumina but only downloaded never reach its library, and Lumina deletes them when it
// cleans up. Keep a copy of each, with the cover picture inside it.
const PRINTS = path.join(VERSIONS, "prints");
const prints = new Map(), printsSeen = new Map();
async function keepPrints() {
  if (!LUMINA?.output) return;
  for (const name of await readdir(LUMINA.output).catch(() => [])) {
    if (!/^model-[0-9a-f]{32}\.3mf$|_Lumina_.*\.3mf$/.test(name)) continue;
    const file = path.join(LUMINA.output, name), s = await stat(file).catch(() => null);
    if (!s || Date.now() - s.mtimeMs < 10000 || printsSeen.get(file) === s.mtimeMs) continue;
    try {
      const body = await readFile(file), sha = createHash("sha256").update(body).digest("hex");
      const base = path.join(PRINTS, sha);
      if (!(await stat(base + ".json").catch(() => null))) {
        const part = async (p, encoding) => (await run("/usr/bin/unzip", ["-p", file, p], { maxBuffer: 2e7, encoding })).stdout;
        const png = await part("Metadata/plate_1.png", "buffer"), settings = JSON.parse(await part("Metadata/project_settings.config", "utf8"));
        await mkdir(PRINTS, { recursive: true });
        await writeFile(base + ".3mf", body);
        await writeFile(base + ".png", png);
        await writeFile(base + ".json", JSON.stringify({ name, at: s.mtimeMs, colors: settings.filament_colour, layer: Number(settings.layer_height) }));
      }
      printsSeen.set(file, s.mtimeMs);
    } catch (e) { printsSeen.set(file, s.mtimeMs); console.error("print", name, e.message); }
  }
}
async function readPrints() {
  const names = await readdir(PRINTS).catch(() => []);
  for (const sha of prints.keys()) if (!names.includes(sha + ".json")) prints.delete(sha); // taken away
  for (const name of names) {
    const sha = name.match(/^([0-9a-f]{64})\.json$/)?.[1];
    if (!sha || prints.has(sha)) continue;
    const kept = JSON.parse(await readFile(path.join(PRINTS, name), "utf8")), id = idOf(`print/${sha}`);
    const own = kept.label || kept.name.match(/^(.+)_Lumina_/)?.[1];
    const glb = path.join(PRINTS, sha + ".glb"), solid = await stat(glb).then(() => true, () => false);
    const label = own || `疊色 ${new Date(kept.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}`;
    const gcode = path.join(PRINTS, sha + ".gcode.3mf"), cut = await stat(gcode).catch(() => null);
    const slice = cut && await readSlice(gcode, cut).catch((e) => console.error("slice", gcode, e.message));
    prints.set(sha, { files: { ...(cut && { gcode }), ...(solid && { glb }), png: path.join(PRINTS, sha + ".png"), print: path.join(PRINTS, sha + ".3mf") }, sha, id, sources: kept.sources, name: `${[kept.series, label].filter(Boolean).join(" ").replace(/[/:]/g, "-").replace(/\s+/g, " ")}.3mf`, info: {
      id, title: kept.title || "Lumina 疊色", series: kept.series || undefined, figure: Boolean(kept.figure), label, kind: "main", order: 0, mtime: kept.at, slices: slice ? [slice] : [], versions: [], source: kept.source || (kept.note ? "Lumina 範例" : "Lumina 下載"), file: kept.name, note: kept.note, steps: kept.steps, plates: kept.plates?.map?.((p) => ({ ...p, filaments: filamentsOf(p?.filaments) })), view: kept.view,
      picture: solid ? "glb" : "png", print: true, colors: (kept.colors || []).filter((c) => /^#[0-9a-f]{6}/i.test(c)).map((c) => c.slice(0, 7)), layer: kept.layer,
    } });
  }
}
async function readPictures() {
  for (const step of [readLibrary, keepPrints, readPrints]) await step().catch((e) => console.error("lumina", e.message));
  const saved = new Set([...library.values()].map((p) => p.sha)); // the library entry is the better one
  const all = [...library, ...[...prints.values()].filter((p) => !saved.has(p.sha)).map((p) => [p.id, p])];
  for (const [, hit] of all) hit.entry = entryOf(hit);
  allPictures = all.map(([, hit]) => hit);
  pictures = new Map(all.filter(([, hit]) => !hit.entry));
}
const idOf = (file) => createHash("sha256").update(file).digest("hex").slice(0, 16);

const slices = new Map();
// The recycle bin: what is in it is not on the page. Read again for each scan; while it cannot be read, the last one known stays.
let bin = { entries: {}, gone: [] }, binProblem, allFiles = [];
function loadBin() {
  try { bin = readBin(BIN); binProblem = undefined; } catch (e) { binProblem = "回收區的紀錄讀不到，所以不會刪任何檔案"; console.error("recycle bin", e.message); }
}
loadBin();
const drops = DROPS.length ? new Drops({ folders: DROPS, file: RECORDS.drops, cache: path.join(VERSIONS, "drops"), meshes: MESHES, skip, others: ROOTS.flatMap((r) => [r.dir, real(r.dir)]),
  taken: (id) => [...Object.entries(bin.entries), ...bin.gone.map((e) => ["", e])].some(([key, e]) => key === id || e?.ids?.includes?.(id)),
  binned: (id) => Object.entries(bin.entries).find(([key, e]) => key === id || e.ids?.includes?.(id))?.[1].sign,
  // Tasks know a model by its folder and name, so they are told when those change. Marks and print records know it by its id.
  moved(files) {
    for (const { id, from, to, ...change } of followers(readTasks(RECORDS).values(), files)) writeTask(RECORDS, { id, by: "models-viewer", type: "note", text: `檔案改了名字或位置：${from.join("、")} → ${to.join("、")}`, ...change });
  } }) : null;
let dropCode = ""; // what the list now on the page was made from
function dropHit({ file, folder, rel, id, hash, tag, sign, mtime, made, title, stem, label }) {
  const base = path.join(VERSIONS, "drops", hash), type = /\.3mf$/i.test(file) ? "3MF" : "STL";
  const { picture = undefined, why, misses, box, colors = [], plates: sheets, slice, stacked } = made || { picture: "none" };
  return { file, tag, sign, drop: true, top: { dir: folder.dir, depth: 1 }, place: [folder.dir, `drop:${id}`], files: { ...(picture === "glb" && { glb: base + ".glb.br" }), ...(picture === "png" && { png: base + ".png" }) },
    info: { id, stem, title, label, kind: "main", order: 999, key: `drop/${id}`, source: "自己放的檔案", file: rel, mtime, hash, type, slices: picture && slice ? [slice] : [], ...(picture && { picture, colors, made: made?.made }), ...(!made && { busy: true }), why, misses, box, sheets, stacked } };
}
const entryOf = (hit) => Object.keys(bin.entries).find((id) => holds(bin.entries[id], hit)) || null;
let index = new Map(), keeping = Promise.resolve(), scanning = null, scannedAt = 0, following = null;
// `now`: a scan that begins after this moment, for someone who has just written a file.
function scan(now = false) {
  if (now && scanning) return (following ||= scanning.catch(() => {}).then(() => { following = null; return scan(true); }));
  if (scanning) return scanning;
  if (!now && Date.now() - scannedAt < 3000) return Promise.resolve();
  return (scanning = (async () => {
    const next = new Map(), designs = [];
    const rules = await names();
    const allDesigns = [];
    loadBin();
    unread = [];
    for (const root of ROOTS) {
      const files = [];
      await walk(root.dir, files);
      const groups = new Map(); // one entry per project or worktree
      const groupOf = (file) => {
        const parts = path.relative(root.dir, file).split(path.sep);
        return root.name && parts.length === 1 ? "" : parts.slice(0, root.depth).join("/"); // "": the files in the folder itself
      };
      for (const file of files.filter((f) => /\.stl$/i.test(f))) {
        const s = await stat(file).catch(() => null);
        if (!s) continue;
        const parts = path.relative(root.dir, file).split(path.sep);
        if (root.name && parts.length === 1) parts.unshift(root.name); // lies in the folder itself, not in a project
        const id = idOf(file);
        const rel = parts.slice(root.depth).join("/");
        next.set(id, { file, top: root, place: [root.depth > 1 ? "" : root.dir, `${parts[0]}/${rel}`], info: {
          id, ...describeFile(rules, parts[0], rel),
          source: root.depth > 1 ? `Orca：${parts[1]}` : "專案",
          file: rel, mtime: s.mtimeMs, slices: [],
          hash: await contentHash(file, s).catch(() => id),
        } });
        groups.set(groupOf(file), [...(groups.get(groupOf(file)) || []), next.get(id)]);
      }
      allDesigns.push(...files.filter((f) => /\.scad$/i.test(f)));
      if (root.depth === 1) await updateLayouts(files.filter((f) => /\.scad$/i.test(f)), root.dir).catch((e) => console.error("layouts", e.message));
      if (root.depth === 1) designs.push([root.dir, files.filter((f) => /\.scad$/i.test(f))]);
      for (const [group, models] of groups) {
        await attachSlices(files.filter((f) => /\.gcode\.3mf$/i.test(f) && groupOf(f) === group), models);
      }
    }
    if (drops) {
      await drops.look(now);
      dropCode = drops.code;
      for (const f of drops.list()) next.set(f.id, dropHit(f));
      allDesigns.push(...drops.designs); unread.push(...drops.unread);
    }
    // Same part in several places: identical files collapse to one, and only the
    // newest version stays in the main list; the rest are filed as old.
    // What the owner deleted is left out before that, so it changes nothing for the others.
    const seen = new Map(), found = [...next.values()];
    for (const [id, hit] of [...next].sort((a, b) => b[1].info.mtime - a[1].info.mtime)) {
      const { info } = hit, had = seen.get(info.key);
      if ((hit.entry = entryOf(hit))) next.delete(id);
      else if (!had) seen.set(info.key, { hashes: new Set([info.hash]), first: hit });
      else if (had.hashes.has(info.hash)) next.delete(id);
      else {
        had.hashes.add(info.hash); info.kind = "old"; hit.copy = true;
        if (copyOf(had.first, hit)) had.first.info.copies = (had.first.info.copies || 0) + 1;
      }
    }
    for (const [dir, scads] of designs) await attachTunes([...next.values()].filter((h) => !h.drop && h.file.startsWith(dir + path.sep)), scads, dir).catch((e) => console.error("tune", e.message));
    keeping = keeping.then(() => keepVersions(found)).catch((e) => console.error("versions", e.message));
    if (!QUICK) await keeping; // a stranger's folder may be big, and copies of it can wait
    for (const { info } of next.values()) {
      const all = Object.hasOwn(versions, info.key) ? versions[info.key] : [];
      info.versions = all.filter((v) => v.id !== versionId(info.hash)).sort((a, b) => b.mtime - a.mtime).slice(0, 20);
    }
    await readPictures();
    index = next; allFiles = found; designFiles = allDesigns.map(real); scannedAt = Date.now();
    if (!QUICK) prepareMeshes();
  })().finally(() => { scanning = null; }));
}

// ---- deleting and putting back (trash.mjs has the rules) ----
// A model with everything that is known about it, for finding what belongs to it. `hits`: its files on the page or in the bin.
async function unitOf(hits, copy = false) {
  const [{ info }] = hits, stl = hits.filter((h) => h.file), plans = stl.length ? JSON.parse(await readFile(TUNE, "utf8")) : [], unit = { name: info.label, stem: info.stem, copy, alone: Boolean(hits[0].drop), projects: [], own: [], slices: [], tune: [], versions: [], declared: [] };
  const declare = (list) => { for (const p of [list ?? []].flat()) if (typeof p === "string" && p) unit.declared.push(...[path.isAbsolute(p) ? p : ROOTS.map((r) => path.resolve(r.dir, p)).find((f) => existsSync(f)) || path.resolve(ROOTS[0].dir, p)].map((f) => path.join(real(path.dirname(f)), path.basename(f)))); };
  const registered = (name) => { if (name && Object.hasOwn(trashSources, name)) declare(trashSources[name]); };
  for (const { file, drop, top: root, place, info: { slices: cut, stem } } of stl) {
    unit.own.push(path.join(real(root.dir), path.relative(root.dir, file)));
    if (drop) continue; // a file by itself: nothing else in its folder belongs to it
    for (const x of cut) unit.slices.push(real(slices.get(x.id)));
    const parts = path.relative(root.dir, file).split(path.sep), dir = parts.length > 1 && path.join(real(root.dir), ...parts.slice(0, Math.min(root.depth, parts.length - 1)));
    registered(place[1]);
    if (!dir) continue;
    unit.projects.push(dir);
    const plan = plans.find((p) => p.project === parts[0] && Object.hasOwn(p.models, stem)), own = plan?.models[stem];
    if (own) unit.tune.push(...[own.scad || plan.scad, own.empty?.scad, ...own.controls.map((c) => plan.controls[c]?.from)].filter(Boolean).map((f) => path.join(dir, f)).filter((f) => existsSync(f)).map(real));
  }
  if (stl.length && Object.hasOwn(versions, info.key)) for (const { id } of versions[info.key]) unit.versions.push(...[path.join(real(VERSIONS), `${id}.stl.gz`), path.join(real(MESHES), `${id}.br`)].filter((f) => existsSync(f)));
  for (const hit of hits) if (!hit.file && !hit.work) {
    const dir = real(PRINTS);
    unit.own.push(...readdirSync(dir).filter((f) => f.startsWith(hit.sha + ".")).map((f) => path.join(dir, f)));
    const from = LUMINA?.output && path.join(real(LUMINA.output), path.basename(hit.info.file)); // where it was downloaded: it would come back from there
    if (from && existsSync(from) && await hashOf(from).catch(() => "") === hit.sha) unit.own.push(from);
    declare(hit.sources); registered(hit.info.file); registered(hit.info.series);
  }
  for (const k of ["projects", "slices", "tune", "declared"]) unit[k] = [...new Set(unit[k])];
  return unit;
}
const oldCopy = (h) => Boolean(h.entry && h.file && !bin.entries[h.entry]?.places); // in the bin by itself
// Every other model, on the page or in the bin.
function otherUnits(hits) {
  const groups = new Map();
  for (const h of [...allFiles, ...allPictures]) {
    if (hits.includes(h)) continue;
    const key = h.entry ? `bin ${h.entry}` : h.file ? `key ${h.info.key}` : `id ${h.info.id}`;
    groups.set(key, [...(groups.get(key) || []), h]);
  }
  return Promise.all([...groups.values()].map((g) => unitOf(g, oldCopy(g[0]))));
}
function finder() {
  const mine = DROPS.map((d) => real(d.dir)), roots = [...new Set([...ROOTS.map((r) => real(r.dir)), ...mine])], some = (list) => list.filter(Boolean).map(real);
  const found = new Finder({ roots, drops: mine, skipInDrops: new Set(skip), home: real(homedir()), stores: some([PRINTS, VERSIONS, MESHES, LUMINA?.output]), folders: some([trashFolders].flat().filter((f) => typeof f === "string" && path.isAbsolute(f))),
    never: some([homedir(), path.join(PUBLIC, ".."), path.dirname(BIN), LUMINA?.library, LUMINA?.cache]), skip: SKIP, scads: designFiles });
  found.unread.push(...unread);
  return found;
}
let designFiles = [];
// The files that an entry or a model on the page stands for: for the newest one all its copies, for an old one only those with this content.
const filesOf = (hit) => (!hit.file ? [hit] : allFiles.filter((h) => !h.entry && (h === hit || (hit.copy ? h.info.key === hit.info.key && h.info.hash === hit.info.hash : copyOf(h, hit)))));
/** What would be deleted in the end. null when nothing would: then `note` says why. */
async function planFor(hit) {
  const hits = filesOf(hit), look = finder();
  if (hit.work) return { hits, plan: null, note: "檔案在 Lumina 作品庫，這裡不會刪" };
  const unit = await unitOf(hits, Boolean(hit.copy)), plan = await describe(look.plan(unit, await otherUnits(hits)));
  const kept = unit.own.filter((f) => !plan.going.some((x) => x.path === f));
  if (!unit.own.length || kept.length || look.unread.length) return { hits, plan: null, note: look.unread.length ? "有資料夾讀不到，不能確定別的模型有沒有在用，所以不會刪檔案" : "模型檔不能刪，或還有別的模型或設計檔在用，所以不會刪檔案" };
  return { hits, plan, look };
}
// Short names for the owner: from the folder of projects on.
function shortName(p) {
  const drop = DROPS.find((d) => p.startsWith(real(d.dir) + path.sep));
  if (drop) return path.join(drop.name, path.relative(real(drop.dir), p));
  const root = ROOTS.map((r) => real(r.dir)).filter((r) => p.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0];
  return root ? path.relative(root, p) : p.startsWith(real(VERSIONS) + path.sep) ? path.basename(p) : p;
}
const shown = ({ path: p, ...x }) => ({ ...x, name: shortName(p), ...(x.why === "保留的舊版本" && { version: true }) });
const target = (id) => index.get(id) || pictures.get(id);
async function showPlan(id) {
  const hit = target(id);
  if (!hit) return null;
  if (!DAYS) return {};
  const { plan, note } = await planFor(hit);
  return plan ? { days: DAYS, code: plan.code, going: plan.going.map(shown), shared: plan.shared.map(shown), loose: plan.loose.map(shown), empty: plan.empty.map(shortName) } : { days: DAYS, code: "", note };
}
let oneByOne = Promise.resolve();
const inTurn = (work) => { const done = oneByOne.then(work); oneByOne = done.catch(() => {}); return done; };
class Missing extends Error {}
function changeDeleted(body) {
  if (typeof body.id !== "string" || !body.id || body.id.length > 200 || typeof body.deleted !== "boolean") return "內容格式不正確";
  return body.deleted ? inTurn(() => remove(body)) : putBack(body.id);
}
async function remove({ id, code }) {
  if (!target(id) && !layouts.has(id)) await scan();
  const at = Date.now(), hit = target(id), layout = !hit && layouts.get(id);
  let entry;
  if (layout) entry = { at, kind: "assembly", ids: [], info: { title: layout.title, label: "組裝圖" } };
  else if (!hit) { if (Object.hasOwn(bin.entries, id)) return {}; throw new Missing("找不到這個模型，請重新整理"); } // pressed twice
  else {
    // The owner may have renamed files in the drop folder since the page was made: the one that is deleted must be the one that was shown.
    const other = async () => { if (!hit.drop || signOf(hit.file) === hit.sign) return false; await drops.quiet(4000); await scan(true); return true; };
    if (await other()) return "清單剛剛有變，請再看一次";
    const { title, label, series, stem, source, file, kind } = hit.info, { hits, plan, look } = DAYS ? await planFor(hit) : { hits: filesOf(hit), plan: null };
    if (DAYS && (plan?.code || "") !== (code ?? "")) return "清單剛剛有變，請再看一次";
    entry = { at, kind: hit.work ? "library" : !hit.file ? "print" : hit.copy ? "copy" : "model", ids: hits.map((h) => h.info.id), info: { title, label, series, stem, source, file, kind },
      ...(hit.file && !hit.copy && { places: [...new Map(hits.map((h) => [h.place.join("\n"), h.place])).values()], copies: hit.info.copies }), ...(!hit.file && { sha: hit.sha, work: hit.work }), ...(hit.drop && { sign: hit.sign }) };
    const name = nameOf(hit);
    if (!hit.file && name && allPictures.filter((p) => !p.entry && nameOf(p) === name).length === 1) entry.name = name; // two with one name are told apart by their content only
    if (plan) Object.assign(entry, { days: DAYS, plan: await seal(plan, [...look.world.roots, ...look.world.stores, ...look.world.folders]) });
    if (await other()) return "清單剛剛有變，請再看一次";
  }
  changeBin(BIN, (now) => { if (!Object.hasOwn(now.entries, id)) now.entries[id] = entry; });
  await scan(true);
  return {};
}
async function putBack(id) {
  // At once and not in turn: when the time of this entry is just over, whoever gets the lock first wins, and the other one sees it.
  const had = changeBin(BIN, ({ entries }) => Object.hasOwn(entries, id) && delete entries[id]);
  if (!had) throw new Missing("這個模型不在回收區，可能已經放回或刪除");
  await scan(true);
  return {};
}
// For the page: what is in the bin, until when, and why something stays.
function binList() {
  const now = new Map();
  for (const h of [...allFiles, ...allPictures]) if (h.entry) now.set(h.entry, [...(now.get(h.entry) || []), h]);
  return Object.entries(bin.entries).map(([id, e]) => {
    const hits = now.get(id) || [], { title, label, series, stem, source, file } = (e.kind !== "copy" && hits.find((h) => h.info.id === id)?.info) || e.info || {}, until = dueAt(e, DAYS);
    return { id, at: e.at, kind: e.kind, title, label, series, stem, source, file, copies: e.copies, ids: [...new Set([...(e.ids || []), ...hits.map((h) => h.info.id)])], missing: (e.kind === "assembly" ? !layouts.has(id) : !hits.length) || undefined,
      ...(DAYS && { until: until ?? undefined, note: e.stays || (until ? undefined : e.kind === "assembly" ? "只是不顯示，沒有檔案要刪" : e.kind === "library" ? "檔案在 Lumina 作品庫，這裡不會刪" : "檔案不會自動刪除") }) };
  });
}
// Assemblies without the parts that were deleted, so that the page can tell those from missing ones.
function layoutList() {
  const away = [...binList().filter((e) => e.kind === "model"), ...bin.gone];
  return [...layouts.values()].filter((a) => !Object.hasOwn(bin.entries, a.id)).map(({ tag, failed, ...a }) => {
    const there = (stem) => [...index.values()].some(({ info }) => info.title === a.title && info.stem === stem && info.kind !== "old");
    const deleted = Object.keys(a.parts).filter((stem) => !there(stem) && away.some((e) => e.title === a.title && e.stem === stem));
    return deleted.length ? { ...a, parts: Object.fromEntries(Object.entries(a.parts).filter(([stem]) => !deleted.includes(stem))), deleted } : a;
  }).filter((a) => !a.deleted || Object.keys(a.parts).length);
}
// Every hour: delete the files of those whose time is over.
// Returns how many models had their time over, whether their files went or not.
async function expire() {
  await scan(true);
  let over = 0;
  if (binProblem) return over;
  for (const [id, entry] of Object.entries(bin.entries)) {
    const due = dueAt(entry, DAYS);
    if (due === null || due > Date.now()) continue;
    over++;
    try {
      const hits = [...allFiles, ...allPictures].filter((h) => h.entry === id), unit = hits.length ? await unitOf(hits, oldCopy(hits[0])) : { projects: [], own: [], slices: [], tune: [], versions: [], declared: [] };
      const go = await inspect(entry, finder(), await otherUnits(hits), unit);
      if (!erase(BIN, id, entry, go, (p) => console.log(new Date().toISOString(), "deleted for good:", p))) { loadBin(); continue; }
      await (keeping = keeping.then(() => forgetVersions(hits)).catch((e) => console.error("versions", e.message)));
    } catch (e) {
      if (!(e instanceof Stay)) console.error("recycle bin", id, e.message);
      try { stays(BIN, id, e instanceof Stay ? e.message : "刪不掉，晚點會再試"); } catch (x) { console.error("recycle bin", x.message); }
    }
    await scan(true); // what is left decides about the next one
  }
  return over;
}
async function forgetVersions(hits) {
  const keys = new Set(hits.filter((h) => h.file).map((h) => h.info.key));
  let changed = false;
  for (const key of keys) {
    const left = (versions[key] || []).filter((v) => existsSync(path.join(VERSIONS, `${v.id}.stl.gz`)));
    if (left.length === versions[key]?.length || !versions[key]) continue;
    if (left.length) versions[key] = left; else delete versions[key];
    changed = true;
  }
  if (changed) await writeVersions();
}

// Send text compressed with an ETag: an unchanged file costs the browser one empty 304.
// Compressed copies are kept in memory, newest version of each file only.
const packed = new Map(), FOREVER = "private, max-age=31536000, immutable";
const encodingFor = (req) => { const a = String(req.headers["accept-encoding"] || ""); return /\bbr\b/.test(a) ? "br" : /\bgzip\b/.test(a) ? "gzip" : ""; };
async function sendCached(req, res, type, key, version, load, quality = 5) {
  const etag = `W/"${createHash("sha256").update(key + version).digest("hex").slice(0, 20)}"`;
  res.setHeader("etag", etag);
  res.setHeader("vary", "accept-encoding");
  if (String(req.headers["if-none-match"]).split(/,\s*/).includes(etag)) return res.writeHead(304).end();
  const how = encodingFor(req), slot = `${how} ${key}`;
  let body = packed.get(slot)?.etag === etag ? packed.get(slot).body : null;
  if (!body) {
    body = Buffer.from(await load());
    if (how) packed.set(slot, { etag, body: (body = await (how === "br" ? brotli(body, quality) : gzip(body))) });
  }
  res.writeHead(200, { "content-type": type, "content-length": body.length, ...(how && { "content-encoding": how }) });
  res.end(req.method === "HEAD" ? undefined : body);
}
// English names of models and sliders, from "en" in names.json and tune.json.
const english = async () => Object.assign({}, ...(await Promise.all([names(), readFile(TUNE, "utf8").then(JSON.parse)])).flat().map((x) => x.en));
// Page files refer to each other by content (?v=...), so browsers keep them until they really change.
const ASSETS = { "three.js": [], "compare.js": [], "en.js": [], "base.js": ["en.js"], "settings.js": ["base.js"], "twist.js": [], "app.js": ["three.js", "compare.js", "base.js", "settings.js", "twist.js"], "index.html": ["three.js", "base.js", "settings.js", "twist.js", "app.js"] };
let assets = null;
async function asset(name) {
  const files = Object.keys(ASSETS), tag = (await Promise.all(files.map((f) => stat(path.join(PUBLIC, f))))).map((s) => `${s.size}:${s.mtimeMs}`).join();
  if (assets?.tag !== tag) {
    const made = {};
    for (const f of files) {
      let text = await readFile(path.join(PUBLIC, f), "utf8");
      if (QUICK && f === "index.html") text = text.replace("<html ", "<html data-lang=\"auto\" ");
      for (const d of ASSETS[f]) text = text.replaceAll(`"/${d}"`, `"/${d}?v=${made[d].hash}"`);
      made[f] = { text, hash: createHash("sha256").update(text).digest("hex").slice(0, 16) };
    }
    assets = { tag, made };
  }
  return assets.made[name];
}
const attachment = (name) => `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

async function readBody(req, limit = 20000) {
  let body = "";
  for await (const chunk of req.setEncoding("utf8")) {
    body += chunk;
    if (body.length > limit) throw new Error("body too large");
  }
  return JSON.parse(body);
}
// What came out of the printer: result, note and photos, written on the page by the owner.
const printlog = readLog(RECORDS);
// Which plates of a figure are printed: { sha: { plate number: when } }.
const platesDone = readLog(RECORDS, "plates.json");
const platesOf = (hit) => hit.info.plates?.map((p, i) => ({ ...p, done: platesDone[hit.sha]?.[i + 1] }));
async function markPlate(hit, body) {
  if (!Number.isInteger(body.plate) || !hit.info.plates?.[body.plate - 1] || typeof body.done !== "boolean") return "沒有這一盤";
  const mine = (platesDone[hit.sha] ||= {});
  if (body.done) mine[body.plate] ||= Date.now(); else delete mine[body.plate];
  writePrints(RECORDS, "plates.json", platesDone);
  return { plates: platesOf(hit) };
}
const logKey = (hit) => hit.info.key || `${hit.info.title}/${hit.info.id}`;
const logOf = (hit) => (Object.hasOwn(printlog, logKey(hit)) ? printlog[logKey(hit)] : []);
const versionOf = (hit) => (hit.sha || hit.info.hash).slice(0, 32);
function jpegs(given) {
  const photos = given.map((p) => Buffer.from(String(p), "base64"));
  return photos.some((p) => p.length < 100 || p.readUIntBE(0, 3) !== 0xffd8ff) ? null : photos;
}
async function addPrint(hit, body) {
  const text = String(body.text ?? "").trim().slice(0, 4000), given = Array.isArray(body.photos) ? body.photos : [];
  if (!Object.hasOwn(RESULTS, body.result)) return "請選結果";
  if (given.length > 4) return "一次最多 4 張照片";
  const photos = jpegs(given);
  if (!photos) return "照片格式不正確";
  const names = photos.map(() => randomBytes(16).toString("hex"));
  await mkdir(PRINTLOG, { recursive: true });
  await Promise.all(photos.map((p, i) => writeFile(path.join(PRINTLOG, names[i] + ".jpg"), p)));
  printlog[logKey(hit)] = [...logOf(hit), { id: randomBytes(8).toString("hex"), at: Date.now(), result: body.result, text, v: versionOf(hit), photos: names }];
  writePrints(RECORDS, "log.json", printlog);
  return null;
}
async function removePrint(hit, id) {
  const entry = logOf(hit).find((e) => e.id === id);
  if (!entry) return "找不到這筆紀錄，可能已刪除";
  printlog[logKey(hit)] = logOf(hit).filter((e) => e !== entry);
  writePrints(RECORDS, "log.json", printlog);
  await Promise.all(entry.photos.map((p) => unlink(path.join(PRINTLOG, p + ".jpg")).catch(() => {})));
  return null;
}
// Sizes the owner measured. An empty one takes an earlier answer back.
function readAnswers(id, given) {
  const { ask = [], answers = {} } = readTasks(RECORDS).get(id) || {}, kept = {}, lines = [];
  for (const a of ask) {
    if (!Object.hasOwn(given, a.id)) continue;
    let x = String(given[a.id] ?? "").trim().replace(",", ".");
    if (x && !a.options) {
      if (!/^\d{1,4}(\.\d{1,2})?$/.test(x) || !Number(x)) return `「${a.label}」要填大於 0 的數字，最多兩位小數`;
      x = Number(x);
    } else if (x && !a.options.includes(x)) return "選項不正確";
    if (x === (answers[a.id] ?? "")) continue;
    kept[a.id] = x;
    lines.push(`${a.label}：${`${x || "—"} ${a.unit || ""}`.trim()}`);
  }
  return lines.length ? { kept, text: lines.join("\n") } : "沒有新的尺寸";
}
// Task changes from the page.
function changeTask(number, body, marks) {
  if (number && !readTasks(RECORDS).has(Number(number))) return "找不到這個任務，請按「更新」";
  const id = number && Number(number), found = id && body.answers && typeof body.answers === "object" ? readAnswers(id, body.answers) : null;
  if (typeof found === "string") return found;
  const text = found ? found.text : String(body.text ?? "").trim().slice(0, 4000);
  if (id) {
    if (body.status && !STATUSES.includes(body.status)) return "狀態不正確";
    if (!text && !body.status) return "請輸入內容";
    return { task: writeTask(RECORDS, { id, by: OWNER, type: "note", text, status: body.status || undefined, answers: found?.kept }).id };
  }
  const title = String(body.title ?? "").trim().slice(0, 200);
  if (!title) return "請輸入標題";
  return { task: writeTask(RECORDS, { title, by: OWNER, text, project: String(body.project ?? "").slice(0, 100), models: [body.model ?? []].flat().filter(Boolean).map((m) => String(m).slice(0, 200)), marks }).id };
}
// Marks drawn on a model: one file with the places, a picture for each view, and a task that points at them.
async function addMarks(body) {
  const text = String(body.text ?? "").trim().slice(0, 4000), given = Array.isArray(body.marks) ? body.marks : [], shots = Array.isArray(body.shots) ? body.shots : [];
  if (!text) return "請寫一句要做什麼";
  if (!given.length || given.length > 12 || !shots.length || shots.length > given.length) return "標記要有 1 到 12 個";
  const photos = jpegs(shots);
  if (!photos) return "圖片格式不正確";
  const place = (a) => Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === "number" && Math.abs(n) < 1e6);
  const whole = (n, end) => Number.isInteger(n) && n >= 0 && n < end, numbers = (a, most) => Array.isArray(a) && a.length <= most && a.every((n) => typeof n === "number" && Math.abs(n) < 1e6);
  const twisted = ({ turned, body }) => Object.keys(turned || {}).length <= 100 && Object.entries(turned || {}).every(([name, a]) => name.length <= 40 && numbers(a, 3)) && (!body || (numbers(body, 12) && body.length === 12));
  if (given.some((m) => !index.has(m?.id) && !pictures.has(m?.id))) await scan();
  const marks = [], models = new Set();
  let project;
  for (const m of given) {
    const hit = index.get(m?.id) || pictures.get(m?.id), v = m?.view, c = v?.cut;
    if (!hit) return "找不到這個模型，請按「更新」";
    if (!place(m.at) || !place(m.normal) || !place([m.thick, 0, 0]) || !/^[0-9a-f]{32}$/.test(m.v) || !whole(m.piece, 10000) || !whole(m.shot, shots.length)
      || (m.line && !(Array.isArray(m.line) && m.line.length <= 100 && m.line.every(place)))
      || !place(v?.eye) || (v.own && !twisted(v.own)) || !place(v.target) || !(v.aspect > 0 && v.aspect < 100) || (c && !(whole(c.axis, 3) && c.at >= 0 && c.at <= 1))) return "標記格式不正確";
    project ??= hit.info.title;
    if (hit.info.stem) models.add(hit.info.stem);
    marks.push({ id: m.id, part: hit.info.stem || hit.info.label, file: hit.info.file, v: m.v, piece: m.piece, at: m.at, normal: m.normal, thick: m.thick, inside: Boolean(m.inside), line: m.line || null, shot: m.shot,
      view: { eye: v.eye, target: v.target, aspect: v.aspect, apart: Boolean(v.apart), ...(v.pose && { pose: String(v.pose).slice(0, 40) }), ...(v.own && { own: { turned: v.own.turned || {}, ...(v.own.body && { body: v.own.body }) } }), cut: c ? { axis: c.axis, at: c.at, flip: Boolean(c.flip) } : null } });
  }
  const id = randomBytes(8).toString("hex"), [first] = text.split("\n"), title = first.length > 60 ? first.slice(0, 60) + "…" : first;
  return writeMarks(RECORDS, id, { open: /^[\w-]{1,64}$/.test(body.open) ? body.open : marks[0].id, text, marks, photos }, () => changeTask(null, { title, text: title === text ? "" : text, project, model: [...models] }, id));
}

export const server = http.createServer(async (req, res) => {
  const send = (code, type, body) => res.writeHead(code, { "content-type": type }).end(body);
  try {
    res.setHeader("cache-control", "private, no-cache");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    if (!HOSTS.has(String(req.headers.host).toLowerCase())) return send(403, "text/plain", "forbidden");
    const url = new URL(req.url, "http://x");
    const write = url.pathname.match(/^\/api\/tasks(?:\/(\d{1,9}))?$/);
    const print = url.pathname.match(/^\/api\/prints\/([0-9a-f]{16})(?:\/([0-9a-f]{16})\/delete|\/(plate))?$/);
    const mark = url.pathname === "/api/marks", bins = url.pathname === "/api/deleted";
    if (req.method === "POST" && (write || print || mark || bins)) {
      // Only this page may write: other sites can't set this Origin or send JSON without a preflight.
      if (!ORIGINS.has(req.headers.origin) || !/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return send(403, "text/plain", "forbidden");
      }
      let body;
      try { body = await readBody(req, print || mark ? 12e6 : undefined); } catch { return send(400, "text/plain; charset=utf-8", "內容格式不正確或太長"); }
      if (!body || typeof body !== "object") return send(400, "text/plain; charset=utf-8", "內容格式不正確");
      const hit = print && (index.get(print[1]) || pictures.get(print[1]));
      if (print && !hit) return send(404, "text/plain; charset=utf-8", "找不到這個模型，請重新整理");
      const result = await (bins ? changeDeleted(body) : mark ? addMarks(body) : write ? changeTask(write[1], body) : print[3] ? markPlate(hit, body) : print[2] ? removePrint(hit, print[2]) : addPrint(hit, body));
      return typeof result === "string" ? send(400, "text/plain; charset=utf-8", result) : send(200, "application/json", JSON.stringify(result || {}));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "not allowed");
    if (QUICK && url.pathname === "/api/running") return send(200, "text/plain", QUICK.id); // cli.mjs asks before it starts another one
    if (url.pathname === "/api/models") {
      const now = url.searchParams.get("now"); // "seen": the page saw a change in the drop folders, and does not wait for the rest
      if (drops && now !== null && now !== "seen") await drops.quiet(4000);
      await scan(now !== null);
      const list = [...index.values(), ...pictures.values()].map((hit) => { const { hash, key, ...m } = hit.info; return { ...m, plates: platesOf(hit), v: versionOf(hit), log: logOf(hit) }; }).sort((a, b) => a.order - b.order || b.mtime - a.mtime);
      const body = JSON.stringify({ models: list, layouts: layoutList(), deleted: binList(), gone: bin.gone, binProblem, trashDays: DAYS || undefined, ...(drops && { drop: { ...drops.about(), code: dropCode } }), english: await english(), ...(QUICK && { absent: ABSENT }) });
      return await sendCached(req, res, "application/json", "models", body, async () => body);
    }
    if (drops && url.pathname === "/api/drops") { // the page asks this again and again, so it looks at nothing else
      await drops.look();
      return send(200, "application/json", JSON.stringify({ code: drops.code, busy: drops.pending }));
    }
    if (url.pathname === "/api/deleted/plan") {
      const plan = await showPlan(url.searchParams.get("id") || "");
      return plan ? send(200, "application/json", JSON.stringify(plan)) : send(404, "text/plain; charset=utf-8", "找不到這個模型，請重新整理");
    }
    const photo = url.pathname.match(/^\/api\/photo\/([0-9a-f]{32}\.jpg)$/)?.[1], marked = url.pathname.match(/^\/api\/marks\/([0-9a-f]{16}(?:-\d{1,2}\.jpg|\.json))$/)?.[1];
    if (photo || marked) {
      const file = photo ? path.join(PRINTLOG, photo) : path.join(MARKS, marked), s = await stat(file).catch(() => null);
      if (!s) return send(404, "text/plain", "not found");
      res.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "image/jpeg", "content-length": s.size, "cache-control": FOREVER });
      return createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }
    if (url.pathname === "/api/tasks") {
      const body = JSON.stringify([...readTasks(RECORDS).values()].map((x) => ({ ...x, log: x.log.map(({ by, type, at, text, status, marks, answers }) => ({ by, type, at, text, status, marks, own: by === OWNER && !answers })) })));
      return await sendCached(req, res, "application/json", "tasks", body, async () => body);
    }
    const m = url.pathname.match(/^\/api\/model\/([0-9a-f]{16})$/);
    if (m) {
      if (!index.has(m[1])) await scan();
      const hit = index.get(m[1]);
      const s = hit && await stat(hit.file).catch(() => null);
      if (!s) return send(404, "text/plain", "not found");
      if (hit.tag && hit.tag !== `${s.size}:${s.mtimeMs}`) return send(503, "text/plain; charset=utf-8", "檔案正在更新，請稍後再試");
      res.writeHead(200, { "content-type": hit.info.type === "3MF" ? "model/3mf" : "model/stl", "content-length": s.size, "content-disposition": attachment(path.basename(hit.file)) });
      return createReadStream(hit.file).on("error", () => res.destroy()).pipe(res);
    }
    const [, pictureId, part] = url.pathname.match(/^\/api\/picture\/([0-9a-f]{16})\.(glb|png|print|gcode)$/) || [];
    if (pictureId) {
      if (!pictures.has(pictureId)) await scan();
      const hit = pictures.get(pictureId) || index.get(pictureId), file = hit?.files?.[part];
      const s = file && await stat(file).catch(() => null);
      if (!s) return send(404, "text/plain", "not found");
      if (part === "glb" || part === "png") {
        if (url.searchParams.get("v") === versionOf(hit)) res.setHeader("cache-control", FOREVER);
        if (hit.drop) { // may be big, so it is packed already, and not kept in memory
          const plain = part === "glb" && encodingFor(req) !== "br", body = createReadStream(file).on("error", () => res.destroy());
          res.writeHead(200, { "content-type": part === "glb" ? "model/gltf-binary" : "image/png", vary: "accept-encoding", ...(!plain && { "content-length": s.size }), ...(part === "glb" && !plain && { "content-encoding": "br" }) });
          return (plain ? body.pipe(createBrotliDecompress()).on("error", () => res.destroy()) : body).pipe(res);
        }
        return await sendCached(req, res, part === "glb" ? "model/gltf-binary" : "image/png", file, `${s.size}:${s.mtimeMs}`, () => readFile(file));
      }
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": s.size, "content-disposition": attachment(part === "gcode" ? hit.name.replace(/\.3mf$/, ".gcode.3mf") : hit.name) });
      return createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }
    const mesh = url.pathname.match(/^\/api\/mesh\/([0-9a-f]{32})$/)?.[1];
    if (mesh) {
      const file = await meshFile(mesh);
      if (!file) return send(404, "text/plain", "not found");
      let body = await readFile(file);
      const how = encodingFor(req);
      if (how !== "br") body = await unbrotli(body);
      if (how === "gzip") body = await gzip(body);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length, "cache-control": FOREVER, vary: "accept-encoding", ...(how && { "content-encoding": how }) });
      return res.end(req.method === "HEAD" ? undefined : body);
    }
    const [, tuneId, form] = url.pathname.match(/^\/api\/tune\/([0-9a-f]{16})\.(mesh|stl)$/) || [];
    if (tuneId) {
      if (!index.has(tuneId)) await scan();
      const hit = index.get(tuneId), say = (code, text) => send(code, "text/plain; charset=utf-8", text);
      if (!hit?.info.tune) return say(404, "這個模型不能調整尺寸，請按「更新」");
      const values = readValues(hit.info.tune, url.searchParams);
      if (!values) return say(400, "尺寸超出可以調整的範圍");
      let made;
      try { made = await tuned(hit, values); } catch (e) { if (e instanceof Refused) return say(422, e.message); throw e; }
      if (!made) return say(429, "正在產生其他尺寸，請稍後再試");
      if (form === "stl") {
        const name = [hit.info.stem, ...Object.entries(values).map(([k, v]) => `${k}${v}`)].join("_") + ".stl";
        return res.writeHead(200, { "content-type": "model/stl", "content-length": made.stl.length, "content-disposition": attachment(name) }).end(made.stl);
      }
      const how = encodingFor(req), body = how === "br" ? await brotli(made.mesh, 5) : how ? await gzip(made.mesh) : made.mesh;
      return res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length, vary: "accept-encoding", ...(how && { "content-encoding": how }) }).end(body);
    }
    const sliceId = url.pathname.match(/^\/api\/slice\/([0-9a-f]{16})$/)?.[1];
    if (sliceId) {
      if (!slices.has(sliceId)) await scan();
      const file = slices.get(sliceId);
      const s = file && await stat(file).catch(() => null);
      if (!s) return send(404, "text/plain", "not found");
      res.writeHead(200, { "content-type": "model/3mf", "content-length": s.size, "content-disposition": attachment(path.basename(file)) });
      return createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!Object.hasOwn(ASSETS, name)) return send(404, "text/plain", "not found");
    if (name === "index.html") scan().catch(() => {}); // the page asks for the list next
    const { text, hash } = await asset(name);
    if (url.searchParams.get("v") === hash) res.setHeader("cache-control", FOREVER);
    return await sendCached(req, res, TYPES[path.extname(name)], name, hash, async () => text, TIGHT);
  } catch (e) {
    if (e instanceof Missing) return send(404, "text/plain; charset=utf-8", e.message);
    if (e instanceof Damaged) return send(400, "text/plain; charset=utf-8", "回收區的紀錄讀不到，所以不會刪任何檔案");
    console.error(new Date().toISOString(), req.url, e.message);
    if (!res.headersSent) send(500, "text/plain", "error"); else res.destroy();
  }
}).listen(PORT, "127.0.0.1", () => { if (!QUICK) console.log(new Date().toISOString(), `listening on 127.0.0.1:${PORT}`); });
// Notice new versions even when nobody has the page open.
setInterval(() => scan().catch((e) => console.error("scan", e.message)), 5 * 60000);
const tidyUp = () => inTurn(expire).catch((e) => console.error("recycle bin", e.message));
if (DAYS) setInterval(tidyUp, 3600000);
scan().then(async () => {
  const over = DAYS ? await tidyUp() : 0;
  if (!QUICK && over !== undefined) console.log(new Date().toISOString(), DAYS ? `recycle bin: first look finished, ${over} due` : "recycle bin: files are never deleted"); // the tests wait for this
}).catch((e) => console.error("scan", e.message));
