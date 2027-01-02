// Started with one command, as someone who has never seen this program: own home folder, no config file.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { meshProblem, volume } from "../tune.mjs";
import { pack } from "../mesh.mjs";
import { findChrome } from "../shot.mjs";
import { openPage, startChrome } from "./browser.mjs";
import { box, sliced } from "./site.mjs";

const HERE = path.join(import.meta.dirname, ".."), CLI = path.join(HERE, "cli.mjs");
const chrome = findChrome();
let dir, home, bare;
const started = [];
before(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "models viewer cli ")));
  home = path.join(dir, "home"); bare = path.join(dir, "bin");
  await Promise.all([mkdir(home), mkdir(bare)]);
  await symlink(process.execPath, path.join(bare, "node"));
  await put("one/cube.stl", box(10, 10, 10));
  await put("one/vase/vase.stl", box(20, 20, 20));
  await put("two words/part one.stl", box(5, 5, 5));
  await put("none/readme.txt", "nothing here");
});
after(async () => { for (const p of started) p.kill(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }); });
const put = async (rel, body) => { const f = path.join(dir, rel); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, body); };
// Runs until the page is up or the program ends. Without tools, PATH has Node only.
async function start(args, { cwd = dir, tools = false, own = home } = {}) {
  const { XDG_DATA_HOME, LOCALAPPDATA, ...env } = process.env;
  for (const k of Object.keys(env)) if (/^MODEL/.test(k)) delete env[k];
  const p = spawn(process.execPath, [CLI, "--no-open", ...args], { cwd, env: { ...env, CHROME: chrome, HOME: own, USERPROFILE: own, ...(!tools && { PATH: bare, MODELS_APPS: path.join(dir, "no apps") }) } });
  started.push(p);
  let out = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; });
  const code = await new Promise((ok) => { p.on("close", ok); p.stdout.on("data", () => { if (out.includes("Stop with Ctrl-C")) ok(null); }); });
  return { p, out, code, url: out.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0], data: out.match(/Data +(.+)/)?.[1] };
}
const models = async (s) => (await fetch(s.url + "/api/models")).json();
const post = (s, url, body) => fetch(s.url + url, { method: "POST", headers: { "content-type": "application/json", origin: s.url }, body: JSON.stringify(body) });
async function listing(folder) {
  const names = (await readdir(folder, { recursive: true })).sort();
  return Promise.all(names.map(async (n) => { const s = await stat(path.join(folder, n)); return [n, s.size, s.mtimeMs]; }));
}

