// The drop folder and the recycle bin: a file that the owner kept must stay on the page and on the disk, also at the place of a deleted one with
// the same name and content. Only ever with files made here, each case in a temporary folder of its own and with a server of its own.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { Drops, foldersOf } from "../drops.mjs";
import { serve } from "../serve.mjs";
import * as trash from "../trash.mjs";
import { LIMIT } from "./browser.mjs";
import { box } from "./site.mjs";

const TEMP = realpathSync(tmpdir()), made = [], started = [], NAME = "3D 模型", SAME = box(5, 5, 5), ends = Date.now() / 1000 - 500;
after(async () => { await Promise.all(started.map((x) => x.stop())); delete process.env.MODELS_NAMES; for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const named = (p, file) => p.models.find((m) => m.file === file);
function place(files) {
  const dir = mkdtempSync(path.join(TEMP, "models-viewer-kept-")), at = (rel) => path.join(dir, rel), drop = (rel = "") => at(path.join(NAME, rel));
  let s = null;
  made.push(dir);
  for (const d of ["projects", "layouts", NAME]) mkdirSync(at(d));
  for (const f of ["layouts/layouts.json", "tune.json", "names.json"]) writeFileSync(at(f), "[]");
  process.env.MODELS_NAMES ||= at("names.json");
  writeFileSync(at("config.json"), JSON.stringify({ roots: [{ dir: at("projects"), depth: 1 }], hosts: [], openscad: null, dropFolders: [drop()], trashDays: 3 }));
  // Put there with the same size, time and content as the others.
  const twin = (rel, body = SAME) => { const f = drop(rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, body); utimesSync(f, ends, ends); return f; };
  for (const [rel, body] of files) twin(rel, body);
  const open = async () => { s = await serve(dir, { MODELS_QUICK: "1" }); started.push(s); }, stop = () => s.stop();
  const page = async (now = "?now") => (await fetch(s.url + "/api/models" + now)).json();
  const until = async (ok, why) => {
    for (const end = Date.now() + Math.min(LIMIT, 20000); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) { const p = await page("?now=seen"); if (ok(p)) return p; }
    return assert.fail(`${why}. It had: ${JSON.stringify((await page()).models.map((m) => [m.file, m.busy]))}\n${s.log()}`);
  };
  const ready = (n) => until((p) => p.models.length === n && !p.models.some((m) => m.busy), `never ${n} models, all ready`);
  const planOf = async (m) => (await fetch(`${s.url}/api/deleted/plan?id=${m.id}`)).json();
  const post = (body) => fetch(s.url + "/api/deleted", { method: "POST", headers: { "content-type": "application/json", origin: s.url }, body: JSON.stringify(body) });
  const remove = async (m) => { const r = await post({ id: m.id, deleted: true, code: (await planOf(m)).code }); assert.equal(r.status, 200, await r.text()); };
  const entries = (change) => { const all = JSON.parse(readFileSync(at("deleted.json"))); for (const e of Object.values(all.entries)) change(e); writeFileSync(at("deleted.json"), JSON.stringify(all)); };
  // As if the days had passed.
  const later = async () => {
    await stop(); entries((e) => { e.at -= 4 * 86400000; }); await open();
    for (const end = Date.now() + LIMIT; !/first look finished/.test(s.log()); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, s.log());
  };
  const mv = (a, b) => renameSync(drop(a), drop(b));
  return { at, drop, twin, open, stop, page, until, ready, planOf, post, remove, entries, later, mv, has: (rel) => existsSync(drop(rel)), rm: (rel) => rmSync(drop(rel), { recursive: true }), swap: (a, b) => { mv(a, "x"); mv(b, a); mv("x", b); } };
}
// One of the files is deleted on the page; `change` is done by hand, before the next look or while the server is off. Then the days pass.
async function kept({ files, gone, change, off, stay, tell = () => {} }) {
  const d = place(files);
  await d.open();
  const p = await d.ready(files.length), ids = Object.fromEntries(p.models.map((m) => [m.file, m.id]));
  await d.remove(named(p, gone));
  assert.equal((await d.page()).models.length, files.length - 1);
  if (off) await d.stop();
  change(d);
  if (off) await d.open();
  const shown = (q) => JSON.stringify(q.models.map((m) => m.file).sort()) === JSON.stringify([...stay].sort()) && !q.models.some((m) => m.busy);
  const seen = await d.until(shown, "a kept file is not on the page").catch((e) => e);
  await d.later();
  for (const n of stay) assert.ok(d.has(n), `${n} was deleted${seen instanceof Error ? ", and was not on the page before" : ""}`);
  if (seen instanceof Error) throw seen;
  tell(seen, ids);
  await d.until(shown, "a kept file left the page at the end");
  await d.stop();
}
const two = [["one.stl"], ["two.stl"]], other = [["one.stl"], ["two.stl", box(5, 5, 6)]], dirs = [["a/one.stl"], ["b/one.stl"]], back = (d, rel) => utimesSync(d.drop(rel), ends, ends);
const CASES = {
  "a kept file takes the name of the deleted one and keeps its own tasks": { files: two, gone: "one.stl", stay: ["one.stl"], change: (d) => { d.rm("one.stl"); d.mv("two.stl", "one.stl"); }, tell: (p, ids) => assert.equal(p.models[0].id, ids["two.stl"]) },
  "a kept and a deleted file exchange their names": { files: two, gone: "one.stl", stay: ["one.stl", "two.stl"], change: (d) => d.swap("one.stl", "two.stl") },
  "the same with another content": { files: other, gone: "one.stl", stay: ["one.stl", "two.stl"], change: (d) => d.swap("one.stl", "two.stl") },
  "a copy takes the place of the deleted file": { files: two, gone: "one.stl", stay: ["one.stl", "two.stl"], change: (d) => { d.rm("one.stl"); copyFileSync(d.drop("two.stl"), d.drop("one.stl")); back(d, "one.stl"); } },
  "a copy is written into the deleted file": { files: two, gone: "one.stl", stay: ["one.stl", "two.stl"], change: (d) => { writeFileSync(d.drop("one.stl"), SAME); back(d, "one.stl"); } },
  "of three files with the same content two were kept": { files: [...two, ["three.stl"]], gone: "one.stl", stay: ["one.stl", "three.stl"], change: (d) => { d.rm("one.stl"); d.mv("two.stl", "one.stl"); }, tell: (p, ids) => assert.deepEqual(p.models.map((m) => m.id).sort(), [ids["two.stl"], ids["three.stl"]].sort()) },
  "a kept file takes the name in capitals": { files: two, gone: "one.stl", stay: ["ONE.stl"], change: (d) => { d.rm("one.stl"); d.mv("two.stl", "ONE.stl"); } },
  "the deleted file gets a capital": { files: two, gone: "one.stl", stay: ["One.stl", "two.stl"], change: (d) => d.mv("one.stl", "One.stl") },
  "a folder takes the name of the one with the deleted file": { files: dirs, gone: "a/one.stl", stay: ["a/one.stl"], change: (d) => { d.rm("a"); d.mv("b", "a"); } },
  "two folders exchange their names": { files: dirs, gone: "a/one.stl", stay: ["a/one.stl", "b/one.stl"], change: (d) => d.swap("a", "b") },
  "a kept file moves into the folder of the deleted one": { files: [["a/one.stl"], ["two.stl"]], gone: "a/one.stl", stay: ["a/one.stl"], change: (d) => { d.rm("a/one.stl"); d.mv("two.stl", "a/one.stl"); } },
};
describe("a kept file stays", { concurrency: 4 }, () => {
  for (const [name, what] of Object.entries(CASES)) for (const off of [false, true]) test(name + (off ? ", while the server is off" : ""), () => kept({ ...what, off }));
  test("a deleted file that nobody touched stays deleted after a restart and goes in the end", async () => {
    const d = place(two);
    await d.open();
    await d.remove(named(await d.ready(2), "one.stl"));
    await d.stop(); await d.open();
    assert.deepEqual((await d.ready(1)).models.map((m) => m.file), ["two.stl"]);
    await d.later();
    assert.deepEqual([d.has("one.stl"), d.has("two.stl")], [false, true]);
  });
  test("an entry that does not say which file it was deletes nothing", async () => {
    const d = place(two);
    await d.open();
    await d.remove(named(await d.ready(2), "one.stl"));
    await d.stop();
    d.entries((e) => { delete e.sign; });
    await d.open(); await d.later();
    await d.ready(2);
    assert.deepEqual([d.has("one.stl"), d.has("two.stl")], [true, true]);
  });
  test("a file that took the name after the page was made is not deleted in place of the one that was shown", async () => {
    const d = place(two);
    await d.open();
    const m = named(await d.ready(2), "one.stl"), { code } = await d.planOf(m);
    d.rm("one.stl"); d.mv("two.stl", "one.stl");
    const r = await d.post({ id: m.id, deleted: true, code });
    assert.notEqual(r.status, 200);
    assert.deepEqual((await d.page()).deleted, []);
  });
});
test("the last look, without a server: another file, a touched one and one without a sign are not deleted", async () => {
  const { drop, twin, at } = place([]), root = drop(), file = twin("one.stl"), other = twin("two.stl"), BIN = at("deleted.json");
  const finder = () => new trash.Finder({ roots: [root], drops: [root], stores: [], folders: [], never: [], skip: new Set(), skipInDrops: new Set(), scads: [], home: "/" });
  const unit = { name: "one", stem: "one", alone: true, projects: [], own: [file], slices: [], tune: [], versions: [], declared: [] };
  const entry = { at: 1, days: 3, ids: [], sign: trash.signOf(file), plan: await trash.seal({ going: [{ path: file, why: "模型檔" }], shared: [], empty: [] }, [root]) };
  const bin = () => writeFileSync(BIN, JSON.stringify({ entries: { one: entry }, gone: [] }));
  await assert.rejects(trash.inspect({ ...entry, sign: undefined }, finder(), [], unit), trash.Stay);
  const go = await trash.inspect(entry, finder(), [], unit);
  rmSync(file); renameSync(other, file); bin(); // between the two looks
  assert.equal(trash.erase(BIN, "one", entry, go, () => {}), false);
  assert.ok(existsSync(file));
  await assert.rejects(trash.inspect(entry, finder(), [], unit), trash.Stay);
  entry.sign = trash.signOf(file); bin();
  assert.equal(trash.erase(BIN, "one", entry, await trash.inspect(entry, finder(), [], unit), () => {}), true);
  assert.ok(!existsSync(file));
});
test("on a drive that numbers files by name, a kept file that is missing may be the one at the deleted place", async () => {
  // Such a drive cannot be made here, so the signs are made up: equal for both files but for the number, which stays with the name.
  const { drop, twin, at } = place([]), cache = at("cache"), taken = new Set(), a = drop("one.stl"), b = drop("two.stl");
  const made = (records) => { writeFileSync(at("made.json"), JSON.stringify(records)); return new Drops({ folders: foldersOf(drop()), file: at("made.json"), cache, meshes: cache, taken: (id) => taken.has(id), binned: (id) => (taken.has(id) ? trash.signOf(a) : undefined) }); };
  twin("one.stl");
  const sign = trash.signOf(a), hash = createHash("sha256").update(SAME).digest("hex"), rec = { hash, tag: "x", title: NAME, stem: "one" };
  taken.add("1".repeat(16));
  const d = made({ [a]: { ...rec, id: "1".repeat(16), sign }, [b]: { ...rec, id: "2".repeat(16), stem: "two", sign: sign.replace(/^\d+/, "7") } });
  await d.look(true);
  assert.deepEqual(d.list().map((m) => m.id), ["2".repeat(16)]);
  const e = made({ [a]: { ...rec, id: "1".repeat(16), sign }, [b]: { ...rec, id: "2".repeat(16), stem: "two", sign: sign.replace(/^\d+/, "7"), gone: 1 } });
  await e.look(true);
  assert.deepEqual(e.list().map((m) => m.id), ["1".repeat(16)]); // missing for long: has nothing to do with it
  await Promise.all([d.quiet(5000), e.quiet(5000)]);
});
