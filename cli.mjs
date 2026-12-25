#!/usr/bin/env node
// models-viewer in one command: shows the STL files in a folder, without a config file.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, rmSync, statSync } from "node:fs";
import { cp, mkdir, opendir, readFile, readdir, utimes, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url)), WINDOWS = process.platform === "win32", MAC = process.platform === "darwin";
const HELP = `models-viewer: look at the STL files in a folder, in your browser.

  models-viewer [folder ...]     the current folder when none is given
  models-viewer --demo           an example project: a phone stand
  models-viewer mcp [folder ...] for an AI agent (MCP over stdin and stdout); also with --demo

  --port <number>   default 8795, or a free one if that is taken
  --no-open         do not open the browser
  --help

Your model files are only read. Stop with Ctrl-C.`;
let mcp = false, Problem;
const stop = (why) => { if (mcp) throw new Problem(why); console.error(why); process.exit(1); }; // an agent is told in the answer to what it asked
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) stop(`models-viewer needs Node.js 22.13 or later; this is ${process.version}. See https://nodejs.org`);
({ Problem } = await import("./shot.mjs")); // after the check of the Node version; mcp.mjs knows it as a mistake it can explain

let options, folders;
try {
  ({ values: options, positionals: folders } = parseArgs({ allowPositionals: true, options: { demo: { type: "boolean" }, port: { type: "string" }, "no-open": { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
} catch (e) { stop(`${e.message}\n\n${HELP}`); }
if (folders[0] === "mcp") { mcp = !options.help; folders.shift(); }
if (options.help) { console.log(HELP); process.exit(0); }
// The system's own folder for app data. Each set of model folders has its own place in it.
const appData = path.join(WINDOWS ? process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local")
  : MAC ? path.join(homedir(), "Library", "Application Support") : process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"), "models-viewer");
const real = (dir) => { try { return realpathSync(dir); } catch { return dir; } }; // the home folder may be a link
let data; // where tasks, marks and versions are kept
async function choose() {
  if (options.demo && folders.length) stop("Use --demo without folders.");
  if (options.port && !(/^\d{1,5}$/.test(options.port) && options.port > 0 && options.port < 65536)) stop("--port needs a number from 1 to 65535.");
  if (options.demo) {
    data = path.join(appData, "demo");
    folders = [path.join(data, "projects")];
  } else {
    if (mcp && !folders.length && [real(homedir()), path.parse(process.cwd()).root].includes(real(process.cwd()))) stop("Which folder has the models? Put its path after \"mcp\" in the settings of this MCP server.");
    folders = [...new Set((folders.length ? folders : ["."]).map((f) => {
      const dir = path.resolve(f.replace(/^~(?=$|[\\/])/, homedir())); // Windows leaves the ~ to us
      if (!existsSync(dir)) stop(`There is no folder ${dir}`);
      if (!statSync(dir).isDirectory()) stop(`${dir} is a file. Give the folder it is in.`);
      return realpathSync(dir);
    }))].sort();
    const inside = folders.find((f) => folders.some((g) => f !== g && f.startsWith(g + path.sep)));
    if (inside) stop(`${inside} is inside another folder you gave. Leave it out.`);
    const empty = [];
    if (!mcp) for (const f of folders) if (!(await hasStl(f))) empty.push(f); // an agent may be about to make the first one
    if (empty.length === folders.length) stop(`There are no STL files in ${folders.join(" or ")}\nGive the folder with your models:  models-viewer path/to/models\nOr look at an example first:       models-viewer --demo`);
    for (const f of empty) console.log(`No STL files in ${f} yet.`);
    const name = path.basename(folders[0]).replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 40) || "models";
    data = path.join(appData, `${name}-${createHash("sha256").update(folders.join("\n")).digest("hex").slice(0, 8)}`);
  }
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

const { hold } = await import("./tasks.mjs"); // after the check of the Node version
const opens = options.demo ? "/#asm-phone-stand" : ""; // what the page shows first
let mine = false, own = null; // the address of the page, when this program is what shows it
const running = () => path.join(data, "running.json");
async function other() {
  const first = await readFile(running(), "utf8").then(JSON.parse, () => null);
  return first && await fetch(`${first.url}/api/running`, { signal: AbortSignal.timeout(2000) }).then((r) => r.text(), () => "") === first.id ? first.url : null;
}
// Started twice for the same folders: two servers would overwrite each other's records, so the first one is used.
async function page() {
  if (own) return own;
  if (!data) await choose();
  await mkdir(data, { recursive: true });
  for (let i = 0; i < 50; i++) {
    const url = await other();
    if (url) return url;
    if (mine ||= hold(path.join(data, "running.lock"))) return (own = await start());
    await new Promise((r) => setTimeout(r, 200)); // another one is starting
  }
  stop(`Another models-viewer uses ${data} but does not answer. Stop it and try again.`);
}
if (mcp) await agent();
else {
  const url = await page();
  if (!own) console.log(`models-viewer is already running for this: ${url}`);
  show(url + opens);
}

// Only the protocol may use the standard output, so everything else that is printed goes to the error output.
async function agent() {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(process.stderr);
  const { serveMcp } = await import("./mcp.mjs");
  let opening = null;
  // Opened at once, so that the versions of now are kept to compare with; and again when the program that showed it has ended.
  const open = async () => {
    const url = await (opening ||= page().finally(() => { opening = null; }));
    return { url, records: { tasks: path.join(data, "tasks.jsonl"), marks: path.join(data, "marks"), printlog: path.join(data, "printlog") } };
  };
  const { end, closed } = serveMcp({ open, output: write });
  open().then(({ url }) => fetch(url + "/api/models")).catch((e) => console.error(e.message));
  const leave = async () => { await end(); if (own) rmSync(running(), { force: true }); process.exit(0); };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, leave);
  closed.then(leave);
}

async function start() {
  if (options.demo && !existsSync(folders[0])) await makeDemo();
  // Names, assemblies and sizes to change start empty; docs/reference.md says what they can hold.
  await mkdir(path.join(data, "layouts"), { recursive: true });
  for (const f of ["names.json", "tune.json", "layouts/layouts.json"]) await writeFile(path.join(data, f), "[]\n", { flag: "wx" }).catch((e) => { if (e.code !== "EEXIST") throw e; });
  await cp(path.join(HERE, "layouts", "marker.scad"), path.join(data, "layouts", "marker.scad"));

  const tools = { openscad: findOpenscad(), slicer: findSlicer() };
  // An agent's program starts and stops often: each folder keeps its own port, so that the links in the chat stay right.
  const usual = mcp ? 20000 + parseInt(createHash("sha256").update(data).digest("hex").slice(0, 6), 16) % 12000 : 8795;
  const port = options.port ? Number(options.port) : await free(usual) || await free(0);
  if (options.port && !(await free(port))) stop(`Port ${port} is taken. Leave out --port to use a free one.`);
  const url = `http://127.0.0.1:${port}`, id = createHash("sha256").update(`${process.pid} ${Date.now()} ${data}`).digest("hex");
  await writeFile(path.join(data, "config.json"), JSON.stringify({
    roots: folders.map((dir) => ({ label: path.basename(dir), name: path.basename(dir) || "models", dir, depth: 1 })), hosts: [],
    openscad: tools.openscad, ...(tools.slicer && MAC && { bambuStudio: tools.slicer }), quick: { id, slicer: tools.slicer },
  }, null, 1));
  Object.assign(process.env, { MODELS_PORT: port, MODELS_CONFIG: path.join(data, "config.json"), MODELS_NAMES: path.join(data, "names.json"), MODELS_TUNE: path.join(data, "tune.json"), MODELS_LAYOUTS: path.join(data, "layouts"),
    MODELS_VERSIONS: path.join(data, "versions"), MODELS_PRINTLOG: path.join(data, "printlog"), MODELS_MARKS: path.join(data, "marks"), MODEL_TASKS_FILE: path.join(data, "tasks.jsonl") });
  const { server } = await import("./server.mjs");
  if (!server.listening) await once(server, "listening").catch((e) => stop(`Could not start: ${e.message}`));
  await writeFile(running(), JSON.stringify({ url, id }));
  if (mcp) return url;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { rmSync(running(), { force: true }); process.exit(0); });

  console.log(`
  models-viewer   ${url}

  Models   ${folders.join("\n           ")}${options.demo ? "\n           (your own copy of the example: change it as you like)" : "   (only read, never changed)"}
  Data     ${data}
           tasks, marks, versions and print records${options.demo ? "; delete this folder to start the example afresh" : ""}
`);
  const absent = [
    !tools.openscad && "OpenSCAD: needed to change sizes on the page and to follow assemblies in a design. https://openscad.org",
    !tools.slicer && "Bambu Studio: needed to slice models. https://bambulab.com/download/studio",
  ].filter(Boolean);
  if (absent.length) console.log(`  Not found, and fine without:\n${absent.map((a) => `  - ${a}`).join("\n")}\n`);
  console.log("  Stop with Ctrl-C.");
  return url;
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
