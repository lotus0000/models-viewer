// The MCP server, as a client runs it: `cli.mjs mcp`, messages over stdin and stdout.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { INSTRUCTIONS, TOOLS } from "../mcp.mjs";
import { findChrome } from "../shot.mjs";
import { box } from "./site.mjs";

const HERE = path.join(import.meta.dirname, ".."), CHINESE = /[\u4e00-\u9fff]/, noChrome = !existsSync(findChrome()) && "Chrome is not installed";
const started = [];
let dir;
before(async () => { dir = await realpath(await mkdtemp(path.join(tmpdir(), "models viewer mcp "))); });
after(async () => { for (const p of started) p.kill("SIGKILL"); await rm(dir, { recursive: true, force: true, maxRetries: 5 }); });

async function client(home, args, { env = {}, cwd = dir, hello = true } = {}) {
  await mkdir(path.join(dir, home), { recursive: true });
  const { XDG_DATA_HOME, LOCALAPPDATA, ...rest } = process.env, wait = new Map(), stray = [];
  for (const k of Object.keys(rest)) if (/^MODEL/.test(k)) delete rest[k];
  const p = spawn(process.execPath, [path.join(HERE, "cli.mjs"), "mcp", ...args], { cwd, env: { ...rest, CHROME: findChrome(), HOME: path.join(dir, home), USERPROFILE: path.join(dir, home), TMPDIR: path.join(dir, home), ...env } });
  started.push(p);
  let buffer = "", errors = "", n = 0;
  p.stderr.on("data", (d) => { errors += d; });
  p.stdout.setEncoding("utf8").on("data", (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) {
      let m; try { m = JSON.parse(buffer.slice(0, i)); } catch { stray.push(buffer.slice(0, i)); continue; }
      if (m.jsonrpc === "2.0" && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } else stray.push(m);
    }
  });
  const gone = new Promise((r) => p.once("exit", r)), raw = (text) => p.stdin.write(text + "\n");
  const ask = (method, params, id = ++n) => new Promise((ok, no) => { wait.set(id, ok); gone.then(() => no(new Error("ended: " + errors))); raw(JSON.stringify({ jsonrpc: "2.0", id, method, params })); });
  const call = async (name, given = {}) => {
    const { result, error } = await ask("tools/call", { name, arguments: given });
    assert.equal(error, undefined);
    return { text: result.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), images: result.content.filter((c) => c.type === "image"), isError: Boolean(result.isError) };
  };
  if (hello) await ask("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "tester", version: "1" } });
  return { p, raw, ask, call, stray, gone, errors: () => errors, end: () => { p.stdin.end(); return gone; } };
}
const put = async (rel, body) => { const f = path.join(dir, rel); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, body); return f; };
const modern = (version = "2026-07-28") => ({ _meta: { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "newer", version: "1" } } });

