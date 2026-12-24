import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { get } from "node:http";
import { after, before, test } from "node:test";
import { block, box, design, nextScan, site } from "./site.mjs";
import { pack } from "../mesh.mjs";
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

  await nextScan();
  await s.put("projects/demo/design.scad", design(9), 30);
  const moved = (await lid()).parts.lid[0].at;
  assert.equal(moved[2] - at[2], 4);

  await nextScan();
  await s.put("projects/demo/design.scad", "this is not a design", 20);
  l = await lid();
  assert.match(l.problem, /上次的位置/);
  assert.deepEqual(l.parts.lid[0].at, moved);
  assert.equal((await raw("/api/models")).status, 200);

  await nextScan();
  await s.put("projects/demo/design.scad", design(5), 10);
  assert.equal((await lid()).problem, undefined);
});
test("a changed model gets a new version and the old one stays available", async () => {
  const old = await base();
  await nextScan();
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
  await nextScan();
  await s.put("projects/demo/block.scad", block.replace("tall = 10", "tall = 14"), 20);
  const now = await get();
  assert.equal(now.tune.controls[0].value, 14);
  assert.notEqual(now.tune.design, m.tune.design);
});
