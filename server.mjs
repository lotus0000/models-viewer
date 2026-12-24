// Read-only STL viewer for https://models.noidea.work (behind Cloudflare Access).
// Run by launchd through node@22, which has macOS permission for the external SSD.
import http from "node:http";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.MODELS_PORT || 8795);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const NAMES = path.join(PUBLIC, "..", "names.json");
const TASKS = path.join(PUBLIC, "..", "tasks.jsonl"); // written by model-tasks.py
// depth: 1 = <root>/<project>/..., 2 = <root>/<project>/<worktree>/...
const { roots: ROOTS, hosts } = JSON.parse(await readFile(path.join(PUBLIC, "..", "config.json"), "utf8"));
const SKIP = new Set(["node_modules", "venv", "__pycache__", "site-packages", "Library"]);
const HOSTS = new Set([...hosts, `127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const VENDOR = {
  "/vendor/three.module.js": "build/three.module.js",
  "/vendor/three.core.js": "build/three.core.js",
  "/vendor/OrbitControls.js": "examples/jsm/controls/OrbitControls.js",
  "/vendor/STLLoader.js": "examples/jsm/loaders/STLLoader.js",
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

async function walk(dir, out) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  await Promise.all(entries.map((e) => {
    if (e.name.startsWith(".") || SKIP.has(e.name)) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, out); // symlinks are neither, so never followed
    if (e.isFile() && /\.stl$/i.test(e.name)) out.push(p);
  }));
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
      for (const file of files) {
        const s = await stat(file).catch(() => null);
        if (!s) continue;
        const parts = path.relative(root.dir, file).split(path.sep);
        const id = createHash("sha256").update(file).digest("hex").slice(0, 16);
        next.set(id, { file, info: {
          id, ...describe(rules, parts[0], parts.slice(root.depth).join("/")),
          source: root.depth > 1 ? `Orca：${parts[1]}` : "專案",
          file: parts.slice(root.depth).join("/"), mtime: s.mtimeMs,
          hash: await contentHash(file, s).catch(() => id),
        } });
      }
    }
    // Same part in several places: identical files collapse to one, and only the
    // newest version stays in the main list; the rest are filed as old.
    const seen = new Map();
    for (const [id, { info }] of [...next].sort((a, b) => b[1].info.mtime - a[1].info.mtime)) {
      const had = seen.get(info.key);
      if (!had) seen.set(info.key, new Set([info.hash]));
      else if (had.has(info.hash)) next.delete(id);
      else { had.add(info.hash); info.kind = "old"; }
    }
    index = next; scannedAt = Date.now();
  })().finally(() => { scanning = null; }));
}

http.createServer(async (req, res) => {
  const send = (code, type, body) => res.writeHead(code, { "content-type": type }).end(body);
  try {
    res.setHeader("cache-control", "private, no-cache");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    if (!HOSTS.has(String(req.headers.host).toLowerCase())) return send(403, "text/plain", "forbidden");
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "read only");
    const url = new URL(req.url, "http://x");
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
        t.log.push({ by: e.by, type: e.type, at: e.at, text: e.text });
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
      res.writeHead(200, { "content-type": "model/stl" });
      return createReadStream(hit.file).on("error", () => res.destroy()).pipe(res);
    }
    const lib = VENDOR[url.pathname];
    if (lib) {
      // The page's CSP allows no inline import map, so point "three" at our copy here.
      const js = await readFile(path.join(PUBLIC, "../node_modules/three", lib), "utf8");
      return send(200, TYPES[".js"], js.replaceAll(/from 'three'/g, "from '/vendor/three.module.js'"));
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!/^(index\.html|app\.js)$/.test(rel)) return send(404, "text/plain", "not found");
    return send(200, TYPES[path.extname(rel)], await readFile(path.join(PUBLIC, rel)));
  } catch (e) {
    console.error(new Date().toISOString(), req.url, e.message);
    if (!res.headersSent) send(500, "text/plain", "error"); else res.destroy();
  }
}).listen(PORT, "127.0.0.1", () => console.log(new Date().toISOString(), `listening on 127.0.0.1:${PORT}`));