test("both generations of the protocol are answered", async () => {
  const c = await client("a", ["--demo"], { hello: false });
  for (const [asked, given] of [["2025-06-18", "2025-06-18"], ["2024-11-05", "2024-11-05"], ["1999-01-01", "2025-11-25"]]) assert.equal((await c.ask("initialize", { protocolVersion: asked, capabilities: {}, clientInfo: { name: "x", version: "1" } })).result.protocolVersion, given);
  c.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}'); // never answered
  assert.deepEqual((await c.ask("ping")).result, {});
  assert.deepEqual((await c.ask("tools/list")).result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  const found = (await c.ask("server/discover", modern())).result, list = (await c.ask("tools/list", modern())).result;
  assert.ok(found.supportedVersions.includes("2026-07-28") && found.instructions === INSTRUCTIONS && found.capabilities.tools);
  for (const r of [found, list]) assert.ok(r.resultType === "complete" && r.ttlMs > 0 && r.cacheScope && r._meta["io.modelcontextprotocol/serverInfo"].name === "models-viewer");
  assert.equal((await c.ask("tools/call", { ...modern(), name: "list_tasks" })).result.resultType, "complete");
  const wrong = (await c.ask("tools/list", modern("2099-01-01"))).error;
  assert.deepEqual([wrong.code, wrong.data.requested, wrong.data.supported.includes("2026-07-28")], [-32022, "2099-01-01", true]);
  assert.equal((await c.ask("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } })).error.code, -32602);
  assert.equal((await c.ask("resources/list")).error.code, -32601);
  assert.equal((await c.ask("tools/call", { name: "nothing" })).error.code, -32602);
  assert.deepEqual(c.stray, []);
  c.raw("{broken");
  await c.ask("ping");
  assert.deepEqual(c.stray.map((m) => m.error?.code), [-32700]);
  assert.equal(await c.end(), 0);
});
test("the tools explain themselves within what clients show", () => {
  assert.ok(INSTRUCTIONS.length < 4096 && !CHINESE.test(JSON.stringify(TOOLS) + INSTRUCTIONS));
  assert.match(INSTRUCTIONS.slice(0, 512), /list_tasks[^]*read_task[^]*look_at_model[^]*mm/);
  for (const t of TOOLS) {
    assert.ok(t.description.length < 2000, t.name);
    assert.equal(t.annotations.readOnlyHint, !/^(add|update)_/.test(t.name), t.name);
  }
});
test("the marked task of the example, from reading it to review", { skip: noChrome }, async () => {
  const c = await client("b", ["--demo"]), models = await c.call("list_models"), url = models.text.match(/http:\S+/)[0];
  assert.match(models.text, /- back \(Back\) \| project Phone stand \| 74 x 128 x 24 mm \| changed .*Cable slot width 7 mm.*open tasks #1 .*#[0-9a-f]{16}/);
  assert.match(models.text, /asm-phone-stand.*assembly of base, back/);
  const task = await c.call("read_task", { task: 1 }), next = JSON.parse(task.text.match(/look_at_model (\{.*\})/)[1]);
  assert.match(task.text, /too narrow for my plug[^]*X -11\.93 to 11\.22/);
  assert.deepEqual(task.images.map((i) => i.mimeType), ["image/jpeg"]);
  const [spot, sheet, cut] = await Promise.all([next, { model: "back", compare: true }, { model: "Back", cuts: [{ axis: "z", at: 12 }], views: ["top"] }].map((o) => c.call("look_at_model", o)));
  for (const r of [spot, sheet, cut]) {
    assert.ok(!r.isError && r.images.length === 1 && r.images[0].data.length < 1.4e6, r.text);
    assert.match(r.text, /Size 74 x 128 x 24 mm[^]*Volume 52\.08 cm3\nClosed/);
  }
  assert.match(sheet.text, /Volume 51\.17 → 52\.08/);
  assert.match(cut.text, /section z=12, seen from top/);
  assert.match((await c.call("update_task", { task: 1, status: "review", type: "change", text: "Slot is 12 mm", next: "Try your plug." })).text, /#1 \[review\]/);
  assert.match((await c.call("list_tasks")).text, /#1 \[review\].*last change by tester.*Try your plug/);
  const [kept] = await (await fetch(url + "/api/tasks")).json(); // the page shows it
  assert.deepEqual([kept.status, kept.log.at(-1).by, kept.next], ["review", "tester", "Try your plug."]);
  for (const r of [models, task, spot, sheet, cut]) assert.ok(!CHINESE.test(r.text), r.text);
  assert.deepEqual(c.stray, []);
  await c.end();
});
test("mistakes are answered so that the agent can put them right", async () => {
  await put("m/part.stl", box(10, 10, 10));
  const c = await client("c", ["m"]), says = async (name, given, words) => { const r = await c.call(name, given); assert.ok(r.isError, r.text); assert.match(r.text, words); };
  await says("look_at_model", {}, /model is missing/);
  await says("look_at_model", { model: "prat" }, /Similar: part/);
  await says("look_at_model", { model: "part", at: [1, 2] }, /at needs 3 values/);
  await says("look_at_model", { model: "part", view: "top" }, /no "view"; use: model, views/);
  await says("look_at_model", { model: "part", views: ["top", "front", "iso"], cuts: [{ axis: "x", at: 1 }, { axis: "x", at: 2 }, { axis: "x", at: 3 }] }, /9 pictures/);
  await says("read_task", { task: 7 }, /no task 7/);
  await says("update_task", { task: 7, text: "x" }, /^There is no task 7\. See list_tasks\.$/);
  await says("update_task", { task: 7, text: " " }, /text is empty/);
  await says("add_task", { title: "x", models: ["none"] }, /no model "none"/);
  await says("add_task", { title: "x", by: "主人" }, /your own name/);
  assert.match((await c.call("list_tasks", { status: "all" })).text, /No tasks/);
  await c.end();
});
test("an exported file is seen at once, and the model files are never touched", async () => {
  const file = await put("n/one/part.stl", box(10, 10, 10)), c = await client("d", ["n"]), listing = async () => (await readdir(path.join(dir, "n"), { recursive: true })).sort();
  for (const h of [11, 12, 13]) {
    await writeFile(file, box(10, 10, h));
    assert.match((await c.call("list_models")).text, new RegExp(`10 x 10 x ${h} mm`));
  }
  const { mtimeMs } = await stat(file);
  assert.match((await c.call("add_task", { title: "Rounder", text: "2 mm", models: ["part"], by: "Codex" })).text, /#1 \[todo\] Rounder - one: part/);
  assert.equal((await stat(file)).mtimeMs, mtimeMs);
  assert.deepEqual(await listing(), ["one", path.join("one", "part.stl")]);
  await c.end();
});
test("a model that the person deleted is left alone, and is there again when it is put back", async () => {
  const file = await put("t/one/part.stl", box(10, 10, 10)), c = await client("t", ["t"]);
  await put("t/one/other.stl", box(5, 5, 5));
  await c.call("add_task", { title: "Rounder", models: ["part"], by: "Codex" });
  const url = (await c.call("list_models")).text.match(/http:\/\/[\d.:]+/)[0], { models } = await (await fetch(url + "/api/models?now")).json(), { id } = models.find((m) => m.stem === "part");
  const change = (deleted) => fetch(url + "/api/deleted", { method: "POST", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ id, deleted }) });
  assert.equal((await change(true)).status, 200);
  const r = await c.call("look_at_model", { model: "part" });
  assert.ok(r.isError);
  assert.match(r.text, /"part" is in the recycle bin/);
  assert.doesNotMatch((await c.call("list_models")).text, /part/);
  assert.match((await c.call("list_tasks")).text, /Rounder.*its model is in the recycle bin/);
  assert.match((await c.call("read_task", { task: 1 })).text, /Note: its model is in the recycle bin/);
  assert.equal((await change(false)).status, 200);
  assert.match((await c.call("list_models")).text, /part/);
  assert.doesNotMatch((await c.call("list_tasks")).text, /recycle bin/);
  assert.equal(await readFile(file, "utf8"), box(10, 10, 10));
  await c.end();
});
test("an empty folder waits for the first model; a missing one is said", async () => {
  await mkdir(path.join(dir, "empty"));
  const [c, none] = await Promise.all([client("e", ["empty"]), client("f", ["nowhere"])]);
  assert.match((await c.call("list_models")).text, /no models yet/);
  await put("empty/first.stl", box(1, 2, 3));
  assert.match((await c.call("list_models")).text, /1 x 2 x 3 mm/);
  const r = await none.call("list_models");
  assert.ok(r.isError);
  assert.match(r.text, /^There is no folder .*nowhere$/);
  assert.doesNotMatch(none.errors(), /^ +at /m);
  await Promise.all([c.end(), none.end()]);
});
test("started in the home folder, it asks for a folder, also when the home folder is a link", { skip: process.platform === "win32" }, async () => {
  await mkdir(path.join(dir, "home"));
  await symlink(path.join(dir, "home"), path.join(dir, "home link"));
  const c = await client("home", [], { cwd: path.join(dir, "home"), env: { HOME: path.join(dir, "home link") } });
  assert.match((await c.call("list_models")).text, /^Which folder has the models/);
  await c.end();
});
test("several agents share one page, and go on when the first one ends", async () => {
  await put("s/part.stl", box(10, 10, 10));
  const all = await Promise.all([1, 2, 3].map(() => client("g", ["s"]))), page = async (c) => (await c.call("list_models")).text.match(/http:\/\/[\d.:]+/)[0];
  const urls = await Promise.all(all.map(page));
  assert.equal(new Set(urls).size, 1);
  await Promise.all(all.map((c, i) => c.call("add_task", { title: `t${i}`, by: `A${i}` })));
  const owner = Number(execFileSync("lsof", ["-ti", `tcp:${new URL(urls[0]).port}`, "-sTCP:LISTEN"], { encoding: "utf8" })), first = all.find((c) => c.p.pid === owner), rest = all.filter((c) => c !== first);
  first.p.kill("SIGKILL"); // it can't tidy up
  await first.gone;
  const again = await Promise.all(rest.map(page));
  assert.deepEqual(new Set(again), new Set(urls)); // the link in the chat still works
  assert.match((await rest[0].call("list_tasks")).text, /#3[^]*#2[^]*#1/);
  await Promise.all(rest.map((c) => c.end()));
});
test("without Chrome everything but the pictures works", async () => {
  await put("w/part.stl", box(10, 10, 10));
  const c = await client("h", ["w"], { env: { CHROME: path.join(dir, "no chrome") } }), r = await c.call("look_at_model", { model: "part" });
  assert.ok(r.isError);
  assert.match(r.text, /Chrome is missing.*Install it/);
  assert.match((await c.call("list_models")).text, /10 x 10 x 10 mm/);
  await c.end();
});
test("a cancelled picture is not answered, and nothing stays behind", { skip: noChrome }, async () => {
  const c = await client("i", ["--demo"]);
  await c.call("list_models");
  c.raw(JSON.stringify({ jsonrpc: "2.0", id: "slow", method: "tools/call", params: { name: "look_at_model", arguments: { model: "back" } } }));
  await new Promise((r) => setTimeout(r, 400));
  c.raw(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: "slow" } }));
  assert.ok(!(await c.call("look_at_model", { model: "base" })).isError); // the next one works
  c.raw(JSON.stringify({ jsonrpc: "2.0", id: "late", method: "tools/call", params: { name: "look_at_model", arguments: { model: "back" } } }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await c.end(), 0); // while a browser is open
  assert.deepEqual(c.stray, []);
  assert.deepEqual((await readdir(path.join(dir, "i"))).filter((f) => /^model/.test(f)), []);
});
test("nothing stays behind when it ends while Chrome is still starting", { skip: process.platform === "win32" }, async () => {
  const slow = await put("chrome that never answers", "#!/bin/sh\nwhile :; do sleep 1; done\n");
  await chmod(slow, 0o755);
  const c = await client("j", ["--demo"], { env: { CHROME: slow } }), home = path.join(dir, "j");
  const running = () => execFileSync("ps", ["-axo", "command"], { encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter((l) => l.includes(slow) && l.includes(home));
  c.raw(JSON.stringify({ jsonrpc: "2.0", id: "never", method: "tools/call", params: { name: "look_at_model", arguments: { model: "back" } } }));
  while (!running().length) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await c.end(), 0);
  assert.deepEqual(running(), []);
  assert.deepEqual((await readdir(home)).filter((f) => /^model/.test(f)), []);
});
