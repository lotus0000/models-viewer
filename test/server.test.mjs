import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { rm, readdir } from "node:fs/promises";
import { get } from "node:http";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { block, box, design, site, sliced } from "./site.mjs";
import { pack } from "../mesh.mjs";
import { serve } from "../serve.mjs";
import { volume } from "../tune.mjs";

let s;
before(async () => { s = await site(); });
after(() => s.close());
const raw = (url, headers = {}) => new Promise((ok, no) => get(s.url + url, { headers }, (r) => { const b = []; r.on("data", (d) => b.push(d)).on("end", () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(b) })); }).on("error", no));
const post = (url, body, headers = {}) => fetch(s.url + url, { method: "POST", headers: { "content-type": "application/json", origin: s.url, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const base = async () => (await s.models()).models.find((m) => m.stem === "base");

test("the page points at files by content, and they may be kept for good", async () => {
  const page = await raw("/"), links = [...page.body.toString().matchAll(/"(\/(?:three|app)\.js\?v=[0-9a-f]{16})"/g)].map((m) => m[1]);
  assert.match(page.headers["cache-control"], /no-cache/);
  assert.equal(new Set(links).size, 2);
  for (const l of links) assert.match((await raw(l)).headers["cache-control"], /immutable/);
  assert.match((await raw("/app.js?v=0000000000000000")).headers["cache-control"], /no-cache/);
  assert.match((await raw("/app.js")).body.toString(), /from "\/three\.js\?v=[0-9a-f]{16}"/);
});
test("folders named in the settings are left out, wherever they are", async () => {
  for (const f of ["left out/a.stl", "demo/left out/deep/b.stl", "left out too/c.stl"]) await s.put(`projects/${f}`, box(5, 5, 5));
  const { models } = await s.models();
  assert.deepEqual(["a", "b", "c"].filter((n) => models.some((m) => m.stem === n)), ["c"]);
  await rm(`${s.dir}/projects/left out too`, { recursive: true });
});
test("without names.json, as in the npm package, the models are listed all the same", async () => {
  const bare = await serve(s.dir, { MODELS_NAMES: `${s.dir}/no names.json`, MODELS_VERSIONS: `${s.dir}/versions of its own`, MODELS_QUICK: "1" });
  try {
    const r = await fetch(bare.url + "/api/models?now");
    assert.equal(r.status, 200, bare.log());
    assert.ok((await r.json()).models.some((m) => m.stem === "base"));
  } finally { await bare.stop(); await rm(`${s.dir}/versions of its own`, { recursive: true, force: true }); }
});
test("text is compressed, and unchanged text is not sent again", async () => {
  for (const url of ["/", "/api/models", "/api/tasks"]) {
    const br = await raw(url, { "accept-encoding": "gzip, br" }), gz = await raw(url, { "accept-encoding": "gzip" });
    assert.equal(br.headers["content-encoding"], "br", url);
    assert.equal(gz.headers["content-encoding"], "gzip", url);
    assert.equal((await raw(url, { "if-none-match": br.headers.etag })).status, 304, url);
  }
});
test("a mesh is small, permanent, and the same in every encoding", async () => {
  const m = await base(), bodies = await Promise.all(["br", "gzip", undefined].map(async (e) => {
    const r = await fetch(`${s.url}/api/mesh/${m.v}`, { headers: { "accept-encoding": e || "identity" } });
    assert.match(r.headers.get("cache-control"), /immutable/);
    return Buffer.from(await r.arrayBuffer());
  }));
  assert.ok(bodies[0].equals(bodies[1]) && bodies[0].equals(bodies[2]));
  assert.equal(bodies[0].readUInt32LE(4), 12);
  assert.equal(await (await fetch(`${s.url}/api/model/${m.id}?download`)).text(), box(40, 30, 5));
});
test("odd addresses are refused and do not stop the server", async () => {
  for (const url of ["/server.mjs", "/config.json", "/..%2fconfig.json", "/__proto__", "/constructor", "/api/mesh/" + "0".repeat(32), "/api/model/0000000000000000", "/api/photo/" + "0".repeat(32) + ".jpg"]) assert.equal((await raw(url)).status, 404, url);
  assert.equal((await raw("/", { host: "evil.example" })).status, 403);
  assert.equal((await fetch(s.url + "/", { method: "DELETE" })).status, 405);
  assert.equal((await raw("/")).status, 200);
});
test("assembly places follow the design file", async () => {
  const lid = async () => (await s.models()).layouts[0];
  let l = await lid();
  assert.equal(l.problem, undefined);
  assert.deepEqual(l.parts.base[0].at, [0, 0, 0]);
  // Undo the printing turn: the corner of the printed STL at (1, 2, 3) lands on the base.
  const { at, rot, apart } = l.parts.lid[0], p = [1, 2, 3];
  assert.deepEqual([0, 1, 2].map((r) => at[r] + p.reduce((n, v, k) => n + rot[r * 3 + k] * v, 0)), [0, 0, 5]);
  assert.deepEqual(apart, [0, 0, 20]);

  await s.put("projects/demo/design.scad", design(9), 30);
  const moved = (await lid()).parts.lid[0].at;
  assert.equal(moved[2] - at[2], 4);

  await s.put("projects/demo/design.scad", "this is not a design", 20);
  l = await lid();
  assert.match(l.problem, /上次的位置/);
  assert.deepEqual(l.parts.lid[0].at, moved);
  assert.equal((await raw("/api/models")).status, 200);

  await s.put("projects/demo/design.scad", design(5), 10);
  assert.equal((await lid()).problem, undefined);
});
test("a changed model gets a new version and the old one stays available", async () => {
  const old = await base();
  await s.put("projects/demo/base.stl", box(40, 30, 6), 15);
  const now = await base();
  assert.notEqual(now.v, old.v);
  assert.deepEqual(now.versions.map((v) => v.id), [old.v]);
  assert.equal((await fetch(`${s.url}/api/mesh/${old.v}`)).status, 200);
});
test("only this page may write, and bad input is refused", async () => {
  const m = await base(), url = "/api/prints/" + m.id;
  assert.equal((await post(url, { result: "good" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/tasks", { title: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(url, { result: "good" }, { "content-type": "text/plain" })).status, 403);
  assert.equal((await post(url, { result: "great" })).status, 400);
  assert.equal((await post(url, "{")).status, 400);
  assert.equal((await post(url, { result: "good", photos: ["bm90IGEgcGhvdG8="] })).status, 400);
  assert.equal((await post("/api/prints/0000000000000000", { result: "good" })).status, 404);
  assert.equal((await post("/api/tasks", { title: " " })).status, 400);
  const none = await post("/api/tasks/9999", { text: "x" });
  assert.equal(none.status, 400);
  assert.match(await none.text(), /找不到這個任務/);
});
test("print records and tasks are saved, and a record can be deleted", async () => {
  const m = await base(), url = "/api/prints/" + m.id, photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]);
  assert.equal((await post(url, { result: "adjust", text: "太緊", photos: [photo.toString("base64")] })).status, 200);
  const [e] = (await base()).log;
  assert.equal(e.text, "太緊");
  assert.equal((await fetch(`${s.url}/api/photo/${e.photos[0]}.jpg`)).status, 200);
  assert.equal((await post(`${url}/${e.id}/delete`, {})).status, 200);
  assert.equal((await base()).log.length, 0);
  assert.equal((await fetch(`${s.url}/api/photo/${e.photos[0]}.jpg`)).status, 404);
  assert.equal((await post("/api/tasks", { title: "測試任務", project: "demo" })).status, 200);
  assert.equal((await (await fetch(s.url + "/api/tasks")).json()).at(-1).title, "測試任務");
});
test("a task can ask for sizes, and says in plain words what to do", async () => {
  const ask = JSON.stringify([{ id: "pad", label: "pad height", unit: "mm", model: "base" }, { id: "back", label: "back board", options: ["yes", "no"] }]);
  const id = s.tasks("add", "Measure", "--by=Tester", "--next=Measure two things", `--ask=${ask}`).match(/task (\d+)/)[1], task = async () => (await (await fetch(s.url + "/api/tasks")).json()).find((x) => x.id === Number(id));
  assert.throws(() => s.tasks("log", id, "--by=Tester", "--type=note", "--text=x", '--ask=[{"id":"a","label":"b"}]'));
  const send = async (answers) => { const r = await post("/api/tasks/" + id, { answers }); return [r.status, await r.text()]; };
  for (const bad of ["0", "-3", "1e3", "abc", "12345"]) assert.match((await send({ pad: bad })).join(), /^400,「pad height」要填/);
  assert.equal((await send({ back: "maybe" }))[0], 400);
  assert.equal((await send({ __proto__: "1", other: "3" }))[0], 400);
  assert.equal((await send({ pad: "15,5" }))[0], 200);
  assert.equal((await send({ pad: "15.5" }))[0], 400); // nothing new
  assert.deepEqual((await task()).answers, { pad: 15.5 });
  assert.equal((await send({ back: "yes" }))[0], 200);
  assert.match(s.tasks("list"), /要主人做：Measure two things\n {3}量到 pad｜pad height：15.5 mm（base）\n {3}量到 back｜back board：yes\n/);
  assert.equal((await send({ pad: "" }))[0], 200);
  assert.deepEqual((await task()).answers, { back: "yes" });
  assert.match(s.tasks("list"), /還沒量 pad｜pad height（base）/);
  // A new status needs a new next step.
  s.tasks("log", id, "--by=Tester", "--type=change", "--text=done", "--status=review");
  assert.equal((await task()).next, "");
});
test("marks are saved with their pictures as a task the AIs can read", async () => {
  const m = await base(), shot = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString("base64");
  const view = { eye: [50, -60, 40], target: [0, 0, 0], aspect: 1.5, apart: false, cut: { axis: 2, at: 0.5, flip: false } };
  const mark = { id: m.id, v: m.v, piece: 0, at: [10, 12.5, 5], normal: [0, 0, 1], thick: 5, inside: false, line: null, shot: 0, view };
  const good = { open: m.id, text: "1 太薄\n2 要加圓角", marks: [mark, { ...mark, line: [[1, 2, 5], [8, 2, 5], [8, 9, 5]], shot: 1, view: { ...mark.view, own: { turned: { arm: [10, -5] }, other: "x" } } }], shots: [shot, shot] };
  assert.equal((await post("/api/marks", good, { origin: "https://evil.example" })).status, 403);
  for (const bad of [{ text: " " }, { marks: [] }, { marks: Array(13).fill(mark) }, { shots: ["bm90IGEgcGhvdG8="] }, { marks: [{ ...mark, id: "0".repeat(16) }] }, { marks: [{ ...mark, id: "__proto__" }] }, { marks: [null] },
    { marks: [{ ...mark, at: [1, 2] }] }, { marks: [{ ...mark, at: [1, 2, "3"] }] }, { marks: [{ ...mark, shot: 2 }] }, { marks: [{ ...mark, view: null }] }, ...[{ turned: { arm: ["1"] } }, { turned: { arm: [1, 2, 3, 4] } }, { turned: { ["x".repeat(41)]: [1] } }, { turned: { arm: 5 } }, { body: [1, 2] }].map((own) => ({ marks: [{ ...mark, view: { ...mark.view, own } }] })), { marks: [{ ...mark, line: [[1]] }] }, { marks: [{ ...mark, v: "../x" }] }]) {
    assert.equal((await post("/api/marks", { ...good, shots: [shot], ...bad })).status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(await readdir(s.dir + "/marks").catch(() => []), []); // nothing refused is kept
  const r = await post("/api/marks", good), { task } = await r.json();
  assert.equal(r.status, 200);
  const t = (await (await fetch(s.url + "/api/tasks")).json()).find((x) => x.id === task), id = t.log[0].marks;
  assert.deepEqual([t.title, t.project, t.models, t.status], ["1 太薄", "demo", ["base"], "todo"]);
  assert.equal((await fetch(`${s.url}/api/marks/${id}-2.jpg`)).headers.get("content-type"), "image/jpeg");
  assert.equal((await fetch(`${s.url}/api/marks/${id}-3.jpg`)).status, 404);
  const kept = (await (await fetch(`${s.url}/api/marks/${id}.json`)).json()).marks;
  assert.equal(kept[1].line.length, 3);
  assert.deepEqual([kept[0].view.own, kept[1].view.own], [undefined, { turned: { arm: [10, -5] } }]); // a figure turned by hand
  const tool = (...a) => execFileSync(process.execPath, [fileURLToPath(new URL("../model-tasks.mjs", import.meta.url)), ...a], { encoding: "utf8", env: { ...process.env, MODEL_TASKS_FILE: s.dir + "/tasks.jsonl", MODELS_MARKS: s.dir + "/marks", MODELS_PRINTLOG: s.dir + "/printlog" } });
  const said = tool("show", String(task));
  assert.match(said, /1\. base \(10, 12\.5, 5\)，表面朝 \+Z，這裡厚 5，圖 1/);
  assert.match(said, /2\. base 畫線圈出 X 1~8、Y 2~9、Z 5~5/);
  assert.ok(said.includes(`圖 2: ${s.dir}/marks/${id}-2.jpg`));
  assert.match(tool("list"), /有 2 個標記/);
});
test("one broken sliced file does not hide the prints after it", async () => {
  for (const [sha, label] of [["1", "first"], ["2", "second"]]) for (const [end, body] of [[".3mf", "x"], [".png", "x"], [".json", JSON.stringify({ name: "g.3mf", at: 1, label, colors: [] })], [".gcode.3mf", label === "first" ? "broken" : sliced()]])
    await s.put(`versions/prints/${sha.repeat(64)}${end}`, body);
  const found = (await s.models()).models.filter((m) => /^(first|second)$/.test(m.label)).sort((a, b) => (a.label < b.label ? -1 : 1));
  assert.deepEqual(found.map((m) => [m.label, m.slices.map((x) => x.seconds)]), [["first", []], ["second", [3600]]]);
});
test("a sliced file says how many grams of each colour it uses", async () => {
  const line = (type, color, grams) => `<filament id="1" tray_info_idx="X" type="${type}" color="${color}" used_m="1" used_g="${grams}" volume_type="Standard"/>`;
  const plate = (weight, ...lines) => `<metadata key="prediction" value="60"/><metadata key="weight" value="${weight}"/><object identify_id="1"/>${lines.join("")}`;
  const files = {
    several: [plate(30.31, line("PLA", "#00ae42", "10.10"), line("PLA", "#FFFFFFFF", "20.2"), line("PLA", "#000000", "0.00")), plate(8.7, line("PLA", "#00AE42", "0.2"), line("TPU", "#00AE42", "8.5"))],
    none: [plate(12.5)],
    partly: [plate(5, line("PLA", "#00AE42", "5")), plate(7)],
    odd: [plate(5, line("PLA", "green", "2"), line("PLA", "#00AE42", "3"))],
    empty: [plate(5, line("PLA", "#00AE42", "5")), plate(0)],
  };
  for (const [name, plates] of Object.entries(files)) { await s.put(`projects/grams/${name}.stl`, box(5, 5, 5)); await s.put(`projects/grams/${name}_a.gcode.3mf`, sliced({}, plates)); }
  const found = Object.fromEntries((await s.models()).models.filter((m) => m.stem in files).map((m) => [m.stem, m.slices[0]]));
  assert.deepEqual(found.several.filaments, [{ type: "PLA", color: "#00AE42", grams: 10.3 }, { type: "PLA", color: "#FFFFFF", grams: 20.2 }, { type: "TPU", color: "#00AE42", grams: 8.5 }]);
  assert.deepEqual(found.empty.filaments, [{ type: "PLA", color: "#00AE42", grams: 5 }]);
  // Better no numbers than only some of them.
  for (const name of ["none", "partly", "odd"]) assert.deepEqual([found[name].seconds > 0, "filaments" in found[name]], [true, false], name);
});
test("a sliced file with something unreadable gives no grams at all", async () => {
  const good = '<metadata key="prediction" value="60"/><metadata key="weight" value="5"/><object identify_id="1"/><filament id="1" type="PLA" color="#00AE42" used_g="5"/>';
  const bare = (weight) => `<metadata key="prediction" value="60"/>${weight}<object identify_id="2"/>`, line = (used) => bare('<metadata key="weight" value="5"/>') + `<filament id="2" type="PLA" color="#000000" ${used}/>`;
  const second = {
    comma: line('used_g="45,49"'), letters: line('used_g="5abc"'), nan: line('used_g="nan"'), minus: line('used_g="-5"'), nothing: line('used_g=""'), missing: line('used_m="1"'), quotes: line("used_g='5'"),
    turned: bare('<metadata value="12.5" key="weight"/>'), weightquotes: bare("<metadata key='weight' value='12.5'/>"), weightcomma: bare('<metadata key="weight" value="12,5"/>'), noweight: bare(""),
    zero: bare('<metadata key="weight" value="0.00"/>'), // read, and nothing is printed: the only one that may be passed over
  };
  for (const [name, plate] of Object.entries(second)) { await s.put(`projects/unreadable/${name}.stl`, box(5, 5, 5)); await s.put(`projects/unreadable/${name}_a.gcode.3mf`, sliced({}, [good, plate])); }
  const found = (await s.models()).models.filter((m) => m.stem in second);
  assert.deepEqual(Object.fromEntries(found.map((m) => [m.stem, [m.slices[0].seconds, m.slices[0].filaments]])),
    Object.fromEntries(Object.keys(second).map((name) => [name, [120, name === "zero" ? [{ type: "PLA", color: "#00AE42", grams: 5 }] : undefined]])));
});
test("a figure whose plates have an odd shape does no harm", async () => {
  const filaments = [{ type: "PLA", color: "#00AE42", grams: 5 }], odd = { word: "x", object: { name: "a", filaments }, list: [null, { name: "a", seconds: 60, filaments: filaments[0] }, { name: "b", seconds: 60, filaments }] };
  for (const [i, label] of Object.keys(odd).entries()) for (const [end, body] of [[".3mf", "x"], [".png", "x"], [".json", JSON.stringify({ name: "o.3mf", at: 1, title: "手辦", figure: true, label, colors: [], plates: odd[label] })]])
    await s.put(`versions/prints/${String(i + 4).repeat(64)}${end}`, body);
  assert.equal((await raw("/api/models?now")).status, 200);
  const found = (await s.models()).models.filter((m) => m.figure && m.label in odd);
  assert.deepEqual(Object.fromEntries(found.map((m) => [m.label, m.plates])), { word: undefined, object: undefined, list: [{}, { name: "a", seconds: 60 }, { name: "b", seconds: 60, filaments }] });
});
test("the plates of a figure say how many grams of each colour they use", async () => {
  const good = { type: "PLA", color: "#00ae42", grams: 1.004 }, base = "versions/prints/" + "3".repeat(64);
  const lists = [[good, { ...good, grams: 2 }, { type: "TPU", color: "#8A9097FF", grams: 3.5 }], undefined, [], "PLA", [null], [good, { ...good, color: "red" }], [{ ...good, color: ["#00AE42"] }], [{ ...good, grams: "5" }], [{ ...good, grams: -1 }], [{ ...good, type: "" }]];
  await s.put(base + ".3mf", "x"); await s.put(base + ".png", "x");
  await s.put(base + ".json", JSON.stringify({ name: "f.3mf", at: 1, title: "手辦", figure: true, label: "grams", colors: [], plates: lists.map((filaments, i) => ({ name: `p${i}`, seconds: 60, filaments })) }));
  const { plates } = (await s.models()).models.find((m) => m.label === "grams");
  assert.deepEqual(plates, lists.map((_, i) => ({ name: `p${i}`, seconds: 60, ...(i === 0 && { filaments: [{ type: "PLA", color: "#00AE42", grams: 3 }, { type: "TPU", color: "#8A9097", grams: 3.5 }] }) })));
});
test("model-tasks knows the folders of the page it writes for", async () => {
  const add = async (rel, names, env = {}) => {
    if (names !== null) await s.put(`${rel}/names.json`, names); else await s.put(`${rel}/keep`, "");
    const { MODELS_NAMES, ...clean } = process.env;
    return spawnSync(process.execPath, [fileURLToPath(new URL("../model-tasks.mjs", import.meta.url)), "add", "wider", "--by", "Test", "--project", "Phone stand"], { encoding: "utf8", env: { ...clean, MODEL_TASKS_FILE: `${s.dir}/${rel}/tasks.jsonl`, ...env } });
  };
  const quiet = (r) => { assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stderr, /warning/); };
  for (const [i, names] of [null, "", "[]", '[{"title":"Phone stand"}]'].entries()) quiet(await add(`names${i}`, names));
  const other = await add("names4", '[{"title":"Vase"}]');
  assert.match(other.stderr, /warning.*Folders: Vase/);
  quiet(await add("names4", null, { MODELS_NAMES: `${s.dir}/names3/names.json` }));
});
test("sizes can be tried without changing the project", async () => {
  const get = async () => (await s.models()).models.find((m) => m.stem === "block");
  const m = await get(), url = (q, form = "stl") => `/api/tune/${m.id}.${form}?${q}`, before = await readdir(s.dir + "/projects/demo");
  assert.deepEqual(m.tune.controls.map((c) => [c.id, c.value]), [["tall", 10], ["hole", 0]]);
  assert.equal((await base()).tune, undefined);
  const stl = await raw(url("tall=12.5&hole=0"));
  assert.equal(stl.status, 200);
  assert.match(stl.headers["content-disposition"], /block_tall12\.5_hole0\.stl/);
  assert.ok(Math.abs(volume(pack(stl.body)) - 20 * 20 * 12.5) < 0.1);
  const mesh = await fetch(s.url + url("tall=12.5&hole=0", "mesh"));
  assert.ok(Buffer.from(await mesh.arrayBuffer()).equals(pack(stl.body)));
  for (const q of ["", "tall=12.5", "tall=4&hole=0", "tall=201&hole=0", "tall=12.3&hole=0", "tall=1e1&hole=0", "tall=10;cube(9)&hole=0", "tall=-5&hole=0", "tall=NaN&hole=0"]) assert.equal((await raw(url(q))).status, 400, q);
  for (const [q, why] of [["tall=195&hole=0", /限制/], ["tall=185&hole=0", /超出印表機/], ["tall=10&hole=10", /壁太薄/], ["tall=10&hole=13", /斷成幾塊/]]) {
    const r = await raw(url(q));
    assert.equal(r.status, 422, q);
    assert.match(r.body.toString(), why);
  }
  assert.equal((await raw(`/api/tune/${(await base()).id}.stl?tall=10&hole=0`)).status, 404);
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => raw(url(`tall=${20 + i}&hole=0`))));
  assert.deepEqual([...new Set(many.map((r) => r.status))].sort(), [200, 429]);
  assert.equal((await raw(url("tall=11&hole=0"))).status, 200);
  assert.deepEqual(await readdir(s.dir + "/projects/demo"), before);
  await s.put("projects/demo/block.scad", block.replace("tall = 10", "tall = 14"), 20);
  const now = await get();
  assert.equal(now.tune.controls[0].value, 14);
  assert.notEqual(now.tune.design, m.tune.design);
});