test("a folder opens without a config file, and nothing is written into it", async () => {
  const before = await listing(path.join(dir, "one")), s = await start(["one"]);
  const { models: list, layouts } = await models(s);
  assert.deepEqual(list.map((m) => [m.title, m.label]).sort(), [["one", "cube"], ["vase", "vase"]]);
  assert.deepEqual(layouts, []); // none of the author's own settings
  const mesh = await fetch(`${s.url}/api/mesh/${list[0].v}`);
  assert.equal(mesh.status, 200);
  assert.equal((await post(s, `/api/prints/${list[0].id}`, { result: "good", text: "fits" })).status, 200);
  assert.deepEqual(await listing(path.join(dir, "one")), before);
  assert.ok(s.data.startsWith(home + path.sep), s.data);
  assert.ok(existsSync(path.join(s.data, "printlog", "log.json")));
  // Other sites stay out, as with a config file.
  assert.equal((await fetch(s.url + "/api/tasks", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status, 403);
});
test("a sliced file beside a model shows its print facts, and a broken one does no harm", async () => {
  await put("sliced/cube.stl", box(10, 10, 10));
  await put("sliced/cube_one.gcode.3mf", sliced());
  await put("sliced/vase/vase.stl", box(20, 20, 20));
  await put("sliced/vase/vase_one.gcode.3mf", sliced({ part: 0xfffffff0 }));
  await put("sliced/vase/vase_two.gcode.3mf", sliced({ list: 0xfffffff0 }));
  const s = await start(["sliced"]), { models: list } = await models(s);
  assert.deepEqual(Object.fromEntries(list.map((m) => [m.stem, m.slices.map((x) => [x.seconds, x.grams])])), { cube: [[3600, 12.5]], vase: [] });
});
test("several folders, a path with spaces, and the current folder", async () => {
  const s = await start(["one", "two words"]);
  assert.deepEqual((await models(s)).models.map((m) => m.title).sort(), ["one", "two words", "vase"]);
  const here = await start([], { cwd: path.join(dir, "two words") });
  assert.deepEqual((await models(here)).models.map((m) => [m.title, m.file]), [["two words", "part one.stl"]]);
  assert.notEqual(here.data, s.data);
});
test("a taken port: another one, or a clear message when it was asked for", async () => {
  // 8795 may be in use on this computer already, which is just as good.
  const other = createServer();
  await new Promise((ok) => other.once("error", ok).listen(8795, "127.0.0.1", ok));
  const own = createServer();
  await new Promise((ok) => own.listen(0, "127.0.0.1", ok));
  try {
    const s = await start(["one/vase"]);
    assert.notEqual(new URL(s.url).port, "8795");
    assert.equal((await models(s)).models.length, 1);
    const asked = await start(["one", "two words", `--port=${own.address().port}`], { own: path.join(dir, "home2") });
    assert.equal(asked.code, 1);
    assert.match(asked.out, /is taken/);
  } finally { other.close(); own.close(); }
});
test("started twice, the first one is shown", async () => {
  const own = path.join(dir, "home3"), a = await start(["one"], { own }), b = await start(["one"], { own });
  assert.equal(b.code, 0);
  assert.match(b.out, /already running/);
  assert.equal(b.url, a.url);
  a.p.kill("SIGINT");
  await new Promise((ok) => a.p.once("exit", ok));
  assert.equal((await start(["one"], { own })).code, null);
});
test("no STL files, no such folder and wrong options are explained", async () => {
  const says = async (args, words) => { const s = await start(args); assert.equal(s.code, 1, s.out); assert.match(s.out, words); };
  await says(["none"], /no STL files[^]*--demo/);
  await says(["nowhere"], /There is no folder/);
  await says(["one/cube.stl"], /is a file/);
  await says(["one", "one/vase"], /inside another/);
  await says(["--what"], /--help/);
  await says(["--port=abc"], /--port needs/);
  assert.match((await start(["--help"])).out, /--demo/);
});
test("without OpenSCAD and Bambu Studio the page works and says what is missing", async () => {
  const s = await start(["--demo"], { own: path.join(dir, "home4") }), { models: list, layouts, absent } = await models(s);
  assert.match(s.out, /OpenSCAD[^]*Bambu Studio/);
  assert.deepEqual(Object.keys(absent), ["openscad", "slicer"]);
  assert.equal(layouts[0].parts.back.length, 1); // the places that came with the example
  assert.match(layouts[0].problem, /OpenSCAD/);
  const back = list.find((m) => m.stem === "back");
  assert.deepEqual([back.tune.controls, back.tune.note], [[], absent.openscad]);
  assert.equal((await post(s, "/api/tasks", { title: "wider" })).status, 200); // tasks need nothing else installed
  assert.equal((await (await fetch(s.url + "/api/tasks")).json()).length, 2);
});
test("the example has an assembly, sizes to change, an older version and a marked task", { skip: process.platform === "win32" }, async () => {
  const s = await start(["--demo"], { tools: true, own: path.join(dir, "home5") }), { models: list, layouts, english, absent } = await models(s);
  const back = list.find((m) => m.stem === "back"), zh = /[\u4e00-\u9fff]/;
  assert.equal(back.versions.length, 1);
  assert.equal((await fetch(`${s.url}/api/mesh/${back.versions[0].id}`)).status, 200);
  const [task] = await (await fetch(s.url + "/api/tasks")).json(), mark = await (await fetch(`${s.url}/api/marks/${task.log[0].marks}.json`)).json();
  assert.deepEqual([task.project, task.models, mark.open, mark.marks[0].id, mark.marks[0].v], [back.title, ["back"], back.id, back.id, back.v]);
  for (const m of list) for (const text of [m.title, m.label, ...m.versions.map((v) => v.note), ...(m.tune?.controls || []).flatMap((c) => [c.label, c.hint])]) assert.ok(!zh.test(text) || english[text], text);
  const files = await readdir(path.join(HERE, "examples"), { recursive: true, withFileTypes: true });
  const sizes = await Promise.all(files.filter((e) => e.isFile()).map((e) => stat(path.join(e.parentPath, e.name))));
  assert.ok(sizes.reduce((n, x) => n + x.size, 0) < 1e6);
  for (const m of list) assert.equal(meshProblem(pack(readFileSync(path.join(HERE, "examples/phone-stand", m.file)))), null, m.stem);
  assert.equal((await post(s, "/api/tasks", { title: "wider", project: back.title, model: "back" })).status, 200);
  if (absent.openscad) return;
  assert.equal(layouts[0].problem, undefined);
  const made = async (slot, shelf) => { const r = await fetch(`${s.url}/api/tune/${back.id}.mesh?slot=${slot}&shelf=${shelf}`); assert.equal(r.status, 200, `slot ${slot}, shelf ${shelf}`); return volume(Buffer.from(await r.arrayBuffer())); };
  const now = volume(pack(readFileSync(path.join(HERE, "examples/phone-stand/back.stl"))));
  assert.ok(Math.abs(await made(7, 50) - now) < 1, "back.stl is up to date with its design");
  assert.ok(await made(12, 50) < now);
  for (const [slot, shelf] of [[5, 46], [20, 46], [5, 60], [20, 60]]) await made(slot, shelf);
});
test("the page follows the browser's language until another one is chosen", { skip: !existsSync(chrome) && "Chrome is not installed" }, async () => {
  const s = await start(["one"], { own: path.join(dir, "home6") });
  const browser = await startChrome();
  try {
    for (const [language, chosen, title] of [["de-DE", null, "My 3D models"], ["zh-TW", null, "我的 3D 模型"], ["zh-TW", "en", "My 3D models"], ["en-GB", "zh", "我的 3D 模型"]]) {
      const page = await openPage(browser);
      await page.evaluateOnNewDocument((l, c) => { Object.defineProperty(navigator, "language", { get: () => l }); if (c) localStorage.setItem("lang", c); }, language, chosen);
      await page.goto(s.url);
      await page.waitForFunction((x) => document.title === x, {}, title);
      await page.waitForFunction(() => document.querySelector("#list button"));
    }
    // A wait that fails says why: here the page has no 3D and never gets as far as its list.
    const broken = await openPage(browser), failed = new Promise((r) => broken.once("pageerror", r));
    await broken.evaluateOnNewDocument(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    await broken.goto(s.url);
    await failed;
    broken.setDefaultTimeout(500);
    await assert.rejects(broken.waitForFunction(() => document.querySelector("#list button")), /waitForFunction failed after .*\nIt waited for: .*#list button.*\nThe page: .*0 models in the list.*\nIts errors: .*WebGL/);
  } finally { await browser.close(); }
});
test("the package holds what it needs, and not the author's settings", () => {
  const [{ files }] = JSON.parse(execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["pack", "--dry-run", "--json"], { cwd: HERE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" }));
  const names = files.map((f) => f.path);
  for (const f of ["cli.mjs", "mcp.mjs", "server.mjs", "zip.mjs", "slices.mjs", "convert.mjs", "drops.mjs", "model-tasks.mjs", "tasks.mjs", "trash.mjs", "public/app.js", "layouts/marker.scad", "examples/phone-stand/back.stl", "examples/settings/tasks.jsonl", "examples/settings/versions/index.json", "examples/settings/layouts/layouts.json"]) assert.ok(names.includes(f), f);
  assert.ok(names.some((f) => /^examples\/settings\/marks\/.+\.json$/.test(f)));
  for (const f of ["names.json", "tune.json", "layouts/layouts.json", "config.json", "tasks.jsonl", "deleted.json"]) assert.ok(!names.includes(f), f);
  // npm installs the development packages first, and slowly, when one of these exists.
  const { scripts } = JSON.parse(readFileSync(path.join(HERE, "package.json"), "utf8"));
  for (const k of ["build", "prepare", "prepack", "preinstall", "install", "postinstall"]) assert.equal(scripts[k], undefined, k);
});
test("the entry for the MCP Registry belongs to this package and version", () => {
  const read = (f) => JSON.parse(readFileSync(path.join(HERE, f), "utf8")), entry = read("server.json"), own = read("package.json"), [it] = entry.packages;
  assert.deepEqual([entry.name, entry.version, it.identifier, it.version], [own.mcpName, own.version, own.name, own.version]);
  assert.ok(entry.description.length <= 100);
});
