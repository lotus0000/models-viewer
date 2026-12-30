// Pictures for the AIs: shot.mjs with a real (hidden) Chrome, and the command around it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { inflateSync } from "node:zlib";
import { findChrome, Problem, similar, takePictures } from "../shot.mjs";
import { box, site } from "./site.mjs";

const AT_ONCE = process.env.CI ? 2 : 4; // Chromes that draw in software on a small computer
const chrome = findChrome();
const skip = !existsSync(chrome) && "Chrome is not installed";
const flipped = (stl) => stl.replace(/(vertex .*\n)(vertex .*\n)(vertex .*\n)/g, "$1$3$2");
// 40 x 30 x 20 mm with a closed room of 30 x 20 x 10 mm inside.
const hollow = box(40, 30, 20) + flipped(box(30, 20, 10, ([x, y, z]) => [x + 5, y + 5, z + 5]));
// A figure of two bars of 20 x 10 x 10 mm in a row; the right one turns on its lower front left edge. GLB: metres, Y up.
function figure() {
  const corners = (at) => [...box(20, 10, 10).matchAll(/vertex (\S+) (\S+) (\S+)/g)].flatMap(([, x, y, z]) => [Number(x) + at, Number(z), -y]).map((mm) => mm / 1000);
  const points = [0, 20].map((at) => new Float32Array(corners(at))), order = new Uint16Array(36).map((_, i) => i), bin = Buffer.concat([...points, order].map((a) => Buffer.from(a.buffer)));
  let json = JSON.stringify({ extras: { joints: { arm: { at: [20, 0, 0], turns: [{ name: "turn", axis: [0, 0, 1], min: 0, max: 90 }] } }, poses: { bent: { turned: { arm: [90] } } } },
    accessors: [0, 1, 2].map((i) => (i < 2 ? { bufferView: i, componentType: 5126, count: 36, type: "VEC3" } : { bufferView: i, componentType: 5123, count: 36, type: "SCALAR" })),
    bufferViews: [[0, 432], [432, 432], [864, 72]].map(([byteOffset, byteLength]) => ({ byteOffset, byteLength })), materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    meshes: ["body", "arm"].map((name, i) => ({ name, extras: { apart: [i * 10, 0, 0], ...(i && { joint: "arm" }) }, primitives: [{ attributes: { POSITION: i }, indices: 2, material: 0 }] })) });
  json += " ".repeat((4 - (json.length % 4)) % 4);
  const word = (...n) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([word(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), Buffer.from(json), word(bin.length, 0x4e4942), bin]);
}
let s, out, port;
const shoot = (model, options = {}) => takePictures({ model, out, url: s.url, ...options });
const refused = (promise, words) => assert.rejects(promise, (e) => { assert.ok(e instanceof Problem, e.stack); assert.match(e.message, words); return true; });

// A small PNG reader: `at(x, y)` gives red, green, blue.
async function picture({ file }) {
  const b = await readFile(file), data = [];
  for (let i = 8; i < b.length; i += 12 + b.readUInt32BE(i)) if (b.toString("latin1", i + 4, i + 8) === "IDAT") data.push(b.subarray(i + 8, i + 8 + b.readUInt32BE(i)));
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20), n = b[25] === 6 ? 4 : 3, row = width * n, raw = inflateSync(Buffer.concat(data)), p = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < row; x++) {
    const left = x < n ? 0 : p[y * row + x - n], up = y ? p[(y - 1) * row + x] : 0, corner = y && x >= n ? p[(y - 1) * row + x - n] : 0, way = left + up - corner;
    const [a, c, d] = [left, up, corner].map((v) => Math.abs(way - v)), near = a <= c && a <= d ? left : c <= d ? up : corner;
    p[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, near][raw[y * (row + 1)]];
  }
  return { width, height, at: (x, y) => [...p.subarray(Math.round(y) * row + Math.round(x) * n).subarray(0, 3)] };
}
const paper = ([r, g, b]) => r > 230 && g > 230 && b > 230, blue = ([r, , b]) => b > r + 40, filled = ([r, , b]) => r > b + 20;

