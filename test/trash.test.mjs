// Deleting a model, putting it back, and the real end of its files. Only ever with files made here, in a temporary folder.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { contentsOf, daysOf, describe, dueAt, erase, Finder, gitOf, inspect, readBin, seal, Stay } from "../trash.mjs";
import { serve } from "../serve.mjs";
import { LIMIT } from "./browser.mjs";
import { box, sliced } from "./site.mjs";

const TEMP = realpathSync(tmpdir()), started = [], made = [];
let dir, far, s; // far: a folder that has nothing to do with the page
const safe = (p) => { assert.ok(path.resolve(p).startsWith(path.join(TEMP, "models-viewer-trash-")), `not a temporary folder: ${p}`); return p; };
const at = (rel) => safe(path.join(dir, rel)), has = (rel) => existsSync(at(rel)), read = (rel) => readFileSync(at(rel));
const out = (rel) => safe(path.join(far, rel));
function put(rel, body, age = 60) { const f = path.isAbsolute(rel) ? safe(rel) : at(rel), t = Date.now() / 1000 - age; mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, body); utimesSync(f, t, t); return f; }
const settings = (more = {}) => put("config.json", JSON.stringify({ roots: [{ dir: at("projects"), depth: 1 }, { dir: at("worktrees"), depth: 2 }], hosts: [], openscad: null, ...more }));
async function open(more) { if (more) settings(more); s = await serve(dir, { MODELS_QUICK: "1" }); started.push(s); return s; }
const again = async (more) => { await s.stop(); return open(more); };
const post = (url, body, headers = {}) => fetch(s.url + url, { method: "POST", headers: { "content-type": "application/json", origin: s.url, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const page = async () => (await fetch(s.url + "/api/models?now")).json();
const model = async (file) => (await page()).models.find((m) => m.file === file || m.label === file);
const planOf = async (m) => (await fetch(`${s.url}/api/deleted/plan?id=${m.id}`)).json();
async function remove(m) { const plan = await planOf(m), r = await post("/api/deleted", { id: m.id, deleted: true, code: plan.code }); assert.equal(r.status, 200, await r.text()); return plan; }
const back = (id) => post("/api/deleted", { id, deleted: false });
const bin = () => JSON.parse(read("deleted.json"));
// The server says when it has looked at every model whose time is over. Only then is it known what it did, and also what it did not do.
let limit = LIMIT; // after one wait that took all of it something is broken, and the next ones are short
async function looked(due) {
  const began = Date.now(), end = /recycle bin: (?:first look finished, (\d+) due|files are never deleted)/;
  while (!end.test(s.log())) {
    if (Date.now() - began > limit) { const waited = limit; limit = 8000; assert.fail(`waited ${waited / 1000} s for the server to say that its first look at the recycle bin is finished (${due} due). It said:\n${s.log()}`); }
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(Number(s.log().match(end)[1] ?? 0), due, "how many models the server found due");
}
// As if the days had passed: the entry says that it was deleted earlier. The server looks at the start.
async function later(days = 3.01) {
  await s.stop();
  const all = bin(), { trashDays } = JSON.parse(read("config.json"));
  for (const e of Object.values(all.entries)) e.at -= days * 86400000;
  writeFileSync(at("deleted.json"), JSON.stringify(all));
  const due = Object.values(all.entries).filter((e) => { const t = dueAt(e, trashDays); return t !== null && t <= Date.now(); }).length;
  await open();
  await looked(due);
  return page();
}
beforeEach(async () => {
  await Promise.all(started.splice(0).map((x) => x.stop()));
  dir = mkdtempSync(path.join(TEMP, "models-viewer-trash-")); far = mkdtempSync(path.join(TEMP, "models-viewer-trash-far-")); made.push(dir, far);
  mkdirSync(at("projects")); mkdirSync(at("worktrees")); mkdirSync(at("layouts"));
  put("layouts/layouts.json", "[]"); put("tune.json", "[]"); put("names.json", "[]");
  process.env.MODELS_NAMES = at("names.json");
  settings();
});
before(() => assert.notEqual(TEMP, "/"));
after(async () => { await Promise.all(started.map((x) => x.stop())); delete process.env.MODELS_NAMES; for (const d of made) { assert.ok(d.startsWith(path.join(TEMP, "models-viewer-trash-"))); rmSync(d, { recursive: true, force: true, maxRetries: 5 }); } });

test("a deleted model is off the page, comes back whole, and its file is never touched", async () => {
  const body = box(10, 10, 10), file = put("projects/a/part.stl", body), { mtimeMs } = (await import("node:fs")).statSync(file);
  put("projects/b/part.stl", box(20, 10, 10));
  await open();
  const m = await model("part.stl").then(async () => (await page()).models.find((x) => x.title === "a"));
  assert.equal((await post("/api/prints/" + m.id, { result: "good", text: "fits" })).status, 200);
  assert.equal((await post("/api/tasks", { title: "thicker", project: "a", model: "part" })).status, 200);
  assert.deepEqual(await planOf(m), {}); // without the setting there is no list: nothing will be deleted
  await remove(m);
  const gone = async () => { const p = await page(); assert.deepEqual(p.models.map((x) => x.title), ["b"]); assert.deepEqual(p.deleted.map((x) => [x.id, x.title, x.stem, x.until]), [[m.id, "a", "part", undefined]]); assert.equal(p.trashDays, undefined); };
  await gone();
  for (const url of [`/api/model/${m.id}`, `/api/tune/${m.id}.stl`]) assert.equal((await fetch(s.url + url)).status, 404, url);
  assert.equal((await post("/api/prints/" + m.id, { result: "good" })).status, 404);
  await again();
  await gone();
  put("projects/a/part.stl", box(10, 10, 12), 30); // built again
  put("worktrees/a/fix/part.stl", box(10, 10, 13), 20); // and in a worktree
  await gone();
  put("projects/a/part.stl", body); utimesSync(file, mtimeMs / 1000, mtimeMs / 1000); rmSync(at("worktrees/a"), { recursive: true });
  await later(1000); // without the setting, never
  await gone();
  assert.equal((await back(m.id)).status, 200);
  const now = (await page()).models.find((x) => x.title === "a");
  assert.deepEqual([now.id, now.v, now.log.map((e) => e.text)], [m.id, m.v, ["fits"]]);
  assert.equal(read("projects/a/part.stl").toString(), body);
  assert.equal((await (await fetch(s.url + "/api/tasks")).json()).length, 1);
  assert.deepEqual((await page()).deleted, []);
});
test("an old copy is deleted alone; the model takes its copies with it", async () => {
  put("projects/a/part.stl", box(10, 10, 10), 60); put("worktrees/a/one/part.stl", box(10, 10, 9), 90); put("worktrees/a/two/part.stl", box(10, 10, 8), 120);
  await open();
  const of = async () => (await page()).models.map((m) => [m.kind, m.source, m.copies]).sort();
  assert.deepEqual(await of(), [["main", "專案", 2], ["old", "Orca：one", undefined], ["old", "Orca：two", undefined]]);
  const one = (await page()).models.find((m) => m.source === "Orca：one");
  await remove(one);
  assert.deepEqual(await of(), [["main", "專案", 1], ["old", "Orca：two", undefined]]);
  const main = await page().then((p) => p.models.find((m) => m.kind === "main"));
  await remove(main);
  assert.deepEqual(await of(), []);
  await back(main.id);
  assert.deepEqual(await of(), [["main", "專案", 1], ["old", "Orca：two", undefined]]); // the one deleted by itself stays deleted
});
test("prints, figures and assemblies can be deleted and put back, and an assembly says which part is gone", async () => {
  for (const [c, label, more] of [["a", "whole", { figure: true, series: "Dino", title: "手辦" }], ["b", "other", {}]]) for (const [end, body] of [[".3mf", "x" + c], [".png", "x"], [".json", JSON.stringify({ name: `${label}.3mf`, at: 1, label, colors: [], ...more })]]) put(`versions/prints/${c.repeat(64)}${end}`, body);
  put("projects/demo/base.stl", box(5, 5, 5)); put("projects/demo/lid.stl", box(5, 5, 6));
  put("layouts/layouts.json", JSON.stringify([{ id: "asm-demo", title: "demo", scad: "x.scad", source: "demo", parts: { base: "", lid: "" } }]));
  const place = [{ at: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], apart: [0, 0, 0] }];
  put("versions/layouts.json", JSON.stringify({ "asm-demo": { id: "asm-demo", title: "demo", parts: { base: place, lid: place } } }));
  await open();
  const whole = await model("whole"), lid = await model("lid.stl");
  await remove(whole);
  assert.equal(await model("whole"), undefined);
  assert.ok(await model("other"));
  put(`versions/prints/${"c".repeat(64)}.json`, JSON.stringify({ name: "whole.3mf", at: 2, label: "whole", colors: [], figure: true, series: "Dino", title: "手辦" })); // the figure made again
  assert.equal(await model("whole"), undefined);
  await remove(lid);
  const [a] = (await page()).layouts;
  assert.deepEqual([Object.keys(a.parts), a.deleted], [["base"], ["lid"]]);
  assert.equal((await post("/api/deleted", { id: "asm-demo", deleted: true })).status, 200);
  assert.deepEqual((await page()).layouts, []);
  assert.ok(await model("base.stl"));
  for (const id of [whole.id, lid.id, "asm-demo"]) assert.equal((await back(id)).status, 200);
  const p = await page();
  assert.deepEqual([p.layouts.length, p.layouts[0].deleted, p.models.filter((m) => m.label === "whole").length], [1, undefined, 2]);
});
test("bad requests are refused, and two at once do no harm", async () => {
  for (const n of ["p", "q", "r"]) put(`projects/a/${n}.stl`, box(5, 5, n.charCodeAt(0)));
  await open();
  const m = await model("p.stl"), ok = { id: m.id, deleted: true };
  assert.equal((await post("/api/deleted", ok, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/deleted", ok, { "content-type": "text/plain" })).status, 403);
  for (const bad of ["{", "null", "[]", "{}", { id: m.id }, { id: 5, deleted: true }, { id: m.id, deleted: "yes" }, { id: "", deleted: true }, { id: "x".repeat(300), deleted: true }]) assert.equal((await post("/api/deleted", bad)).status, 400, JSON.stringify(bad).slice(0, 50));
  for (const id of ["0".repeat(16), "__proto__", "constructor", "../x"]) for (const deleted of [true, false]) assert.equal((await post("/api/deleted", { id, deleted })).status, 404, id);
  for (const method of ["DELETE", "PUT", "PATCH"]) assert.equal((await fetch(s.url + "/api/deleted", { method })).status, 405);
  assert.equal((await fetch(s.url + "/api/deleted/plan?id=nothing")).status, 404);
  assert.equal(has("deleted.json"), false); // nothing refused is kept
  const all = (await page()).models;
  const r = await Promise.all([...all, ...all].map((x) => post("/api/deleted", { id: x.id, deleted: true })));
  assert.deepEqual([...new Set(r.map((x) => x.status))], [200]);
  assert.deepEqual([(await page()).models.length, (await page()).deleted.length], [0, 3]);
  const twice = await Promise.all([back(m.id), back(m.id)]);
  assert.deepEqual(twice.map((x) => x.status).sort(), [200, 404]);
});
test("only a number above 0 turns deleting on", () => {
  for (const x of [undefined, null, 0, -1, "3", NaN, Infinity, true, [3], {}]) assert.equal(daysOf(x), null, String(x));
  assert.equal(daysOf(3), 3);
});

// ---- after the days are over ----
const SHARED = 'part = "a";\nif (part == "one") cube(1); else if (part == "two") cube(2);';
function project() {
  put("projects/p/one.stl", box(5, 5, 5)); put("projects/p/two.stl", box(6, 6, 6));
  put("projects/p/one.step", "step"); put("projects/p/one.png", "png"); put("projects/p/one_PLA.gcode.3mf", sliced());
  put("projects/p/shared.scad", SHARED); put("projects/p/helper.scad", "module h() {}");
  put("projects/p/parts/one.scad", 'include <../shared.scad>\nuse <../helper.scad>\npart = "one";'); put("projects/p/parts/two.scad", 'include <../shared.scad>\npart = "two";');
  put("projects/p/only/export_one.py", 'write("one.stl")  # not two\n'); put("projects/p/README.md", "one and two");
  put("projects/p/archive/one.stl", box(5, 5, 4)); put("projects/p/archive/ab12/one.step", "old"); put("projects/p/archive/cd34/one.stl", box(5, 5, 2)); put("projects/p/archive/ab12/else/one.stl", box(5, 5, 3)); put("projects/other/one.stl", box(9, 9, 9));
}
test("after 3 days exactly the list is deleted, and what another model uses goes with the last one", async () => {
  project();
  await open({ trashDays: 3 });
  const one = (await page()).models.find((m) => m.title === "p" && m.stem === "one"), plan = await planOf(one), going = plan.going.filter((x) => !x.version).map((x) => x.name).sort();
  assert.equal(plan.days, 3);
  assert.deepEqual(going, ["p/one.png", "p/one.step", "p/one.stl", "p/one_PLA.gcode.3mf", "p/parts/one.scad", "p/helper.scad", "p/archive/one.stl", "p/archive/ab12/one.step", "p/archive/cd34/one.stl"].sort());
  assert.deepEqual(plan.shared.map((x) => [x.name, x.by]).sort(), [["p/only/export_one.py", ["two"]], ["p/shared.scad", ["two"]]]); // a word in a comment is enough to keep something
  assert.deepEqual(plan.loose.map((x) => x.name).sort(), ["p/README.md", "p/archive/ab12/else/one.stl"]);
  await remove(one);
  const [entry] = (await page()).deleted;
  assert.equal(entry.until, entry.at + 3 * 86400000);
  await later(2.9);
  for (const f of going) assert.ok(has("projects/" + f), f);
  assert.equal((await page()).deleted.length, 1);
  await remove((await page()).models.find((m) => m.stem === "two"));
  assert.deepEqual((await page()).deleted.length, 2);
  const p = await later(0.2); // the first is over, the second is not
  for (const f of going) assert.ok(!has("projects/" + f), f);
  assert.deepEqual([p.deleted.map((x) => x.stem), p.gone.map((x) => x.stem)], [["two"], ["one"]]);
  for (const f of ["shared.scad", "only/export_one.py", "two.stl", "parts/two.scad", "README.md", "archive/ab12/else/one.stl"]) assert.ok(has("projects/p/" + f), f);
  assert.ok(!has("projects/p/archive/cd34")); // nothing was left in it
  const lines = s.log().split("\n").filter((l) => l.includes("deleted for good: "));
  for (const f of going) assert.equal(lines.filter((l) => l.endsWith(at("projects/" + f))).length, 1, f);
  await later(3);
  for (const f of ["shared.scad", "two.stl", "parts"]) assert.ok(!has("projects/p/" + f), f);
  assert.ok(has("projects/p/README.md") && has("projects/p/archive/ab12/else/one.stl") && has("projects/other/one.stl") && has("projects"));
  assert.deepEqual((await page()).models.map((m) => m.title), ["other"]);
});
test("a model that nothing is known about keeps every design in its project", async () => {
  put("projects/p/one.stl", box(5, 5, 5)); put("projects/p/odd.stl", box(6, 6, 6)); put("projects/p/main.scad", 'part = "one";');
  await open({ trashDays: 3 });
  const plan = await planOf(await model("one.stl"));
  assert.deepEqual(plan.shared.map((x) => [x.name, x.by]), [["p/main.scad", ["odd？"]]]);
});
test("a file that was built again, a new one, or a folder that changed is not deleted, and the bin says so", async () => {
  project(); put("projects/p2/solo.stl", box(3, 3, 3)); put(out("sources/solo/a.py"), "a"); put(out("sources/solo/deep/b.txt"), "b"); put("projects/p3/q.stl", box(4, 4, 4));
  await open({ trashDays: 3, trashSources: { "p2/solo.stl": out("sources/solo") }, trashFolders: [out("sources")] });
  for (const f of ["one.stl", "solo.stl", "q.stl"]) { const m = (await page()).models.find((x) => x.file === f && x.title !== "other"), plan = await remove(m); if (f === "solo.stl") assert.deepEqual(plan.going.filter((x) => x.folder).map((x) => [x.files, x.bytes, x.git]), [[2, 2, ""]]); }
  put("projects/p/one.stl", box(5, 5, 5.5), 30); put(out("sources/solo/deep/new.txt"), "new"); put("worktrees/p3/w/q.stl", box(4, 4, 3), 30);
  const p = await later(), why = Object.fromEntries(p.deleted.map((x) => [x.stem, x.note]));
  assert.match(why.one, /改過.*one\.stl/); assert.match(why.solo, /改過.*solo/); assert.match(why.q, /新的檔案.*q\.stl/);
  for (const f of ["projects/p/one.stl", "projects/p/one.step", "projects/p/parts/one.scad", "projects/p2/solo.stl", "projects/p3/q.stl", "worktrees/p3/w/q.stl"]) assert.ok(has(f), f);
  assert.ok(existsSync(out("sources/solo/a.py")) && existsSync(out("sources/solo/deep/new.txt")));
  rmSync(out("sources/solo/deep/new.txt")); // as it was: then it goes, the folder too
  assert.deepEqual((await later(0)).deleted.map((x) => x.stem).sort(), ["one", "q"]);
  assert.equal(existsSync(out("sources/solo")), false);
});
test("a declared folder goes as a whole when it is unchanged", async () => {
  put("projects/p2/solo.stl", box(3, 3, 3)); put(out("sources/solo/a.py"), "a"); put(out("sources/solo/deep/b.txt"), "b"); put(out("outside/precious.txt"), "keep"); symlinkSync(out("outside"), out("sources/solo/link"));
  await open({ trashDays: 3, trashSources: { "p2/solo.stl": [out("sources/solo")] }, trashFolders: [out("sources")] });
  const plan = await remove(await model("solo.stl"));
  assert.deepEqual(plan.empty, ["p2"]);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual([existsSync(out("sources/solo")), existsSync(out("sources")), has("projects/p2"), has("projects"), existsSync(out("outside/precious.txt"))], [false, true, false, true, true]); // a link is removed, never followed
});
test("folders and files that may never be deleted", async () => {
  put("projects/p/one.stl", box(5, 5, 5)); put(out("outside/x.txt"), "x"); put("projects/q/two.stl", box(6, 6, 6));
  symlinkSync(out("outside"), at("projects/p/away")); symlinkSync(out("outside/x.txt"), at("projects/p/one.txt"));
  await open();
  for (const [declared, more] of [[at("projects")], [dir], [path.dirname(dir)], ["/"], [process.env.HOME], [out("outside")], [out("outside/x.txt")], [at("projects/p/away")], [at("projects/p/away/x.txt")], [at("versions")], [path.join(import.meta.dirname, "..")], [at("projects/p/../../outside")], [dir, { trashFolders: [dir] }], [at("projects"), { trashFolders: [at("projects")] }]]) {
    await again({ trashDays: 3, trashSources: { "p/one.stl": declared }, ...more });
    const plan = await planOf(await model("one.stl"));
    assert.deepEqual(plan.going.filter((x) => !x.version).map((x) => x.name), ["p/one.stl"], String(declared));
    assert.ok(plan.loose.length || plan.shared.length, String(declared));
  }
  const look = new Finder({ roots: [at("projects")], stores: [], folders: [], never: [dir], skip: new Set(["venv"]), scads: [], home: "/nowhere" });
  assert.ok(look.forbidden(at("projects/p/one.txt")) && look.forbidden(at("projects/p/away/x.txt")) && look.forbidden(out("outside/x.txt")) && look.forbidden(at("projects"), { folder: true }));
  assert.equal(look.forbidden(at("projects/p/one.stl")), null);
});
test("a declared folder with another model in it stays until that one is gone", async () => {
  put("projects/p/a/one.stl", box(5, 5, 5)); put("projects/p/b/two.stl", box(6, 6, 6));
  await open({ trashDays: 3, trashSources: { "p/a/one.stl": "p" } });
  const plan = await remove(await model("a/one.stl"));
  assert.deepEqual(plan.shared.map((x) => [x.name, x.folder, x.by]), [["p", true, ["two"]]]);
  await later();
  assert.deepEqual([has("projects/p/a"), has("projects/p/b/two.stl")], [false, true]);
});
// A design without a model on the page, in another project, that is made from a file of project a.
const borrowed = () => { put("projects/a/one.stl", box(5, 5, 5)); put("projects/a/one.scad", "include <lib.scad>\none();"); put("projects/a/lib.scad", "module one() { cube(5); }"); };
test("a file that was shown as used by a design in another project is still there when the time is over", async () => {
  borrowed(); put("projects/b/draft.scad", "include <../a/lib.scad>");
  await open({ trashDays: 3 });
  const plan = await remove(await model("one.stl"));
  assert.deepEqual(plan.shared.map((x) => [x.name, x.by]), [["a/lib.scad", ["draft.scad"]]]);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(["one.stl", "one.scad", "lib.scad"].map((f) => has("projects/a/" + f)), [false, false, true]);
});
test("a design that uses one design by way of another keeps them both", async () => {
  borrowed(); put("projects/a/deep.scad", "module deep() {}"); put("projects/a/one.scad", "include <lib.scad>\nuse <deep.scad>\none();");
  put("projects/b/draft.scad", "include <../a/lib.scad>"); put("projects/c/middle.scad", "use <../a/one.scad>"); // by way of one.scad, c also needs deep.scad
  await open({ trashDays: 3 });
  const plan = await remove(await model("one.stl"));
  assert.deepEqual(plan.going.filter((x) => !x.version).map((x) => x.name), ["a/one.stl"]);
  assert.deepEqual(plan.shared.map((x) => [x.name, x.by.sort()]).sort(), [["a/deep.scad", ["middle.scad"]], ["a/lib.scad", ["draft.scad", "middle.scad"]], ["a/one.scad", ["middle.scad"]]]);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(["one.stl", "one.scad", "lib.scad", "deep.scad"].map((f) => has("projects/a/" + f)), [false, true, true, true]);
});
test("a design that starts using a file during the days keeps it, and keeps everything when it uses the model itself", async () => {
  borrowed(); put("projects/d/solo.stl", box(4, 4, 4)); put("projects/d/solo.step", "s");
  await open({ trashDays: 3 });
  const plan = await remove(await model("one.stl"));
  await remove(await model("solo.stl"));
  assert.ok(plan.going.some((x) => x.name === "a/lib.scad"));
  put("projects/b/draft.scad", "include <../a/lib.scad>"); put("projects/b/uses.scad", 'import("../d/solo.stl");');
  const p = await later();
  assert.deepEqual([has("projects/a/one.stl"), has("projects/a/one.scad"), has("projects/a/lib.scad")], [false, false, true]);
  assert.deepEqual(p.deleted.map((x) => x.stem), ["solo"]);
  assert.match(p.deleted[0].note, /在用它的檔案：uses\.scad/);
  assert.ok(has("projects/d/solo.stl") && has("projects/d/solo.step"));
  rmSync(at("projects/b/uses.scad"));
  assert.deepEqual((await later(0)).deleted, []);
  assert.equal(has("projects/d"), false);
});
// The same, with a draft and a script in project a that belong to no model.
const leftovers = () => { borrowed(); put("projects/a/one.png", "picture"); put("projects/a/draft.scad", "use <lib.scad>"); put("projects/a/pack.py", 'copy("one.png")'); };
const second = () => { put("projects/a/two.stl", box(6, 6, 6)); put("projects/a/two.scad", "cube(6);"); };
const kept = () => ["one.stl", "one.scad", "one.png", "lib.scad", "draft.scad", "pack.py"].filter((f) => has("projects/a/" + f));
test("what is left over in a project keeps the files it uses while the project has another model", async () => {
  leftovers(); second();
  await open({ trashDays: 3 });
  await remove(await model("two.stl")); // one in the bin counts as well
  const plan = await remove(await model("one.stl"));
  assert.deepEqual(plan.going.filter((x) => !x.version).map((x) => x.name).sort(), ["a/one.scad", "a/one.stl"]);
  assert.deepEqual(plan.shared.map((x) => [x.name, x.by]).sort(), [["a/lib.scad", ["draft.scad"]], ["a/one.png", ["pack.py"]]]);
  await back((await page()).deleted.find((x) => x.stem === "two").id);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(kept(), ["one.png", "lib.scad", "draft.scad", "pack.py"]);
});
test("with the last model of a project its files go, and the list says what is left without them", async () => {
  leftovers();
  await open({ trashDays: 3 });
  const plan = await remove(await model("one.stl")), loose = Object.fromEntries(plan.loose.map((x) => [x.name, x.why]));
  assert.deepEqual(plan.going.filter((x) => !x.version).map((x) => x.name).sort(), ["a/lib.scad", "a/one.png", "a/one.scad", "a/one.stl"]);
  assert.deepEqual(plan.shared, []);
  assert.deepEqual([loose["a/draft.scad"], loose["a/pack.py"]], ["用到會刪除的檔案：lib.scad", "用到會刪除的檔案：one.png"]);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(kept(), ["draft.scad", "pack.py"]);
});
test("a model that becomes the last one during the days takes what was listed as shared, and nothing that was not listed", async () => {
  leftovers(); second();
  await open({ trashDays: 3 });
  const plan = await remove(await model("one.stl"));
  assert.deepEqual(plan.shared.map((x) => x.name).sort(), ["a/lib.scad", "a/one.png"]);
  rmSync(at("projects/a/two.stl")); put("projects/a/one.3mf", "new"); put("projects/a/new.scad", 'part = "one";');
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(kept(), ["draft.scad", "pack.py"]);
  for (const f of ["one.3mf", "new.scad", "two.scad"]) assert.ok(has("projects/a/" + f), f); // they would belong to it, or are left, but were never on the list
});
test("a model that is no longer the last one leaves what the rest of the project uses", async () => {
  leftovers();
  await open({ trashDays: 3 });
  assert.deepEqual((await remove(await model("one.stl"))).shared, []);
  second();
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual(kept(), ["one.png", "lib.scad", "draft.scad", "pack.py"]);
});
test("a folder with a file that a design elsewhere uses stays whole", async () => {
  put("projects/p2/solo.stl", box(3, 3, 3)); put("projects/cad/solo/part.scad", "cube(1);"); put("projects/cad/solo/deep/notes.txt", "n"); put("projects/b/draft.scad", "use <../cad/solo/part.scad>");
  await open({ trashDays: 3, trashSources: { "p2/solo.stl": "cad/solo" } });
  const plan = await remove(await model("solo.stl"));
  assert.deepEqual(plan.shared.map((x) => [x.name, x.folder, x.by]), [["cad/solo", true, ["draft.scad"]]]);
  assert.deepEqual((await later()).deleted, []);
  assert.deepEqual([has("projects/p2"), has("projects/cad/solo/part.scad"), has("projects/cad/solo/deep/notes.txt")], [false, true, true]);
});
test("a file that was shown as used goes when nothing uses it any more", async () => {
  borrowed(); put("projects/b/draft.scad", "include <../a/lib.scad>");
  await open({ trashDays: 3 });
  assert.deepEqual((await remove(await model("one.stl"))).shared.map((x) => x.name), ["a/lib.scad"]);
  rmSync(at("projects/b/draft.scad"));
  assert.deepEqual((await later()).deleted, []);
  assert.equal(has("projects/a"), false);
});
test("a print goes with its own files only, and the download it came from", async () => {
  const { createHash } = await import("node:crypto"), sha = createHash("sha256").update("x").digest("hex"), name = `model-${"1".repeat(32)}.3mf`;
  for (const [c, label] of [[sha, "first"], ["b".repeat(64), "second"]]) for (const [end, body] of [[".3mf", "x"], [".png", "p"], [".glb", "g"], [".json", JSON.stringify({ name, at: 1, label, colors: [], sources: label === "first" ? ["gun/build.py"] : undefined })]]) put(`versions/prints/${c}${end}`, body);
  put("projects/gun/build.py", "print()"); put("projects/gun/notes.txt", "n"); put("lumina/" + name, "x", 5);
  await open({ trashDays: 3, lumina: { library: at("none"), cache: at("none"), output: at("lumina") } });
  const plan = await remove(await model("first"));
  assert.deepEqual(plan.going.map((x) => x.name.split("/").at(-1)).sort(), [`${sha}.3mf`, `${sha}.glb`, `${sha}.json`, `${sha}.png`, "build.py", name].sort());
  const p = await later();
  assert.deepEqual([p.deleted, p.models.map((m) => m.label)], [[], ["second"]]);
  assert.deepEqual([readdirSync(at("versions/prints")).length, has("lumina/" + name), has("lumina"), has("projects/gun/build.py"), has("projects/gun/notes.txt")], [4, false, true, false, true]);
});
test("a missing drive or a damaged record deletes nothing and does not stop the page", async () => {
  project();
  await open({ trashDays: 3 });
  await remove((await page()).models.find((m) => m.title === "p" && m.stem === "one"));
  renameSync(at("projects"), at("unplugged"));
  let p = await later();
  assert.match(p.deleted[0].note, /磁碟沒有接上/);
  mkdirSync(at("projects")); // an empty folder where the drive was
  p = await later(0);
  assert.match(p.deleted[0].note, /磁碟沒有接上/);
  rmSync(at("projects"), { recursive: true }); renameSync(at("unplugged"), at("projects"));
  assert.ok(has("projects/p/one.stl"));
  const good = read("deleted.json").toString(), id = Object.keys(bin().entries)[0];
  for (const broken of ["", "{", "[]", '{"entries":[],"gone":[]}', '{"entries":{"a":5},"gone":[]}']) {
    await s.stop();
    writeFileSync(at("deleted.json"), broken);
    await open();
    assert.match((await page()).binProblem, /讀不到/);
    assert.equal((await back(id)).status, 400);
    assert.equal(read("deleted.json").toString(), broken); // not written over
  }
  for (const spoil of [(e) => { e.at = "yesterday"; }, (e) => { e.plan.items[0].hash = "?"; }, (e) => { e.plan.items[0].path = "one.stl"; }, (e) => { delete e.plan.shared; }, (e) => { e.days = -1; }, (e) => { e.plan = null; }]) {
    await s.stop();
    const all = JSON.parse(good), e = all.entries[id];
    delete e.stays; spoil(e);
    writeFileSync(at("deleted.json"), JSON.stringify(all));
    await open();
    await looked(0); // it is never due
    assert.ok(has("projects/p/one.stl") && has("projects/p/one.step"), String(spoil));
  }
});
test("a list that names something else than the model's files is not followed", async () => {
  project(); const precious = put(out("outside/precious.txt"), "keep");
  await open({ trashDays: 3 });
  await remove((await page()).models.find((m) => m.title === "p" && m.stem === "one"));
  const all = bin(), [e] = Object.values(all.entries), { createHash } = await import("node:crypto"), base = { base: at("projects"), ino: e.plan.items[0].ino };
  e.plan.items.push({ path: precious, why: "設定裡登記的", hash: createHash("sha256").update("keep").digest("hex"), ...base });
  await s.stop(); writeFileSync(at("deleted.json"), JSON.stringify(all)); await open();
  const p = await later();
  assert.match(p.deleted[0].note, /不能刪/);
  assert.ok(existsSync(out("outside/precious.txt")) && has("projects/p/one.stl"));
});
test("no permission: everything stays together and is tried again", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  project();
  await open({ trashDays: 3 });
  await remove((await page()).models.find((m) => m.title === "p" && m.stem === "one"));
  chmodSync(at("projects/p/parts"), 0o555);
  try {
    assert.match((await later()).deleted[0].note, /刪不掉/);
    for (const f of ["one.stl", "one.step", "parts/one.scad"]) assert.ok(has("projects/p/" + f), f);
  } finally { chmodSync(at("projects/p/parts"), 0o755); }
  await later(0);
  assert.ok(!has("projects/p/one.stl") && !has("projects/p/parts/one.scad"));
});
test("putting back wins until the first file is deleted", async () => {
  put("projects/p/one.stl", box(5, 5, 5)); put("projects/p/one.step", "s");
  const world = { roots: [at("projects")], stores: [], folders: [], never: [], skip: new Set(), scads: [], home: "/nowhere" }, file = at("deleted.json"), log = [];
  const unit = { name: "one", stem: "one", copy: false, projects: [at("projects/p")], own: [at("projects/p/one.stl")], slices: [], tune: [], versions: [], declared: [] };
  const plan = await seal(await describe(new Finder(world).plan(unit, [])), world.roots), now = 1e12, entry = { at: now - 3 * 86400000, days: 3, ids: ["x"], info: {}, plan };
  // The clock: not a moment too soon, never sooner than was said, and never for an entry from the future.
  assert.deepEqual([dueAt(entry, 3), dueAt(entry, 1), dueAt(entry, 5), dueAt(entry, null), dueAt({ ...entry, days: undefined }, 3)], [now, now, now + 2 * 86400000, null, null]);
  const write = (entries) => writeFileSync(file, JSON.stringify({ entries, gone: [] })), look = () => inspect(entry, new Finder(world), [], unit);
  write({ x: entry });
  const go = await look();
  write({}); // put back meanwhile
  assert.equal(erase(file, "x", entry, go, (p) => log.push(p)), false);
  write({ x: entry });
  put("projects/p/one.stl", box(5, 5, 6), 1); // or built again after the last look
  assert.equal(erase(file, "x", entry, go, (p) => log.push(p)), false);
  assert.deepEqual([log, has("projects/p/one.stl"), has("projects/p/one.step")], [[], true, true]);
  assert.match(readBin(file).entries.x.stays, /改過/);
  await assert.rejects(look(), Stay);
  await assert.rejects(inspect(entry, new Finder(world), [{ ...unit, name: "user" }], unit), /在用它的檔案：user/);
  put("projects/p/one.stl", box(5, 5, 5)); write({ x: entry });
  assert.equal(erase(file, "x", entry, await look(), (p) => log.push(p)), true);
  assert.deepEqual([log.map((p) => path.relative(dir, p)), readBin(file).entries], [["projects/p/one.step", "projects/p/one.stl", "projects/p"], {}]);
});
// Git with nothing inherited: in a git hook GIT_DIR names the repository of this program, and then even `git init` in another folder changes that one.
function git(cwd, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const run = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...a], { cwd: safe(cwd), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let repo = null;
  try { repo = run("rev-parse", "--absolute-git-dir").trim(); } catch { /* none yet */ }
  if (repo) safe(realpathSync(repo)); else assert.equal(args[0], "init");
  return run(...args);
}
test("git is asked about the repository of the file, also when this runs in a hook of another one", async () => {
  for (const d of ["mine", "other"]) { put(`projects/${d}/${d}.scad`, "cube(1);"); git(at("projects/" + d), "init"); git(at("projects/" + d), "add", "."); git(at("projects/" + d), "commit", "-m", "x"); }
  const set = { GIT_DIR: at("projects/other/.git"), GIT_WORK_TREE: at("projects/other"), GIT_INDEX_FILE: at("projects/other/.git/index") }, before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, set);
    assert.equal(await gitOf(at("projects/mine/mine.scad"), false), "saved");
    git(at("projects/mine"), "commit", "--allow-empty", "-m", "y");
  } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  assert.deepEqual(["mine", "other"].map((d) => git(at("projects/" + d), "log", "--oneline").trim().split("\n").length), [2, 1]);
});
test("a repository that is nowhere else is called the only copy, and git itself is left alone", async () => {
  put("projects/p/one.stl", box(5, 5, 5)); put("projects/p/one.scad", "cube(1);"); git(at("projects/p"), "init"); git(at("projects/p"), "add", "one.scad"); git(at("projects/p"), "commit", "-m", "x");
  await open({ trashDays: 3, trashSources: { "p/one.stl": "p" } });
  let plan = await planOf(await model("one.stl"));
  assert.deepEqual(plan.going.find((x) => x.folder).git, "only");
  await again({ trashDays: 3, trashSources: {} });
  const m = await model("one.stl"); plan = await planOf(m);
  assert.deepEqual(Object.fromEntries(plan.going.filter((x) => !x.version).map((x) => [x.name, x.git])), { "p/one.stl": "unsaved", "p/one.scad": "saved" });
  await remove(m); await later();
  assert.equal(git(at("projects/p"), "status", "--porcelain").trim(), "D one.scad");
  assert.equal(git(at("projects/p"), "log", "--oneline").trim().split("\n").length, 1);
  assert.ok((await contentsOf(at("projects/p"))).files.length);
});
test("the list that was seen is the list that counts", async () => {
  project();
  await open({ trashDays: 3 });
  const one = (await page()).models.find((m) => m.title === "p" && m.stem === "one"), { code } = await planOf(one);
  put("projects/p/one.txt", "new");
  const r = await post("/api/deleted", { id: one.id, deleted: true, code });
  assert.deepEqual([r.status, /請再看一次/.test(await r.text()), (await page()).deleted.length], [400, true, 0]);
  assert.equal((await post("/api/deleted", { id: one.id, deleted: true })).status, 400);
});
