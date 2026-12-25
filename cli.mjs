#!/usr/bin/env node
// models-viewer in one command: shows the STL files in a folder, without a config file.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, rmSync, statSync } from "node:fs";
import { cp, mkdir, opendir, readFile, readdir, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url)), WINDOWS = process.platform === "win32", MAC = process.platform === "darwin";
const HELP = `models-viewer: look at the STL files in a folder, in your browser.

  models-viewer [folder ...]     the current folder when none is given
  models-viewer --demo           an example project: a phone stand

  --port <number>   default 8795, or a free one if that is taken
  --no-open         do not open the browser
  --help

Your model files are only read. Stop with Ctrl-C.`;
const stop = (why) => { console.error(why); process.exit(1); };
if (Number(process.versions.node.split(".")[0]) < 22) stop(`models-viewer needs Node.js 22 or later; this is ${process.version}. See https://nodejs.org`);

let options, folders;
try {
  ({ values: options, positionals: folders } = parseArgs({ allowPositionals: true, options: { demo: { type: "boolean" }, port: { type: "string" }, "no-open": { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
} catch (e) { stop(`${e.message}\n\n${HELP}`); }
if (options.help) { console.log(HELP); process.exit(0); }
if (options.demo && folders.length) stop("Use --demo without folders.");
if (options.port && !(/^\d{1,5}$/.test(options.port) && options.port > 0 && options.port < 65536)) stop("--port needs a number from 1 to 65535.");

// The system's own folder for app data. Each set of model folders has its own place in it.
const appData = path.join(WINDOWS ? process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local")
  : MAC ? path.join(homedir(), "Library", "Application Support") : process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"), "models-viewer");
let data;
if (options.demo) {
  data = path.join(appData, "demo");
  folders = [path.join(data, "projects")];
} else {
  folders = [...new Set((folders.length ? folders : ["."]).map((f) => {
    const dir = path.resolve(f.replace(/^~(?=$|[\\/])/, homedir())); // Windows leaves the ~ to us
    if (!existsSync(dir)) stop(`There is no folder ${dir}`);
    if (!statSync(dir).isDirectory()) stop(`${dir} is a file. Give the folder it is in.`);
    return realpathSync(dir);
  }))].sort();
  const inside = folders.find((f) => folders.some((g) => f !== g && f.startsWith(g + path.sep)));
  if (inside) stop(`${inside} is inside another folder you gave. Leave it out.`);
  const empty = [];
  for (const f of folders) if (!(await hasStl(f))) empty.push(f);
  if (empty.length === folders.length) stop(`There are no STL files in ${folders.join(" or ")}\nGive the folder with your models:  models-viewer path/to/models\nOr look at an example first:       models-viewer --demo`);
  for (const f of empty) console.log(`No STL files in ${f} yet.`);
  const name = path.basename(folders[0]).replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 40) || "models";
  data = path.join(appData, `${name}-${createHash("sha256").update(folders.join("\n")).digest("hex").slice(0, 8)}`);
}
// Looks where the server looks: not in hidden folders, and not through links.
async function hasStl(dir) {
  const later = [];
  try {
    for await (const e of await opendir(dir)) {
      if (e.name.startsWith(".") || ["node_modules", "venv", "__pycache__", "site-packages", "Library"].includes(e.name)) continue;
      if (e.isFile() && /\.stl$/i.test(e.name)) return true;
      if (e.isDirectory()) later.push(path.join(dir, e.name));
    }
  } catch { return false; }
  for (const d of later) if (await hasStl(d)) return true;
  return false;
}

// Started twice for the same folders: two servers would overwrite each other's records, so show the first one.
const opens = options.demo ? "/#asm-phone-stand" : ""; // what the page shows first
const running = path.join(data, "running.json");
const first = await readFile(running, "utf8").then(JSON.parse, () => null);
if (first && await fetch(`${first.url}/api/running`, { signal: AbortSignal.timeout(2000) }).then((r) => r.text(), () => "") === first.id) {
  console.log(`models-viewer is already running for this: ${first.url}`);
  show(first.url + opens);
} else await start();

async function start() {
  await mkdir(data, { recursive: true });
  if (options.demo && !existsSync(folders[0])) await makeDemo();
  // Names, assemblies and sizes to change start empty; see "Files" in the README for what they can hold.
  await mkdir(path.join(data, "layouts"), { recursive: true });
  for (const f of ["names.json", "tune.json", "layouts/layouts.json"]) await writeFile(path.join(data, f), "[]\n", { flag: "wx" }).catch((e) => { if (e.code !== "EEXIST") throw e; });
  await cp(path.join(HERE, "layouts", "marker.scad"), path.join(data, "layouts", "marker.scad"));

  const tools = { python: findPython(), openscad: findOpenscad(), slicer: findSlicer() };
  const port = options.port ? Number(options.port) : await free(8795) || await free(0);
  if (options.port && !(await free(port))) stop(`Port ${port} is taken. Leave out --port to use a free one.`);
  const url = `http://127.0.0.1:${port}`, id = createHash("sha256").update(`${process.pid} ${Date.now()} ${data}`).digest("hex");
  await writeFile(path.join(data, "config.json"), JSON.stringify({
    roots: folders.map((dir) => ({ label: path.basename(dir), name: path.basename(dir) || "models", dir, depth: 1 })), hosts: [],
    python: tools.python, openscad: tools.openscad, ...(tools.slicer && MAC && { bambuStudio: tools.slicer }), quick: { id, slicer: tools.slicer },
  }, null, 1));
  Object.assign(process.env, { MODELS_PORT: port, MODELS_CONFIG: path.join(data, "config.json"), MODELS_NAMES: path.join(data, "names.json"), MODELS_TUNE: path.join(data, "tune.json"), MODELS_LAYOUTS: path.join(data, "layouts"),
    MODELS_VERSIONS: path.join(data, "versions"), MODELS_PRINTLOG: path.join(data, "printlog"), MODELS_MARKS: path.join(data, "marks"), MODEL_TASKS_FILE: path.join(data, "tasks.jsonl") });
  const { server } = await import("./server.mjs");
  server.on("error", (e) => stop(`Could not start: ${e.message}`));
  if (!server.listening) await new Promise((r) => server.once("listening", r));
  await writeFile(running, JSON.stringify({ url, id }));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { rmSync(running, { force: true }); process.exit(0); });

  console.log(`
  models-viewer   ${url}

  Models   ${folders.join("\n           ")}${options.demo ? "\n           (your own copy of the example: change it as you like)" : "   (only read, never changed)"}
  Data     ${data}
           tasks, marks, versions and print records${options.demo ? "; delete this folder to start the example afresh" : ""}
`);
  const absent = [
    !tools.python && (WINDOWS ? "Saving tasks and marks does not work on Windows yet. Everything else does." : "Python 3.12 or later: needed to save tasks and marks. https://www.python.org"),
    !tools.openscad && "OpenSCAD: needed to change sizes on the page and to follow assemblies in a design. https://openscad.org",
    !tools.slicer && "Bambu Studio: needed to slice models. https://bambulab.com/download/studio",
  ].filter(Boolean);
  if (absent.length) console.log(`  Not found, and fine without:\n${absent.map((a) => `  - ${a}`).join("\n")}\n`);
  console.log("  Stop with Ctrl-C.");
  show(url + opens);
}

// The example goes into the data folder, so that it can be changed like a real project.
async function makeDemo() {
  const from = path.join(HERE, "examples");
  await cp(path.join(from, "settings"), data, { recursive: true });
  // A mark names its model by where the file is.
  for (const f of (await readdir(path.join(data, "marks"))).filter((x) => x.endsWith(".json"))) {
    const text = await readFile(path.join(data, "marks", f), "utf8");
    await writeFile(path.join(data, "marks", f), text.replace(/"@([^"]+)"/g, (_, stl) => JSON.stringify(createHash("sha256").update(path.join(folders[0], stl)).digest("hex").slice(0, 16))));
  }
  const project = path.join(folders[0], "phone-stand"), minutes = (n) => new Date(Date.now() - n * 60000);
  await cp(path.join(from, "phone-stand"), project, { recursive: true });
  for (const [f, age] of [["back.stl", 1], ["base.stl", 2]]) await utimes(path.join(project, f), minutes(age), minutes(age)); // finished files, so they are kept as versions at once
}

function onPath(...names) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) for (const n of names) {
    const f = path.join(dir, WINDOWS ? `${n}.exe` : n);
    if (dir && existsSync(f)) return f;
  }
  return null;
}
function firstOf(...files) { return files.find((f) => existsSync(f)) || null; }
function apps(name) { // where installers put programs that are not on the PATH
  if (MAC) return [process.env.MODELS_APPS || "/Applications", path.join(homedir(), "Applications")].map((d) => path.join(d, name));
  return WINDOWS ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean).map((d) => path.join(d, name)) : [];
}
function findOpenscad() {
  if (MAC) return onPath("openscad") || firstOf(...apps("OpenSCAD.app/Contents/MacOS/OpenSCAD"));
  return WINDOWS ? firstOf(...apps("OpenSCAD\\openscad.com"), ...apps("OpenSCAD (Nightly)\\openscad.com")) || onPath("openscad") : onPath("openscad", "openscad-nightly");
}
function findSlicer() {
  return MAC ? firstOf(...apps("BambuStudio.app")) : WINDOWS ? firstOf(...apps("Bambu Studio\\bambu-studio.exe")) : onPath("bambu-studio", "BambuStudio");
}
function findPython() {
  if (WINDOWS) return null; // model-tasks.py locks its file in a way Windows does not have
  for (const name of ["python3.14", "python3.13", "python3.12", "python3", "python"]) {
    const f = onPath(name);
    // On a Mac /usr/bin/python3 is too old, and asks to install Apple's tools when they are missing.
    if (f && !(MAC && f.startsWith("/usr/bin/")) && spawnSync(f, ["-c", "import sys, fcntl; sys.exit(sys.version_info < (3, 12))"], { timeout: 10000 }).status === 0) return f;
  }
  return null;
}
// The port if nobody uses it (0: any free one), or null.
function free(port) {
  return new Promise((ok) => {
    const s = createServer().once("error", () => ok(null)).listen(port, "127.0.0.1", () => { const { port: got } = s.address(); s.close(() => ok(got)); });
  });
}
function show(url) {
  if (options["no-open"]) return;
  const [command, ...args] = WINDOWS ? ["cmd", "/c", "start", "", url] : [MAC ? "open" : "xdg-open", url];
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => console.log(`Open ${url} in your browser.`)).unref();
}