before(async () => {
  s = await site();
  port = new URL(s.url).port;
  out = path.join(s.dir, "out");
  await s.put("projects/demo/hollow.stl", hollow);
  await s.put("projects/demo/open.stl", box(10, 10, 10).replace(/facet[\s\S]*?endfacet\n/, ""));
  await s.put("projects/demo/changing.stl", box(20, 20, 10));
  await s.put("projects/demo/swap.stl", box(20, 20, 10));
  await s.put(`versions/prints/${"a".repeat(64)}.glb`, figure());
  await s.put(`versions/prints/${"a".repeat(64)}.json`, JSON.stringify({ name: "x.3mf", at: 1, title: "手辦", figure: true, series: "Robot", label: "whole", colors: ["#ff0000"] }));
  await s.models();
  await s.put("projects/demo/changing.stl", box(20, 20, 14), 30);
  await s.models();
});
after(() => s?.close());

test("names that look alike are found", () => {
  assert.deepEqual(similar("hallow", ["hollow", "base", "lid"]), ["hollow"]);
  assert.deepEqual(similar("phone stand", ["phonestand_20", "lamp_20"]), ["phonestand_20"]);
});

test("pictures", { skip, concurrency: AT_ONCE }, async (t) => {
  await Promise.all([
    t.test("without options: one sheet with everything, and the numbers", async () => {
      const r = await shoot("hollow"), sheet = await picture(r.files[0]);
      assert.equal(r.files.length, 1);
      assert.equal(path.dirname(r.files[0].file), out);
      assert.deepEqual([sheet.width, r.size, r.low, r.high, r.openEdges], [1600, [40, 30, 20], [0, 0, 0], [40, 30, 20], 0]);
      assert.ok(sheet.height > 600 && sheet.height < 1500);
      assert.ok(Math.abs(r.volume - 18000) < 0.1);
      assert.equal((await shoot("open")).openEdges, 3);
    }),
    t.test("single views are large and differ", async () => {
      const r = await shoot("hollow", { views: ["front", "right", "top", "iso", "front"] }), all = await Promise.all(r.files.map(picture));
      assert.deepEqual(r.files.map((f) => path.basename(f.file)), ["hollow_front.png", "hollow_right.png", "hollow_top.png", "hollow_iso.png"]);
      assert.equal(new Set(await Promise.all(r.files.map((f) => readFile(f.file, "latin1")))).size, 4);
      assert.deepEqual(all.slice(0, 3).map((p) => [p.width, p.height]), [[1448, 858], [1448, 1091], [1381, 1158]]);
      for (const p of all) assert.ok(blue(p.at(p.width / 2, p.height / 2)));
    }),
    t.test("a section shows the room inside a hollow box, and fills the walls", async () => {
      const r = await shoot("hollow", { cuts: [{ axis: "x", at: 20 }, { axis: "z", at: 2 }] }), [x, z] = await Promise.all(r.files.map(picture));
      const wall = (p) => [0, 1, 2, 3, 4, 5].filter((i) => filled(p.at(60 + i * 7, 300))).length; // the hatching is darker, not another colour
      assert.ok(blue(x.at(x.width / 2, x.height / 2)));
      assert.ok(wall(x) >= 5);
      assert.ok(filled(z.at(z.width / 2 + 3, z.height / 2))); // below the room it is solid
    }),
    t.test("--at puts the spot in the middle, at the asked size", async () => {
      // The upper left front corner: only the lower right quarter is model.
      const quarters = (p) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => blue(p.at(p.width / 2 + i * 150, 90 + (p.height - 142) / 2 + j * 150)));
      const [corner] = (await shoot("hollow", { at: [0, 0, 20], radius: 5, views: ["front"] })).files, a = await picture(corner);
      assert.deepEqual(quarters(a), [false, false, false, true]);
      assert.deepEqual([a.width, a.height], [1048, 1158]);
      const middle = 90 + (a.height - 142) / 2;
      assert.ok(paper(a.at(a.width / 2 - 6, middle + 6)) && blue(a.at(a.width / 2 + 6, middle + 6))); // to the pixel, inside the ring
      assert.deepEqual(quarters(await picture((await shoot("hollow", { at: [40, 0, 0], radius: 5, views: ["front"] })).files[0])), [true, false, false, false]);
      const hidden = await shoot("hollow", { at: [20, 25, 10], radius: 5 });
      assert.match(hidden.notes.join(), /擋住/);
      assert.deepEqual((await shoot("hollow", { at: [20, 30, 5] })).notes, []); // the back is seen from behind by itself
    }),
    t.test("a spot that is not on the surface is said, with the distance", async () => {
      const said = async (o) => (await shoot("hollow", o)).notes.join();
      assert.match(await said({ at: [42, 15, 10] }), /外面，離最近的表面 2 mm/);
      assert.match(await said({ at: [43, 34, 10] }), /外面，離最近的表面 5 mm/); // from an edge
      assert.match(await said({ at: [2, 15, 10], views: ["front"] }), /裡面，離最近的表面 2 mm/);
      assert.match(await said({ at: [20, 15, 10], views: ["front"] }), /外面，離最近的表面 5 mm/); // in the closed room
      assert.doesNotMatch(await said({ at: [40, 15, 10] }), /表面/);
      assert.doesNotMatch(await said({ at: [2, 15, 10], cuts: [{ axis: "y", at: 15 }] }), /表面/); // on the cut face
      assert.match(await said({ at: [42, 15, 10], cuts: [{ axis: "y", at: 15 }] }), /離最近的表面 2 mm/);
    }),
    t.test("a file that was replaced a moment ago is shown as it is now", async () => {
      for (const h of [12, 17, 23]) {
        await s.models(); // the page has just looked
        await s.put("projects/demo/fresh.stl", box(20, 20, h), 0);
        const [a, b] = await Promise.all([shoot("fresh"), shoot("fresh", { views: ["front"] })]);
        assert.deepEqual([a.size[2], b.size[2]], [h, h]);
      }
      await s.models();
      await s.put("projects/demo/swap.stl", box(20, 20, 15), 0);
      assert.match((await shoot("swap", { compare: true, views: ["front"] })).notes.join("\n"), /體積 4\.00 → 6\.00/);
    }),
    t.test("an assembly, put together and apart", async () => {
      const r = await shoot("asm-demo"), apart = await shoot("asm-demo", { apart: true, views: ["front"] }), p = await picture(apart.files[0]);
      assert.deepEqual([r.size.map(Math.round), r.parts.map((x) => x.name).sort(), r.openEdges], [[40, 30, 8], ["base", "lid"], 0]);
      assert.deepEqual(apart.size, r.size); // its own size, not the size of the exploded view
      assert.ok(paper(p.at(p.width / 2, 124 + (p.height - 176) / 2))); // air between the parts
    }),
    t.test("a figure, as it is, in a pose and apart", async () => {
      const [plain, bent, apart] = await Promise.all([{}, { pose: "bent" }, { apart: true }].map((o) => shoot("Robot whole", { views: ["top"], ...o }))), wide = async (r) => { const p = await picture(r.files[0]); return p.width / (p.height - 142 + 32); };
      assert.deepEqual([plain.size.map(Math.round), plain.openEdges, plain.parts.map((p) => p.name), Math.round(plain.volume)], [[40, 10, 10], 0, ["body", "arm"], 4000]);
      assert.ok(await wide(plain) > 3 && await wide(bent) < 1.5 && await wide(apart) > await wide(plain));
      await refused(shoot("Robot whole", { pose: "flying" }), /no pose "flying"\. Poses: bent/);
    }),
    t.test("a hidden Chrome makes no copy of itself that could get in the way of the next one", async () => {
      const mains = () => execFileSync("ps", ["-axo", "command"], { encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter((l) => /--user-data-dir=\S*model-shot-work/.test(l) && !l.includes("--type="));
      let found = [], done = false;
      const taking = shoot("hollow").finally(() => { done = true; });
      while (!found.length && !done) { found = mains(); await new Promise((r) => setTimeout(r, 30)); }
      await taking;
      assert.ok(found.length);
      for (const l of found) assert.match(l, /--disable-features=\S*MacAppCodeSignClone/);
    }),
    t.test("against the version before", async () => {
      const r = await shoot("changing", { compare: true, views: ["front"] });
      assert.match(r.notes.join("\n"), /體積 4\.00 → 5\.60/);
      await refused(shoot("base", { compare: true }), /no earlier version/);
    }),
    t.test("what can't be done is said plainly", async () => {
      await refused(shoot("hallow"), /no model "hallow".*Similar: hollow/);
      await refused(shoot("hollow", { views: ["behind"] }), /Views: front, back/);
      await refused(shoot("hollow", { cuts: [{ axis: "x", at: 99 }] }), /spans X 0 to 40/);
      await refused(shoot("hollow", { at: [200, 0, 0], radius: 5 }), /160 mm away.*X 0 to 40/);
      await refused(shoot("hollow", { pose: "走路" }), /no poses/);
      await refused(shoot("hollow", { apart: true }), /one part/);
      await refused(takePictures({ model: "hollow", url: "http://127.0.0.1:9" }), /not running/);
    }),
    t.test("when Chrome loses the graphics card there is an error, not an empty picture", async () => {
      // The same page, but the card gives up at the second view.
      const lose = "\n;{ const { renderer } = window.viewer, real = renderer.setSize; let n = 0; renderer.setSize = function (...a) { if (++n === 2) renderer.getContext().getExtension('WEBGL_lose_context').loseContext(); return real.apply(this, a); }; }";
      const between = createServer(async (q, a) => {
        const r = await fetch(s.url + q.url), body = Buffer.from(await r.arrayBuffer()), app = q.url.startsWith("/app.js");
        a.writeHead(r.status, { "content-type": r.headers.get("content-type") || "" }).end(app ? body + lose : body);
      });
      await new Promise((r) => between.listen(0, "127.0.0.1", r));
      try { await refused(shoot("hollow", { url: `http://127.0.0.1:${between.address().port}`, views: ["front", "right"] }), /lost its connection to the graphics card/); } finally { between.closeAllConnections(); between.close(); }
    }),
  ]);
});

// The command, as an AI runs it, with a temporary folder of its own so that anything left behind shows.
async function command(args, env = {}, during) {
  const tmp = await mkdtemp(path.join(tmpdir(), "models-viewer-cli-"));
  const { FORCE_COLOR, NO_COLOR, ...clean } = process.env; // with both, Node prints a warning
  try {
    const p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "model-tasks.mjs"), "shot", ...args], { env: { ...clean, MODELS_PORT: port, MODEL_TASKS_FILE: path.join(s.dir, "tasks.jsonl"), TMPDIR: tmp, ...env } });
    let said = "", wrong = "";
    p.stdout.on("data", (d) => { said += d; });
    p.stderr.on("data", (d) => { wrong += d; });
    const ended = new Promise((r) => p.once("close", r));
    await during?.(p, tmp);
    const code = await ended, left = (await readdir(tmp)).filter((f) => f.startsWith("model-shot-work"));
    const running = execFileSync("ps", ["-axo", "command"], { encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter((l) => l.includes(tmp));
    return { code, said, wrong, left, running };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}
test("the command", { skip, concurrency: AT_ONCE }, async (t) => {
  const dir = path.join(s.dir, "elsewhere"), file = path.join(dir, "new part.stl"), clean = (r) => assert.deepEqual([r.left, r.running], [[], []]);
  await mkdir(dir);
  await writeFile(file, box(12, 8, 4, ([x, y, z]) => [x - 20, y, z]));
  await writeFile(path.join(dir, "words.stl"), "this is not a model");
  await writeFile(path.join(dir, "notes.txt"), "solid");
  await Promise.all([
    t.test("a file that is not on the page, without the page", async () => {
      const r = await command([file, "--out", path.join(dir, "pictures")], { MODELS_PORT: "9" });
      assert.equal(r.code, 0, r.wrong);
      assert.match(r.said, /12 × 8 × 4 mm（X -20~-8，Y 0~8，Z 0~4）\n體積 0\.38 cm³\n封閉\n圖（全部角度）：.*new_part\.png/);
      assert.deepEqual(await readdir(path.join(dir, "pictures")), ["new_part.png"]);
            clean(r);
    }),
    t.test("positions below zero, and a temporary folder for the pictures", async () => {
      const r = await command([file, "--at", "-20,0,4", "--radius", "3", "--cut", "x=-12.5"]);
      assert.equal(r.code, 0, r.wrong);
      assert.match(r.said, /剖面 x=-12\.5.*model-shot-.*new_part_x-12\.5_at_-20_0_4\.png/);
      clean(r);
    }),
    t.test("the page's model, tasks and files stay as they are", async () => {
      const model = path.join(s.dir, "projects/demo/hollow.stl"), seen = async () => [await readFile(model, "utf8"), (await readdir(path.dirname(model))).sort(), (await readdir(s.dir)).sort(), await (await fetch(s.url + "/api/tasks")).text()];
      const was = await seen(), r = await command(["hollow", "--view", "iso", "--out", path.join(dir, "of the page")]);
      assert.equal(r.code, 0, r.wrong);
      assert.deepEqual(await seen(), was);
      clean(r);
    }),
    t.test("errors are one line, and leave nothing running", async () => {
      await Promise.all([[[path.join(dir, "words.stl")], {}, /^not an STL file.*words\.stl\n$/], [[path.join(dir, "notes.txt")], {}, /^not an STL file/], [[path.join(dir, "none.stl")], {}, /^no such file/],
        [["hollow"], { CHROME: "/nowhere/chrome" }, /^Google Chrome is missing: \/nowhere\/chrome/], [["hallow"], {}, /^no model "hallow"/], [[file, "--cut", "x=500"], {}, /^--cut x=500 misses the model/]].map(async ([args, env, words]) => {
        const r = await command(args, env);
        assert.equal(r.code, 1);
        assert.match(r.wrong, words);
        clean(r);
      }));
    }),
    t.test("a Chrome that ends while it starts is started once more on a Mac, and then it is said why", async () => {
      const fake = path.join(dir, "chrome"), count = path.join(dir, "starts"), mac = process.platform === "darwin";
      const ends = async (times) => { await rm(count, { force: true }); await writeFile(fake, `#!/bin/sh\necho x >> "${count}"\n[ $(wc -l < "${count}") -gt ${times} ] || { echo "its last words" >&2; kill -ABRT $$; }\nexec "${chrome}" "$@"\n`, { mode: 0o755 }); return command([file, "--view", "iso"], { CHROME: fake }); };
      const once = await ends(1);
      assert.equal(once.code, mac ? 0 : 1, once.wrong);
      clean(once);
      const always = await ends(9);
      assert.equal(always.code, 1);
      assert.match(always.wrong, /^Google Chrome did not start: it was ended by SIGABRT\. its last words\n$/);
      assert.equal((await readFile(count, "utf8")).length, mac ? 4 : 2);
      clean(always);
    }),
    t.test("a Chrome that macOS refuses while it is updated is started again when that is over", async () => {
      const fake = path.join(dir, "chrome in an update"), first = path.join(dir, "first start"), mac = process.platform === "darwin"; // refused for one to two seconds
      await writeFile(fake, `#!/bin/sh\n[ -e "${first}" ] || date +%s > "${first}"\n[ $(($(date +%s) - $(cat "${first}"))) -ge 2 ] || kill -KILL $$\nexec "${chrome}" "$@"\n`, { mode: 0o755 });
      const r = await command([file, "--view", "iso"], { CHROME: fake });
      assert.equal(r.code, mac ? 0 : 1, r.wrong);
      if (!mac) assert.match(r.wrong, /^Google Chrome did not start: it was ended by SIGKILL\n$/);
      clean(r);
      // One that is refused every time: the message says what it may be, and that only on a Mac.
      await writeFile(fake, "#!/bin/sh\nkill -KILL $$\n", { mode: 0o755 });
      const never = await command([file, "--view", "iso"], { CHROME: fake });
      assert.equal(never.code, 1);
      assert.equal(never.wrong, `Google Chrome did not start: it was ended by SIGKILL${mac ? ". Chrome may be updating itself; if so, it works again in a minute" : ""}\n`);
      clean(never);
    }),
    t.test("a Chrome that ends after its first answers is noticed at once", async () => {
      // It answers everything, never has a page, and ends.
      const talks = path.join(dir, "answers.mjs"), fake = path.join(dir, "chrome without a page");
      await writeFile(talks, `import { writeSync } from "node:fs";
        import { Socket } from "node:net";
        let text = "";
        new Socket({ fd: 3 }).on("data", (d) => {
          text += d;
          for (let i; (i = text.indexOf("\\0")) >= 0; text = text.slice(i + 1)) writeSync(4, JSON.stringify({ id: JSON.parse(text.slice(0, i)).id, result: { browserContextIds: [], targetInfos: [] } }) + "\\0");
          setTimeout(() => process.exit(7), 700);
        });`);
      await writeFile(fake, `#!/bin/sh\nexec "${process.execPath}" "${talks}" "$@"\n`, { mode: 0o755 });
      const started = Date.now(), r = await command([file], { CHROME: fake });
      assert.match(r.wrong, /^Google Chrome did not start: it ended with code 7\n$/);
      assert.ok(Date.now() - started < 30000);
      clean(r);
    }),
    t.test("a helper of Chrome that outlives it is ended too", async () => {
      const fake = path.join(dir, "chrome with a slow helper");
      await writeFile(fake, `#!/bin/sh\nsh -c 'sleep 30; :' helper "$@" 3<&- 4>&- > /dev/null 2>&1 &\nexec "${chrome}" "$@"\n`, { mode: 0o755 });
      const r = await command([file, "--view", "iso"], { CHROME: fake });
      assert.equal(r.code, 0, r.wrong);
      clean(r);
    }),
    t.test("a Chrome that can't draw says so, and at once", async () => {
      const fake = path.join(dir, "chrome without WebGL");
      await writeFile(fake, `#!/bin/sh\nexec "${chrome}" "$@" --disable-3d-apis\n`, { mode: 0o755 });
      const started = Date.now(), r = await command([file], { CHROME: fake });
      assert.equal(r.code, 1);
      assert.match(r.wrong, /^Chrome can't draw 3D on this computer.*\n$/);
      assert.ok(Date.now() - started < 50000); // it does not wait for the page until the limit
      clean(r);
    }),
    t.test("Ctrl-C at any moment leaves nothing behind", async () => {
      await Promise.all([[file, 0], [file, 150], [file, 400], ["hollow", 0], ["hollow", 200]].map(async ([model, wait]) => {
        let stopped;
        const r = await command([model], {}, async (p, tmp) => {
          for (let i = 0; i < 500 && !(await readdir(tmp)).length; i++) await new Promise((ok) => setTimeout(ok, 10));
          await new Promise((ok) => setTimeout(ok, wait));
          stopped = Date.now();
          p.kill("SIGINT");
        });
        assert.equal(r.code, 130, r.said + r.wrong);
        assert.ok(Date.now() - stopped < 12000);
        clean(r);
      }));
    }),
  ]);
});
