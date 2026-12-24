// STL viewer with a shared task list, for https://models.noidea.work (behind Cloudflare Access).
// Run by launchd through node@22, which has macOS permission for the external SSD.
import http from "node:http";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip as gunzipCallback, gzip as gzipCallback } from "node:zlib";

const run = promisify(execFile);
const gzip = promisify(gzipCallback), gunzip = promisify(gunzipCallback);
const PORT = Number(process.env.MODELS_PORT || 8795);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const NAMES = path.join(PUBLIC, "..", "names.json");
const TASKS = process.env.MODEL_TASKS_FILE || path.join(PUBLIC, "..", "tasks.jsonl"); // written by model-tasks.py
// depth: 1 = <root>/<project>/..., 2 = <root>/<project>/<worktree>/...
const { roots: ROOTS, hosts, python = "/usr/bin/python3" } = JSON.parse(await readFile(path.join(PUBLIC, "..", "config.json"), "utf8"));
const SKIP = new Set(["node_modules", "venv", "__pycache__", "site-packages", "Library"]);
const HOSTS = new Set([...hosts, `127.0.0.1:${PORT}`, `localhost:${PORT}`]);
// The version is in the URL, so browsers may keep these files for good.
const THREE_DIR = path.join(PUBLIC, "../node_modules/three");
const LIB = `/lib/three-${JSON.parse(await readFile(path.join(THREE_DIR, "package.json"), "utf8")).version}/`;
const LIB_FILES = {
  "three.module.js": "build/three.module.js",
  "three.core.js": "build/three.core.js",
  "OrbitControls.js": "examples/jsm/controls/OrbitControls.js",
  "STLLoader.js": "examples/jsm/loaders/STLLoader.js",
};
const ORIGINS = new Set([...hosts.map((h) => `https://${h}`), `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const STATUSES = new Set(["todo", "doing", "review", "done"]);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };

async function walk(dir, out) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  await Promise.all(entries.map((e) => {
    if (e.name.startsWith(".") || SKIP.has(e.name)) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, out); // symlinks are neither, so never followed
    if (e.isFile() && /\.(stl|gcode\.3mf)$/i.test(e.name)) out.push(p);
  }));
}

// Every version of a model seen here is kept, compressed, so the page can compare them.
// The model files themselves are never written.
const VERSIONS = process.env.MODELS_VERSIONS || path.join(PUBLIC, "..", "versions");
const versions = JSON.parse(await readFile(path.join(VERSIONS, "index.json"), "utf8").catch((e) => { if (e.code === "ENOENT") return "{}"; throw e; }));
const versionId = (hash) => hash.slice(0, 32);
function wholeStl(b) {
  return (b.length > 84 && b.length === 84 + 50 * b.readUInt32LE(80)) || /endsolid[^\n]*\s*$/.test(b.subarray(-200).toString("latin1"));
}
async function keepVersions(found) {
  let changed = false;
  for (const { file, info } of found) {
    const id = versionId(info.hash), had = Object.hasOwn(versions, info.key) ? versions[info.key] : [];
    if (info.hash.length !== 64 || had.some((v) => v.id === id) || Date.now() - info.mtime < 10000) continue;
    const body = await readFile(file);
    // Skip a file that is still being written; the next scan will see it finished.
    if (!wholeStl(body) || createHash("sha256").update(body).digest("hex") !== info.hash) continue;
    await mkdir(VERSIONS, { recursive: true });
    await writeFile(path.join(VERSIONS, `${id}.stl.gz`), await gzip(body));
    versions[info.key] = [...had, { id, mtime: info.mtime }];
    changed = true;
  }
  if (!changed) return;
  const index = path.join(VERSIONS, "index.json");
  await writeFile(index + ".new", JSON.stringify(versions, null, 1));
  await rename(index + ".new", index);
}

// names.json gives friendly titles and kinds (main/test/old). Files it doesn't know
// still show up, under their project folder with a tidied file name.
function describe(rules, project, rel) {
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

// Print facts from a Bambu Studio slice. unzip is given the path as an argument, never a shell.
const sliceCache = new Map();
async function readSlice(file, s) {
  const tag = `${s.size}:${s.mtimeMs}`, old = sliceCache.get(file);
  if (old?.tag === tag) return old.facts;
  const part = async (name) => (await run("/usr/bin/unzip", ["-p", file, name], { maxBuffer: 8e6 })).stdout;
  const [info, settings] = await Promise.all([part("Metadata/slice_info.config"), part("Metadata/project_settings.config").then(JSON.parse)]);
  const sum = (key) => [...info.matchAll(new RegExp(`key="${key}" value="([\\d.]+)"`, "g"))].reduce((n, m) => n + Number(m[1]), 0);
  const facts = {
    copies: (info.match(/<object /g) || []).length || 1,
    seconds: sum("prediction"), grams: sum("weight"),
    walls: Number(settings.wall_loops), bottoms: Number(settings.bottom_shell_layers),
    layer: Number(settings.layer_height), support: settings.enable_support === "1",
    filament: [settings.filament_type].flat()[0], plate: settings.curr_bed_type, printer: settings.printer_model || settings.printer_settings_id,
  };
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
const idOf = (file) => createHash("sha256").update(file).digest("hex").slice(0, 16);

const slices = new Map();
let index = new Map(), scanning = null, scannedAt = 0;
function scan() {
  if (scanning) return scanning;
  if (Date.now() - scannedAt < 3000) return Promise.resolve();
  return (scanning = (async () => {
    const next = new Map();
    const rules = JSON.parse(await readFile(NAMES, "utf8"));
    for (const root of ROOTS) {
      const files = [];
      await walk(root.dir, files);
      const groups = new Map(); // one entry per project or worktree
      const groupOf = (file) => path.relative(root.dir, file).split(path.sep).slice(0, root.depth).join("/");
      for (const file of files.filter((f) => /\.stl$/i.test(f))) {
        const s = await stat(file).catch(() => null);
        if (!s) continue;
        const parts = path.relative(root.dir, file).split(path.sep);
        const id = idOf(file);
        next.set(id, { file, info: {
          id, ...describe(rules, parts[0], parts.slice(root.depth).join("/")),
          source: root.depth > 1 ? `Orca：${parts[1]}` : "專案",
          file: parts.slice(root.depth).join("/"), mtime: s.mtimeMs, slices: [],
          hash: await contentHash(file, s).catch(() => id),
        } });
        groups.set(groupOf(file), [...(groups.get(groupOf(file)) || []), next.get(id)]);
      }
      for (const [group, models] of groups) {
        await attachSlices(files.filter((f) => /\.gcode\.3mf$/i.test(f) && groupOf(f) === group), models);
      }
    }
    // Same part in several places: identical files collapse to one, and only the
    // newest version stays in the main list; the rest are filed as old.
    const seen = new Map(), found = [...next.values()];
    for (const [id, { info }] of [...next].sort((a, b) => b[1].info.mtime - a[1].info.mtime)) {
      const had = seen.get(info.key);
      if (!had) seen.set(info.key, new Set([info.hash]));
      else if (had.has(info.hash)) next.delete(id);
      else { had.add(info.hash); info.kind = "old"; }
    }
    await keepVersions(found).catch((e) => console.error("versions", e.message));
    for (const { info } of next.values()) {
      const all = Object.hasOwn(versions, info.key) ? versions[info.key] : [];
      info.versions = all.filter((v) => v.id !== versionId(info.hash)).sort((a, b) => b.mtime - a.mtime).slice(0, 20);
    }
    index = next; scannedAt = Date.now();
  })().finally(() => { scanning = null; }));
}

// Send text gzipped with an ETag: an unchanged file costs the browser one empty 304.
// Compressed copies are kept in memory, newest version of each file only.
const packed = new Map();
async function sendCached(req, res, type, key, version, load) {
  const etag = `W/"${createHash("sha256").update(key + version).digest("hex").slice(0, 20)}"`;
  res.setHeader("etag", etag);
  res.setHeader("vary", "accept-encoding");
  if (String(req.headers["if-none-match"]).split(/,\s*/).includes(etag)) return res.writeHead(304).end();
  const zip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  let body = zip && packed.get(key)?.etag === etag ? packed.get(key).body : null;
  if (!body) {
    body = Buffer.from(await load());
    if (zip) packed.set(key, { etag, body: (body = await gzip(body)) });
  }
  res.writeHead(200, { "content-type": type, "content-length": body.length, ...(zip && { "content-encoding": "gzip" }) });
  res.end(req.method === "HEAD" ? undefined : body);
}
const attachment = (name) => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

async function readBody(req) {
  let body = "";
  for await (const chunk of req.setEncoding("utf8")) {
    body += chunk;
    if (body.length > 20000) throw new Error("body too large");
  }
  return JSON.parse(body);
}
// Task changes from the page. Goes through model-tasks.py so its file lock covers the AIs too.
async function writeTask(id, body) {
  const text = String(body.text ?? "").trim().slice(0, 4000);
  const args = [path.join(PUBLIC, "..", "model-tasks.py")];
  if (id) {
    if (body.status && !STATUSES.has(body.status)) return "狀態不正確";
    if (!text && !body.status) return "請輸入內容";
    args.push("log", id, "--type=note", `--text=${text}`);
    if (body.status) args.push(`--status=${body.status}`);
  } else {
    const title = String(body.title ?? "").trim().slice(0, 200);
    if (!title) return "請輸入標題";
    args.push("add", `--text=${text}`, `--project=${String(body.project ?? "").slice(0, 100)}`);
    if (body.model) args.push(`--model=${String(body.model).slice(0, 200)}`);
    args.push("--by=主人", "--", title);
  }
  if (id) args.push("--by=主人");
  await run(python, args, { timeout: 10000 });
  return null;
}

http.createServer(async (req, res) => {
  const send = (code, type, body) => res.writeHead(code, { "content-type": type }).end(body);
  try {
    res.setHeader("cache-control", "private, no-cache");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    if (!HOSTS.has(String(req.headers.host).toLowerCase())) return send(403, "text/plain", "forbidden");
    const url = new URL(req.url, "http://x");
    const write = url.pathname.match(/^\/api\/tasks(?:\/(\d{1,9}))?$/);
    if (req.method === "POST" && write) {
      // Only this page may write: other sites can't set this Origin or send JSON without a preflight.
      if (!ORIGINS.has(req.headers.origin) || !/^application\/json\b/.test(req.headers["content-type"] || "")) {
        return send(403, "text/plain", "forbidden");
      }
      let body;
      try { body = await readBody(req); } catch { return send(400, "text/plain; charset=utf-8", "內容格式不正確或太長"); }
      if (!body || typeof body !== "object") return send(400, "text/plain; charset=utf-8", "內容格式不正確");
      const problem = await writeTask(write[1], body);
      return problem ? send(400, "text/plain; charset=utf-8", problem) : send(200, "application/json", "{}");
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "not allowed");
    if (url.pathname === "/api/models") {
      await scan();
      const list = [...index.values()].map(({ info: { hash, key, ...m } }) => m).sort((a, b) => a.order - b.order || b.mtime - a.mtime);
      return send(200, "application/json", JSON.stringify(list));
    }
    if (url.pathname === "/api/tasks") {
      const text = await readFile(TASKS, "utf8").catch((e) => { if (e.code === "ENOENT") return ""; throw e; });
      const tasks = new Map();
      for (const line of text.split("\n")) {
        let e; try { e = JSON.parse(line); } catch { continue; }
        const t = tasks.get(e.task) || { id: e.task, title: "", project: "", models: [], status: "todo", log: [] };
        for (const k of ["title", "project", "models", "status"]) if (e[k]) t[k] = e[k];
        t.log.push({ by: e.by, type: e.type, at: e.at, text: e.text, status: e.status });
        tasks.set(e.task, t);
      }
      return send(200, "application/json", JSON.stringify([...tasks.values()]));
    }
    const m = url.pathname.match(/^\/api\/model\/([0-9a-f]{16})$/);
    if (m) {
      if (!index.has(m[1])) await scan();
      const hit = index.get(m[1]);
      const s = hit && await stat(hit.file).catch(() => null);
      if (!s) return send(404, "text/plain", "not found");
      if (!url.searchParams.has("download")) {
        return await sendCached(req, res, "model/stl", hit.file, `${s.size}:${s.mtimeMs}`, () => readFile(hit.file));
      }
      res.writeHead(200, { "content-type": "model/stl", "content-length": s.size, "content-disposition": attachment(path.basename(hit.file)) });
      return createReadStream(hit.file).on("error", () => res.destroy()).pipe(res);
    }
    const version = url.pathname.match(/^\/api\/version\/([0-9a-f]{32})$/)?.[1];
    if (version) {
      const file = path.join(VERSIONS, `${version}.stl.gz`);
      if (!(await stat(file).catch(() => null))) return send(404, "text/plain", "not found");
      return await sendCached(req, res, "model/stl", file, version, async () => gunzip(await readFile(file)));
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
    const name = url.pathname.startsWith(LIB) ? url.pathname.slice(LIB.length) : "";
    const lib = Object.hasOwn(LIB_FILES, name) && LIB_FILES[name];
    if (lib) {
      res.setHeader("cache-control", "private, max-age=31536000, immutable");
      // The page's CSP allows no inline import map, so point "three" at our copy here.
      return await sendCached(req, res, TYPES[".js"], url.pathname, LIB, async () =>
        (await readFile(path.join(THREE_DIR, lib), "utf8")).replaceAll("from 'three'", "from './three.module.js'"));
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!/^(index\.html|app\.js|compare\.js|assemblies\.json)$/.test(rel)) return send(404, "text/plain", "not found");
    const file = path.join(PUBLIC, rel), s = await stat(file);
    return await sendCached(req, res, TYPES[path.extname(rel)], file, `${s.size}:${s.mtimeMs}:${LIB}`, async () =>
      (await readFile(file, "utf8")).replaceAll("/lib/three/", LIB));
  } catch (e) {
    console.error(new Date().toISOString(), req.url, e.message);
    if (!res.headersSent) send(500, "text/plain", "error"); else res.destroy();
  }
}).listen(PORT, "127.0.0.1", () => console.log(new Date().toISOString(), `listening on 127.0.0.1:${PORT}`));
// Notice new versions even when nobody has the page open.
setInterval(() => scan().catch((e) => console.error("scan", e.message)), 5 * 60000);
scan().catch((e) => console.error("scan", e.message));
