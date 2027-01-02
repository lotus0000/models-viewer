// The drop folder: files that somebody puts in a folder by hand. Only ever with files made here, in a temporary folder.
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { LIMITS, MADE, read3mf, readStl } from "../convert.mjs";
import { trimPng } from "../png.mjs";
import { followers, foldersOf } from "../drops.mjs";
import { takePictures } from "../shot.mjs";
import { serve } from "../serve.mjs";
import { LIMIT } from "./browser.mjs";
import { bambu, box, boxMesh, COLOURS, drawn, layered, plain3mf, png, RELS, sliced, zip } from "./site.mjs";

const TEMP = realpathSync(tmpdir()), made = [], started = [], NAME = "3D 模型";
let dir, s;
const at = (rel) => { const p = path.join(dir, rel); assert.ok(p.startsWith(path.join(TEMP, "models-viewer-drop-"))); return p; };
const drop = (rel = "") => at(path.join(NAME, rel)), has = (rel) => existsSync(drop(rel));
function put(rel, body, age = 60) { const f = at(rel), t = Date.now() / 1000 - age; mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, body); utimesSync(f, t, t); return f; }
const paste = (rel, body, age) => put(path.join(NAME, rel), body, age);
const settings = (more = {}) => put("config.json", JSON.stringify({ roots: [{ dir: at("projects"), depth: 1 }], hosts: [], openscad: null, dropFolders: [drop()], ...more }));
async function open(more) { if (more) settings(more); s = await serve(dir, { MODELS_QUICK: "1" }); started.push(s); return s; }
const again = async (more) => { await s.stop(); return open(more); };
const post = (url, body) => fetch(s.url + url, { method: "POST", headers: { "content-type": "application/json", origin: s.url }, body: JSON.stringify(body) });
const page = async (now = "?now") => (await fetch(s.url + "/api/models" + now)).json();
// The page as soon as `ok` says that it is right. The server looks at the folder in its own time.
async function until(ok, why = "the page never showed it") {
  for (const end = Date.now() + LIMIT; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const p = await page("?now=seen");
    if (ok(p)) return p;
  }
  assert.fail(`${why}. It had: ${JSON.stringify((await page()).models.map((m) => [m.title, m.label, m.busy, m.why]))}\n${s.log()}`);
}
const ready = (n) => until((p) => p.models.length === n && !p.models.some((m) => m.busy), `never ${n} models, all ready`);
const named = (p, label) => p.models.find((m) => m.label === label);
const tasks = async () => (await fetch(s.url + "/api/tasks")).json();
const planOf = async (m) => (await fetch(`${s.url}/api/deleted/plan?id=${m.id}`)).json();
async function remove(m) { const plan = await planOf(m), r = await post("/api/deleted", { id: m.id, deleted: true, code: plan.code }); assert.equal(r.status, 200, await r.text()); return plan; }
// As if the days had passed.
async function later() {
  await s.stop();
  const all = JSON.parse(readFileSync(at("deleted.json")));
  for (const e of Object.values(all.entries)) e.at -= 4 * 86400000;
  writeFileSync(at("deleted.json"), JSON.stringify(all));
  await open();
  for (const end = Date.now() + LIMIT; !/first look finished/.test(s.log()); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, s.log());
  return page();
}
// A GLB as boxes: for each colour the lowest and highest corner, in mm with Z up, and the volume.
function read(glb) {
  const size = glb.readUInt32LE(12), doc = JSON.parse(glb.subarray(20, 20 + size)), body = glb.subarray(28 + size), out = {};
  for (const p of doc.meshes[0].primitives) {
    const view = (i) => { const a = doc.accessors[i], v = doc.bufferViews[a.bufferView]; return [body.subarray(v.byteOffset, v.byteOffset + v.byteLength), a.count]; };
    const [b, n] = view(p.attributes.POSITION), [o, count] = view(p.indices), points = Array.from({ length: n }, (_, i) => { const [x, y, z] = [0, 4, 8].map((k) => b.readFloatLE(i * 12 + k) * 1000); return [x, -z, y]; });
    const order = Array.from({ length: count }, (_, i) => o.readUInt32LE(i * 4)), round = (x) => Math.round(x * 100) / 100 + 0;
    let volume = 0;
    for (let i = 0; i < count; i += 3) { const [a, c, d] = [0, 1, 2].map((k) => points[order[i + k]]); volume += (a[0] * (c[1] * d[2] - c[2] * d[1]) + a[1] * (c[2] * d[0] - c[0] * d[2]) + a[2] * (c[0] * d[1] - c[1] * d[0])) / 6; }
    const colour = "#" + doc.materials[p.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3).map((x) => Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
    out[colour] = [[0, 1, 2].map((k) => round(Math.min(...points.map((q) => q[k])))), [0, 1, 2].map((k) => round(Math.max(...points.map((q) => q[k])))), round(volume)];
  }
  return out;
}
const PLACED = { [COLOURS[0]]: [[80, 50, 0], [100, 60, 5], 1000], [COLOURS[2]]: [[91, 55, 5], [95, 59, 7], 32], [COLOURS[1]]: [[300, 50, 0], [306, 56, 6], 216] };

before(() => assert.notEqual(TEMP, "/"));
beforeEach(async () => {
  await Promise.all(started.splice(0).map((x) => x.stop()));
  dir = mkdtempSync(path.join(TEMP, "models-viewer-drop-")); made.push(dir);
  for (const d of ["projects", "layouts", NAME]) mkdirSync(at(d));
  put("layouts/layouts.json", "[]"); put("tune.json", "[]"); put("names.json", "[]");
  process.env.MODELS_NAMES = at("names.json");
  settings();
});
after(async () => { await Promise.all(started.map((x) => x.stop())); delete process.env.MODELS_NAMES; for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const file3mf = (body) => { const f = at("one.3mf"); writeFileSync(f, body); return read3mf(f); };

test("a Bambu Studio file is drawn as it is placed, each part in the colour of its filament", async () => {
  const { facts, glb } = await file3mf(bambu({ sliced: true }));
  assert.deepEqual(read(glb), PLACED);
  assert.deepEqual([facts.picture, facts.box, facts.plates, facts.misses, facts.why], ["glb", [226, 10, 7], 2, undefined, undefined]);
  assert.deepEqual([facts.slice.seconds, facts.slice.grams, facts.slice.filaments], [5400, 12.5, [{ type: "PLA", color: "#FF0000", grams: 10 }, { type: "PETG", color: "#0000FF", grams: 2.5 }]]);
  assert.equal((await file3mf(bambu())).facts.slice, undefined); // not sliced: no facts
  assert.deepEqual(read((await file3mf(bambu({ kind: "support_blocker" }))).glb), PLACED); // not a shape
});
test("what cannot be drawn is shown by the picture in the file, or named when there is none", async () => {
  for (const [more, why] of [[{ paint: "8" }, /手動塗/], [{ kind: "negative_part" }, /挖空/], [{ kind: "modifier_part" }, /換部分顏色/], [{ files: { "Metadata/custom_gcode_per_layer.xml": '<custom_gcodes_per_layer><plate><layer top_z="2" type="2" extruder="2" color="#00FF00"/></plate></custom_gcodes_per_layer>' } }, /高度/]]) {
    const { facts, glb, png: picture } = await file3mf(bambu(more));
    assert.deepEqual([facts.picture, glb, picture.equals(png())], ["png", undefined, true]);
    assert.match(facts.why, why);
    const bare = await file3mf(bambu({ ...more, picture: false }));
    assert.equal(bare.facts.picture, "glb");
    assert.match(bare.facts.misses.join(), why);
    assert.deepEqual(read(bare.glb), PLACED);
  }
  const only = await file3mf(sliced()); // sliced for printing, without the model
  assert.deepEqual([only.facts.picture, only.facts.slice.seconds], ["none", 3600]);
  assert.ok(only.facts.why);
});
// The sheet of a file with layered colours: the colour of its sides, its box, where the picture lies, and the picture.
function sheet(glb) {
  const size = glb.readUInt32LE(12), doc = JSON.parse(glb.subarray(20, 20 + size)), body = glb.subarray(28 + size), [solid, face] = doc.meshes[0].primitives;
  const corners = ({ attributes: a }) => { const { min, max } = doc.accessors[a.POSITION], mm = (n) => Math.round(n * 1e5) / 100 + 0; return [[mm(min[0]), mm(-max[2]), mm(min[1])], [mm(max[0]), mm(-min[2]), mm(max[1])]]; };
  const view = doc.bufferViews[doc.images[0].bufferView], colour = doc.materials[solid.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3).map((n) => Math.round(n * 1000) / 1000);
  return { colour, box: corners(solid), face: corners(face), picture: body.subarray(view.byteOffset, view.byteOffset + view.byteLength) };
}
test("colours made of thin layers: a sheet of the model's size with the picture on it, however many triangles there are", async () => {
  const square = drawn(128, 128, (x, y) => (x < 24 || x >= 104 || y < 4 || y >= 124 ? [255, 255, 255] : [x, y, 90])), few = { ...LIMITS, triangles: 20, points: 10 };
  const with3mf = async (how, limits = LIMITS) => { writeFileSync(at("one.3mf"), layered(how)); return read3mf(at("one.3mf"), { limits }); };
  for (const limits of [LIMITS, few]) {
    const { facts, glb } = await with3mf({ picture: square }, limits), s = sheet(glb);
    assert.deepEqual([facts.picture, facts.stacked, facts.box, facts.why, facts.misses, facts.colors], ["glb", "picture", [40, 60, 2], undefined, undefined, COLOURS]);
    assert.deepEqual([s.colour, s.box, s.face], [[1, 0, 0], [[100, 50, 0], [140, 110, 2]], [[100, 50, 2], [140, 110, 2]]]); // the sides are red, as the body is
    assert.ok(s.picture.equals(trimPng(square)) && s.picture.readUInt32BE(16) === 80);
  }
  // turned by a quarter on the plate; the picture of another form keeps it, in the middle
  const turned = sheet((await with3mf({ turn: "0 1 0 -1 0 0 0 0 1", picture: png(40, 40) })).glb);
  assert.deepEqual([turned.box, turned.face], [[[40, 50, 0], [100, 90, 2]], [[50, 50, 2], [90, 90, 2]]]);
  // what is transparent has the colour of the sides
  const open = sheet((await with3mf({ picture: drawn(40, 60, (x) => [0, 0, 0, x === 20 ? 0 : 255], { type: 6 }) })).glb).picture;
  assert.equal(open[25], 2);
  const none = await with3mf({ picture: null });
  assert.deepEqual([none.facts.picture, none.facts.stacked, Object.keys(read(none.glb))], ["glb", "filament", COLOURS]); // its shapes, in the filaments' colours
  assert.match((await with3mf({ picture: null }, few)).facts.why, /太大/);
  const plates = await with3mf({ plates: 2 });
  assert.deepEqual([plates.facts.picture, plates.facts.why], ["png", "檔案裡有好幾盤疊色"]);
  assert.match((await with3mf({}, { ...LIMITS, unpacked: 500 })).facts.why, /太大/);
  assert.equal((await file3mf(bambu())).facts.stacked, undefined);
});
test("3MF files from other programs: units, copies, mirrored parts, colours of materials and of single triangles", async () => {
  const colours = '<basematerials id="5"><base name="a" displaycolor="#112233"/><base name="b" displaycolor="#445566FF"/></basematerials><m:colorgroup id="6"><m:color color="#778899"/></m:colorgroup>';
  const inch = await file3mf(plain3mf(`${colours}<object id="1" pid="5" pindex="1">${boxMesh(1, 1, 1)}</object><object id="2"><components><component objectid="1"/><component objectid="1" transform="-1 0 0 0 1 0 0 0 1 4 0 0"/></components></object>`, '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 1 0"/>', "inch"));
  assert.deepEqual(read(inch.glb), { "#445566": [[0, 25.4, 0], [101.6, 50.8, 25.4], Math.round(2 * 25.4 ** 3 * 100) / 100] });
  const faces = await file3mf(plain3mf(`${colours}<object id="1" pid="5" pindex="0">${boxMesh(2, 2, 2, (i) => (i < 2 ? ' pid="6" p1="0"' : ""))}</object>`, '<item objectid="1"/>'));
  assert.deepEqual(Object.entries(read(faces.glb)).map(([c, [low, high]]) => [c, low, high]), [["#112233", [0, 0, 0], [2, 2, 2]], ["#778899", [0, 0, 0], [2, 2, 0]]]);
  const grey = await file3mf(plain3mf(`<object id="1">${boxMesh(2, 2, 2)}</object>`, '<item objectid="1"/>'));
  assert.deepEqual([grey.facts.picture, grey.facts.colors], ["glb", []]);
  const comment = await file3mf(plain3mf(`<!-- <object id="1"> a > b --><object id='1' name="a > b">${boxMesh(2, 2, 2)}</object>`, '<item objectid="1"/>'));
  assert.equal(comment.facts.picture, "glb");
});
test("bad, endless and far too big files are refused, and soon", async () => {
  const cube = `<object id="1">${boxMesh(1, 1, 1)}</object>`, item = '<item objectid="1"/>';
  const nested = (n, each) => cube + Array.from({ length: n }, (_, i) => `<object id="${i + 2}"><components>${`<component objectid="${i + 1}"/>`.repeat(each)}</components></object>`).join("");
  const broken = plain3mf(cube, item), inModel = broken.indexOf("3D/3dmodel.model") + 60;
  broken.fill(0xff, inModel, inModel + 40);
  const bad = { "not a zip": Buffer.from("hello"), "half a zip": bambu().subarray(0, 900), "no model": zip({ "a.txt": "x" }), "no such object": plain3mf("", item), "itself": plain3mf('<object id="1"><components><component objectid="1"/></components></object>', item),
    "a billion copies": plain3mf(nested(9, 10), '<item objectid="10"/>'), "a corner that is not there": plain3mf('<object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="9"/></triangles></mesh></object>', item),
    "no numbers": plain3mf('<object id="1"><mesh><vertices><vertex x="a" y="0" z="0"/></vertices></mesh></object>', item), "entities": plain3mf("", "").length && zip({ "_rels/.rels": RELS, "3D/3dmodel.model": '<!DOCTYPE x [<!ENTITY a "b">]><model/>' }), "an unfinished tag": zip({ "_rels/.rels": RELS, "3D/3dmodel.model": "<model " + "x".repeat(3e6) }, {}, true),
    "a path outside": plain3mf('<object id="1"><components><component p:path="/../../../../etc/passwd" objectid="1"/></components></object>', item), "broken packing": broken };
  for (const [name, body] of Object.entries(bad)) { const began = Date.now(), { facts, glb } = await file3mf(body); assert.ok(facts.why && facts.picture === "none" && !glb, name); assert.ok(Date.now() - began < 10000, name); }
  const few = async (body, limits) => { writeFileSync(at("a.3mf"), body); return (await read3mf(at("a.3mf"), { limits: { ...LIMITS, ...limits } })).facts.why; };
  for (const limits of [{ file: 100 }, { unpacked: 1000 }, { triangles: 20 }, { points: 20 }, { copies: 2 }]) assert.match(await few(bambu(), limits), /太大/, JSON.stringify(limits));
  assert.match(await few(bambu(), { colours: 2 }), /顏色太多/);
  const spaces = zip({ "_rels/.rels": RELS, "3D/3dmodel.model": "<model>" + " ".repeat(6e7) }, {}, true); // 60 MB in 60 KB
  assert.ok(spaces.length < 1e5);
  assert.match(await few(spaces, { unpacked: 3e7 }), /太大/);
  writeFileSync(at("a.stl"), box(1, 2, 3).slice(0, 200));
  assert.match((await readStl(at("a.stl"))).facts.why, /壞了/);
  writeFileSync(at("a.stl"), box(1, 2, 3));
  assert.deepEqual((await readStl(at("a.stl"))).facts.box, [1, 2, 3]);
});
test("a zip in the long form, which 3D Builder writes, is read", async () => {
  const name = Buffer.from("3D/3dmodel.model"), body = deflateRawSync(Buffer.from(`<model><resources><object id="1">${boxMesh(2, 2, 2)}</object></resources><build><item objectid="1"/></build></model>`));
  const head = Buffer.alloc(30), entry = Buffer.alloc(46), extra = Buffer.alloc(28), long = Buffer.alloc(56), find = Buffer.alloc(20), end = Buffer.alloc(22);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(name.length, 26);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(0xffffffff, 20); entry.writeUInt32LE(0xffffffff, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt16LE(28, 30); entry.writeUInt32LE(0xffffffff, 42);
  extra.writeUInt16LE(1, 0); extra.writeUInt16LE(24, 2); extra.writeBigUInt64LE(1n, 4); extra.writeBigUInt64LE(BigInt(body.length), 12);
  const where = head.length + name.length + body.length, size = entry.length + name.length + extra.length;
  long.writeUInt32LE(0x06064b50, 0); long.writeBigUInt64LE(BigInt(size), 40); long.writeBigUInt64LE(BigInt(where), 48);
  find.writeUInt32LE(0x07064b50, 0); find.writeBigUInt64LE(BigInt(where + size), 8);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(size, 12); end.writeUInt32LE(0xffffffff, 16);
  assert.equal((await file3mf(Buffer.concat([head, name, body, entry, name, extra, long, find, end]))).facts.picture, "glb");
});
test("the setting takes a path, several, or names, and nothing that is not a full path", () => {
  const a = path.join(TEMP, "a", "Models"), b = path.join(TEMP, "b", "Models");
  assert.deepEqual(foldersOf(undefined), []);
  assert.deepEqual(foldersOf(a), [{ dir: a, name: "Models" }]);
  assert.deepEqual(foldersOf([a, b, { dir: b, name: "Other" }]).map((f) => f.name), ["Models", "Models (2)", "Other"]);
  assert.deepEqual(foldersOf(["here", 5, {}, null, ""]), []);
});

test("without the setting nothing changes", async () => {
  await open({ dropFolders: undefined });
  paste("a.stl", box(1, 1, 1));
  const p = await page();
  assert.deepEqual([p.models, p.drop, existsSync(at("drops.json"))], [[], undefined, false]);
  assert.equal((await fetch(s.url + "/api/drops")).status, 404);
});
test("files appear by themselves under their own names, sub-folders are groups, and everything else is left out", async () => {
  await open();
  assert.deepEqual((await page()).drop.folders, [{ path: drop(), name: NAME }]);
  const code = async () => (await (await fetch(s.url + "/api/drops")).json()).code, before = await code();
  const names = ["龍 v1.2 (最終版).stl", "UPPER.STL", "plate [1].gcode.3mf", "Big One.3MF", "under_score.stl"];
  names.forEach((n, i) => paste(n, /3mf$/i.test(n) ? bambu({ sliced: i === 2 }) : box(5, 5, i + 1)));
  paste("玩具/車.stl", box(3, 3, 3)); paste("玩具/deep er/wheel.stl", box(3, 3, 4)); paste("archive/old.stl", box(3, 3, 5));
  for (const n of [".hidden.stl", "._UPPER.STL", "~$lock.3mf", ".DS_Store", "x.3mf.crdownload", "x.stl.part", "x.3mf.download/x.3mf", ".cache/y.stl", "notes.txt", "picture.png", "empty.stl"]) paste(n, n === "empty.stl" ? "" : bambu());
  if (process.platform !== "win32") { put("elsewhere.stl", box(1, 1, 1)); symlinkSync(at("elsewhere.stl"), drop("link.stl")); }
  while (await code() === before) await new Promise((r) => setTimeout(r, 50)); // what the page sees
  const p = await ready(8), of = (title) => p.models.filter((m) => m.title === title).map((m) => m.label).sort();
  assert.deepEqual(of(NAME), [...names].sort());
  assert.deepEqual([of(`${NAME}／玩具`), of(`${NAME}／玩具／deep er`), of(`${NAME}／archive`)], [["車.stl"], ["wheel.stl"], ["old.stl"]]);
  assert.deepEqual(names.map((n) => named(p, n).type), ["STL", "STL", "3MF", "3MF", "STL"]);
  const print = named(p, "plate [1].gcode.3mf");
  assert.deepEqual([print.slices[0].seconds, print.slices[0].filaments.length, print.picture, print.sheets], [5400, 2, "glb", 2]);
  assert.deepEqual(named(p, "Big One.3MF").slices, []);
  // The picture of it, and the file itself, byte for byte with its own name.
  for (const how of ["br", "gzip"]) assert.deepEqual(read(Buffer.from(await (await fetch(`${s.url}/api/picture/${print.id}.glb`, { headers: { "accept-encoding": how } })).arrayBuffer())), PLACED);
  for (const n of names) {
    const r = await fetch(`${s.url}/api/model/${named(p, n).id}?download`);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(readFileSync(drop(n))), n);
    assert.equal(decodeURIComponent(r.headers.get("content-disposition").split("UTF-8''")[1]), n);
    assert.doesNotMatch(r.headers.get("content-disposition").split("UTF-8''")[1], /[()' ]/);
  }
  const stl = named(p, "車.stl");
  assert.equal((await fetch(`${s.url}/api/mesh/${stl.v}`)).status, 200);
  assert.equal((await fetch(`${s.url}/api/mesh/${print.v}`)).status, 404);
  rmSync(drop("玩具/車.stl"));
  await until((q) => !named(q, "車.stl"));
  await again(); // known files are there at once
  assert.equal((await page("")).models.length, 7);
});
test("a file is shown only when it has arrived whole, and stays as it was while it is replaced", async () => {
  await open();
  const body = Buffer.from(box(20, 20, 20)), file = paste("slow.stl", body.subarray(0, 300), 0), zipped = bambu();
  writeFileSync(drop("slow.3mf"), zipped.subarray(0, 2000));
  for (let i = 1; i <= 8; i++) { // slower than the time a whole file is waited for
    await new Promise((r) => setTimeout(r, 300));
    if (i < 5) appendFileSync(file, body.subarray(300 * i, 300 * (i + 1)));
    assert.deepEqual((await page("?now=seen")).models, []);
  }
  appendFileSync(file, body.subarray(1500)); writeFileSync(drop("slow.3mf"), zipped);
  const p = await ready(2), old = named(p, "slow.stl");
  assert.deepEqual([old.box, named(p, "slow.3mf").box], [[20, 20, 20], [226, 10, 7]]);
  const next = Buffer.from(box(20, 20, 30));
  writeFileSync(file, next.subarray(0, 700));
  await new Promise((r) => setTimeout(r, 2500));
  const q = named(await page("?now=seen"), "slow.stl");
  assert.deepEqual([q.v, q.id], [old.v, old.id]);
  assert.equal((await fetch(`${s.url}/api/model/${old.id}`)).status, 503); // not half a file
  writeFileSync(file, next);
  const done = named(await until((x) => named(x, "slow.stl").v !== old.v), "slow.stl");
  assert.deepEqual([done.id, done.box], [old.id, [20, 20, 30]]);
});
test("one bad file is named with its reason and stops nothing", async () => {
  paste("a broken.3mf", Buffer.concat([Buffer.alloc(3000, 7), zip({ "a.txt": "x" })])); paste("b broken.stl", "solid x\nendsolid x\n"); paste("c painted.3mf", bambu({ paint: "4" })); paste("good.3mf", bambu()); paste("good.stl", box(2, 2, 2));
  put("projects/demo/part.stl", box(4, 4, 4));
  await open();
  const p = await ready(6);
  assert.deepEqual(["a broken.3mf", "b broken.stl", "c painted.3mf", "good.3mf", "good.stl", "part"].map((n) => named(p, n).picture), ["none", "none", "png", "glb", undefined, undefined]);
  for (const n of ["a broken.3mf", "b broken.stl", "c painted.3mf"]) assert.ok(named(p, n).why, n);
  assert.ok(Buffer.from(await (await fetch(`${s.url}/api/picture/${named(p, "c painted.3mf").id}.png`)).arrayBuffer()).equals(png()));
  assert.equal((await fetch(`${s.url}/api/picture/${named(p, "c painted.3mf").id}.glb`)).status, 404);
  assert.deepEqual(readdirSync(at("versions/drops")).filter((f) => !/^[0-9a-f]{64}\.(json|png|glb\.br)$/.test(f)), []);
  assert.deepEqual(readdirSync(dir).filter((f) => !["config.json", "projects", "layouts", NAME, "tune.json", "names.json", "versions", "drops.json", "tasks.jsonl.lock", "deleted.json.lock"].includes(f)), []); // nothing from a zip is written anywhere
  rmSync(drop("good.3mf")); rmSync(drop("c painted.3mf"));
  await ready(4);
  for (const end = Date.now() + LIMIT; readdirSync(at("versions/drops")).some((f) => /glb|png/.test(f)) && Date.now() < end;) await page("?now=seen"); // results go with their files
  assert.equal(readdirSync(at("versions/drops")).some((f) => /glb|png/.test(f)), false);
});
test("a picture that an older version made is made again without its margins, and the page is told that it is another one", async () => {
  const square = drawn(64, 64, (x, y) => (x >= 22 && x < 42 ? [200, 60, 60] : [255, 255, 255])), get = async (m) => Buffer.from(await (await fetch(`${s.url}/api/picture/${m.id}.png`)).arrayBuffer());
  paste("one.3mf", bambu({ paint: "4", files: { "Metadata/plate_1.png": square } }));
  await open();
  const [first] = (await ready(1)).models, cut = await get(first);
  assert.deepEqual([first.made, cut.readUInt32BE(16), cut.readUInt32BE(20)], [MADE, 20, 64]);
  await s.stop();
  const [facts] = readdirSync(at("versions/drops")).filter((f) => f.endsWith(".json")).map((f) => at("versions/drops/" + f));
  writeFileSync(facts, JSON.stringify({ ...JSON.parse(readFileSync(facts)), made: MADE - 1 })); writeFileSync(facts.replace(/json$/, "png"), square);
  await open();
  const [second] = (await ready(1)).models;
  assert.deepEqual([second.id, second.made], [first.id, MADE]);
  assert.ok((await get(second)).equals(cut));
});
test("the same content twice is two models, and a copy of a project's file is one too", async () => {
  paste("one.stl", box(5, 5, 5)); paste("two.stl", box(5, 5, 5)); paste("sub/one.stl", box(5, 5, 5)); put("projects/demo/one.stl", box(5, 5, 5));
  paste("a.3mf", bambu()); paste("b.3mf", bambu());
  await open({ trashDays: 3 });
  const p = await ready(6);
  assert.deepEqual([new Set(p.models.map((m) => m.id)).size, p.models.filter((m) => m.kind !== "main").length], [6, 0]);
  await remove(named(p, "two.stl")); await remove(named(p, "a.3mf"));
  const q = await later();
  assert.deepEqual([q.models.map((m) => m.label).sort(), has("two.stl"), has("a.3mf"), has("one.stl"), has("b.3mf")], [["b.3mf", "one", "one.stl", "one.stl"], false, false, true, true]);
  for (const m of q.models.filter((x) => x.type === "STL")) assert.equal((await fetch(`${s.url}/api/mesh/${m.v}`)).status, 200);
});
test("tasks, marks and print records follow a file that is renamed or moved", async () => {
  paste("dragon.stl", box(5, 5, 5)); paste("lamp.3mf", bambu()); paste("stay.stl", box(5, 5, 6));
  await open();
  const p = await ready(3), m = named(p, "dragon.stl"), lamp = named(p, "lamp.3mf"), shot = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString("base64");
  assert.equal((await post("/api/prints/" + m.id, { result: "good", text: "fits" })).status, 200);
  assert.equal((await post("/api/tasks", { title: "thicker", project: NAME, model: "dragon" })).status, 200);
  assert.equal((await post("/api/tasks", { title: "both", project: NAME, model: ["dragon", "stay"] })).status, 200);
  assert.equal((await post("/api/marks", { open: lamp.id, text: "here", marks: [{ id: lamp.id, v: lamp.v, piece: 0, at: [1, 2, 3], normal: [0, 0, 1], thick: 1, line: null, shot: 0, view: { eye: [1, 1, 1], target: [0, 0, 0], aspect: 1 } }], shots: [shot] })).status, 200);
  renameSync(drop("dragon.stl"), drop("big dragon.stl"));
  const same = named(await until((x) => named(x, "big dragon.stl")), "big dragon.stl");
  assert.deepEqual([same.id, same.log.map((e) => e.text)], [m.id, ["fits"]]);
  assert.deepEqual((await tasks()).map((t) => [t.title, t.project, t.models]), [["thicker", NAME, ["big dragon"]], ["both", NAME, ["big dragon", "stay"]], ["here", NAME, ["lamp.3mf"]]]);
  // While the program is off, and by a copy to another folder after which the old one is deleted.
  await s.stop();
  mkdirSync(drop("lights")); copyFileSync(drop("lamp.3mf"), drop("lights/desk lamp.3mf")); rmSync(drop("lamp.3mf"));
  await open();
  const moved = named(await ready(3), "desk lamp.3mf");
  assert.deepEqual([moved.id, moved.title], [lamp.id, `${NAME}／lights`]);
  assert.deepEqual((await tasks()).at(-1).models, ["desk lamp.3mf"]);
  assert.equal((await tasks()).at(-1).project, `${NAME}／lights`);
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "model-tasks.mjs"), "prints", "--model", "big dragon"], { encoding: "utf8", env: { ...process.env, MODEL_TASKS_FILE: at("tasks.jsonl"), MODELS_PRINTLOG: at("printlog"), MODELS_MARKS: at("marks") } });
  assert.match(out, /列印 3D 模型\/big dragon\n.*fits/);
  // A copy while the old one is still there is a model of its own, and so is another file under the old name.
  copyFileSync(drop("big dragon.stl"), drop("copy.stl")); paste("dragon.stl", box(9, 9, 9));
  const q = await ready(5);
  assert.equal(named(q, "big dragon.stl").id, m.id);
  for (const n of ["copy.stl", "dragon.stl"]) assert.deepEqual([named(q, n).id === m.id, named(q, n).log], [false, []]);
});
test("which tasks follow: all their models, to one folder", () => {
  const task = (models, more) => ({ id: 1, project: "A", models, hold: {}, ask: [], ...more }), file = (title, stem, ...was) => ({ title, stem, was });
  const go = (t, ...files) => followers([t], files).map(({ project, models, hold, ask }) => [project, models, hold, ask]);
  assert.deepEqual(go(task(["a"]), file("A", "a")), []);
  assert.deepEqual(go(task(["a", "b"]), file("B", "a", ["A", "a"]), file("A", "b")), []); // only one of two went
  assert.deepEqual(go(task(["a", "b"]), file("B", "a", ["A", "a"]), file("B", "c", ["A", "b"])), [["B", ["a", "c"], undefined, undefined]]);
  assert.deepEqual(go(task(["a", "gone"]), file("B", "a", ["A", "a"])), []);
  assert.deepEqual(go(task(["a"]), file("B", "x", ["A", "a"]), file("A", "a")), []); // something else has the name now
  assert.deepEqual(go(task([]), file("B", "a", ["A", "a"]), file("B", "b", ["A", "b"])), [["B", [], undefined, undefined]]); // the folder was renamed
  assert.deepEqual(go(task([]), file("B", "a", ["A", "a"]), file("A", "b")), []);
  assert.deepEqual(go(task(["a"], { hold: { a: "wait" }, ask: [{ id: "x", model: "a" }] }), file("A", "b", ["A", "a"])), [["A", ["b"], { a: "", b: "wait" }, [{ id: "x", model: "b" }]]]);
});
test("when the time is over the file goes, and nothing else in the folder", async () => {
  paste("sub/lid.stl", box(5, 5, 5)); paste("sub/inner/lid.3mf", bambu()); paste("lid.stl", box(5, 5, 6)); paste("lid.3mf", bambu({ sliced: true }));
  const others = ["lid.step", "lid.png", "lid.gcode", "lid.py", "make lid.scad", "sub/lid.txt", "sub/.lid.stl"];
  for (const n of others) paste(n, n.endsWith("py") ? 'export("lid.stl")' : n.endsWith("scad") ? 'name = "lid";' : "mine");
  put("projects/demo/lid.stl", box(5, 5, 7)); put("projects/demo/lid.scad", 'name = "lid";');
  await open({ trashDays: 3 });
  const p = await ready(5), plan = await remove(p.models.find((m) => m.file === "lid.stl" && m.type));
  assert.deepEqual([plan.going.filter((x) => !x.version).map((x) => x.name), plan.shared, plan.loose, plan.empty], [[path.join(NAME, "lid.stl")], [], [], []]);
  const inner = await remove(named(p, "lid.3mf") && p.models.find((m) => m.file === "sub/inner/lid.3mf"));
  assert.deepEqual([inner.going.map((x) => x.name), inner.empty], [[path.join(NAME, "sub", "inner", "lid.3mf")], [path.join(NAME, "sub", "inner")]]);
  await remove(p.models.find((m) => m.file === "sub/lid.stl"));
  await remove(p.models.find((m) => m.file === "lid.3mf"));
  assert.equal((await page()).models.length, 1);
  const q = await later();
  assert.deepEqual([q.models.map((m) => m.title), q.deleted, q.gone.length], [["demo"], [], 4]);
  assert.deepEqual(["lid.stl", "lid.3mf", "sub/lid.stl", "sub/inner", "sub", ""].map(has), [false, false, false, false, true, true]);
  for (const n of others) assert.ok(has(n), n);
  assert.ok(existsSync(at("projects/demo/lid.stl")) && existsSync(at("projects/demo/lid.scad")));
  // The project's own model takes nothing from the drop folder either.
  await remove(q.models[0]); await later();
  for (const n of others) assert.ok(has(n), n);
});
test("the last file goes and the drop folder stays; a file that a design uses stays too", async () => {
  paste("only.stl", box(5, 5, 5));
  await open({ trashDays: 3 });
  const plan = await remove(named(await ready(1), "only.stl"));
  assert.deepEqual(plan.empty, []);
  await later();
  assert.deepEqual([has("only.stl"), has("")], [false, true]);
  paste("used.stl", box(5, 5, 8)); paste("mine.scad", 'import("used.stl");');
  const m = named(await ready(1), "used.stl");
  assert.ok((await planOf(m)).note);
});
test("a file put there again after it was deleted is a new model, and the old entry deletes nothing", async () => {
  paste("a.stl", box(5, 5, 5)); paste("b.stl", box(6, 6, 6));
  await open({ trashDays: 3 });
  const p = await ready(2), a = named(p, "a.stl"), b = named(p, "b.stl");
  await remove(a); await remove(b);
  assert.equal((await page()).models.length, 0);
  paste("a.stl", box(5, 5, 9), 30); // another one under this name
  renameSync(drop("b.stl"), drop("c.stl"));
  const q = await ready(2);
  assert.ok(named(q, "a.stl").id !== a.id && named(q, "c.stl").id !== b.id);
  assert.equal(q.deleted.length, 2);
  await remove(named(q, "a.stl")); // can be deleted as well
  assert.deepEqual([(await page()).models.length, (await page()).deleted.length], [1, 3]);
  assert.equal((await post("/api/deleted", { id: named(q, "a.stl").id, deleted: false })).status, 200);
  await later();
  assert.deepEqual([has("a.stl"), has("c.stl")], [true, true]);
  const back = (await page()).models.map((m) => m.label).sort();
  assert.deepEqual(back, ["a.stl", "c.stl"]);
});
test("a folder that is away deletes nothing, forgets nothing, and is named", async () => {
  paste("a.stl", box(5, 5, 5)); paste("b.stl", box(5, 5, 6));
  await open({ trashDays: 3 });
  const p = await ready(2), b = named(p, "b.stl");
  await remove(named(p, "a.stl"));
  renameSync(drop(), at("away"));
  const gone = await until((x) => !x.models.length);
  assert.equal(gone.drop.folders[0].missing, true);
  await later();
  assert.equal((await page()).deleted.length, 1);
  await s.stop(); renameSync(at("away"), drop()); await open();
  assert.equal(named(await until((x) => x.models.length), "b.stl").id, b.id);
});
test("a folder inside a folder with projects is listed once; one of the roots stays a root", async () => {
  settings({ roots: [{ dir: dir, depth: 1 }], skip: ["layouts"] });
  paste("a.stl", box(5, 5, 5)); put("projects/b.stl", box(5, 5, 6));
  await open();
  assert.deepEqual((await ready(2)).models.map((m) => [m.label, m.source]).sort(), [["a.stl", "自己放的檔案"], ["b", "專案"]]);
  await again({ dropFolders: [at("projects")] });
  assert.equal((await page()).drop, undefined);
  assert.match(s.log(), /already one of the roots/);
});
test("other programs hear what a 3MF can and cannot do", async () => {
  paste("painted.3mf", bambu({ paint: "4" })); paste("bad.3mf", zip({ "a.txt": "x" })); paste("good.3mf", bambu());
  await open();
  await ready(3);
  const ask = (model, more) => takePictures({ model, url: s.url, out: at("shots"), english: true, ...more });
  const r = await ask("painted");
  assert.ok(readFileSync(r.files[0].file).equals(png()));
  assert.match(r.notes.join(), /only the picture.*painted/);
  await assert.rejects(ask("painted.3mf", { views: ["top"] }), /only the picture that is in the file/);
  await assert.rejects(ask("bad.3mf"), /can't be shown.*damaged/);
  await assert.rejects(ask("good", { compare: true }), /earlier versions of a 3MF are not kept/);
  await assert.rejects(ask(drop("good.3mf")), /put it in the page's drop folder/);
});
