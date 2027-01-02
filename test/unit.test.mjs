import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildSync } from "esbuild";
import { readLayout } from "../layouts.mjs";
import { pack, wholeStl } from "../mesh.mjs";
import { area, split, volume } from "../public/compare.js";
import { bend, crossing, ends, follow, gather, meant, places, put, settle, shift, within } from "../public/twist.js";
import { unzip } from "../zip.mjs";
import { findChrome } from "../shot.mjs";
import { box, sliced } from "./site.mjs";

const HERE = path.join(import.meta.dirname, "..");
function unpack(b) {
  const own = Uint8Array.from(b).buffer, [count, triangles] = new Uint32Array(own, 0, 2);
  const points = new Float32Array(own, 8, count * 3), order = new Uint16Array(own, 8 + count * 12);
  return { count, triangles, positions: Float32Array.from([...order].flatMap((i) => [...points.subarray(i * 3, i * 3 + 3)])) };
}
function binary(ascii) {
  const p = [...ascii.matchAll(/vertex (\S+) (\S+) (\S+)/g)].flatMap((m) => m.slice(1).map(Number)), b = Buffer.alloc(84 + (p.length / 9) * 50);
  b.writeUInt32LE(p.length / 9, 80);
  p.forEach((v, i) => b.writeFloatLE(v, 84 + Math.floor(i / 9) * 50 + 12 + (i % 9) * 4));
  return b;
}
test("a packed model keeps every triangle, from text and binary STL alike", () => {
  const text = Buffer.from(box(10, 20, 30)), a = pack(text), m = unpack(a);
  assert.equal(m.count, 8);
  assert.equal(m.triangles, 12);
  assert.equal(volume(m.positions), 6000);
  assert.deepEqual(pack(binary(box(10, 20, 30))), a);
});
test("broken or unfinished STL files are refused", () => {
  assert.throws(() => pack(Buffer.from("solid x\nendsolid x\n")));
  assert.equal(wholeStl(Buffer.from(box(1, 1, 1))), true);
  assert.equal(wholeStl(Buffer.from(box(1, 1, 1).slice(0, -30))), false);
  assert.equal(wholeStl(binary(box(1, 1, 1)).subarray(0, 200)), false);
});
test("comparing versions finds only what changed", () => {
  const a = unpack(pack(Buffer.from(box(10, 10, 10)))).positions, b = unpack(pack(Buffer.from(box(10, 10, 12)))).positions;
  assert.equal(split(a, a, 2).changed.length, 0);
  const grown = area(split(b, a, 0.5).changed); // the new top (100) and four 2 mm strips (80)
  assert.ok(Math.abs(grown - 180) < 12, `changed area ${grown}`);
});
test("a zip that claims impossible sizes is refused before any memory is taken", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "models-viewer-zip-")), file = path.join(dir, "a.3mf"), name = "Metadata/slice_info.config";
  try {
    await writeFile(file, sliced());
    assert.match(String(await unzip(file, name)), /prediction/);
    for (const claim of [{ part: 0xfffffff0 }, { part: 4e8 }, { list: 0xfffffff0 }, { list: 4e8 }, { at: 0xfffffff0 }, { listAt: 0xfffffff0 }, { part: 100000 }]) {
      await writeFile(file, sliced(claim));
      await assert.rejects(unzip(file, name), /sizes in the zip/, JSON.stringify(claim));
    }
    await writeFile(file, Buffer.concat([Buffer.alloc(25e6), sliced({ part: 24e6, at: 0 })])); // the file is that long, the part is too much
    await assert.rejects(unzip(file, name));
    await writeFile(file, sliced().subarray(0, 60));
    await assert.rejects(unzip(file, name), /not a zip/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test("public/three.js is up to date with three-entry.js", () => {
  const { outputFiles: [out] } = buildSync({ absWorkingDir: HERE, entryPoints: ["three-entry.js"], bundle: true, format: "esm", minify: true, legalComments: "inline", write: false });
  assert.ok(Buffer.from(out.contents).equals(readFileSync(path.join(HERE, "public/three.js"))), "run: npm run bundle");
});

// On the owner's computer the real designs are checked too: a renamed part shows up here.
const config = path.join(HERE, "config.json"), root = existsSync(config) && JSON.parse(readFileSync(config, "utf8")).roots.find((r) => r.depth === 1)?.dir;
const real = root && existsSync(path.join(root, "gaming-drawer-organizer/main.scad"));
test("the real designs give usable layouts", { skip: !real && "projects not on this computer" }, async () => {
  for (const plan of JSON.parse(readFileSync(path.join(HERE, "layouts/layouts.json"), "utf8"))) {
    const { parts, unknown } = await readLayout(plan, { openscad: JSON.parse(readFileSync(config, "utf8")).openscad || "/opt/homebrew/bin/openscad", dir: path.join(HERE, "layouts"), root });
    assert.equal(unknown, 0, plan.title);
    assert.deepEqual(Object.keys(parts).sort(), Object.keys(plan.parts).sort(), plan.title);
  }
});

test("every Chinese text on the page and from the server has English", async () => {
  const { words, server } = await import("../public/en.js");
  const read = (f) => readFileSync(path.join(HERE, f), "utf8"), zh = /[\u4e00-\u9fff]/;
  const code = (f) => read(f).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n").replace(/\/\*.*?\*\//g, "").replace(/(\s)\/\/ .*$/gm, "$1");
  const missing = [];
  // The page: all of it goes through t(), and t() knows it.
  for (const f of ["public/app.js", "public/settings.js"]) {
    const text = code(f);
    for (const [, key] of text.matchAll(/\bt\("([^"]+)"/g)) if (!Object.hasOwn(words, key)) missing.push(`${f}: ${key}`);
    for (const [, name] of (text.match(/^const COLORS = .*$/m)?.[0] || "").matchAll(/\["([^"#]+)"/g)) if (!words[name]) missing.push(name);
    for (const l of text.replace(/^const COLORS = .*$/m, "").replace(/\bt\("[^"]+"/g, "").split("\n")) if (zh.test(l.replace('"專案"', "").replace('"繁體中文"', ""))) missing.push(`${f}, not in t(): ${l.trim().slice(0, 100)}`);
  }
  const html = read("public/index.html").replace(/<style>[^]*<\/style>/, "");
  for (const [, a, b] of html.matchAll(/>([^<>]+)<|(?:title|aria-label|placeholder)="([^"]+)"/g)) { const k = (a ?? b).trim(); if (zh.test(k) && !/^快速鍵 .$/.test(k) && !words[k]) missing.push("index.html: " + k); }
  // The server: what it answers, with {x} where a value goes.
  for (const f of ["server.mjs", "tune.mjs", "trash.mjs", "drops.mjs", "convert.mjs"]) for (const [, a, b] of code(f).matchAll(/"([^"\n]*)"|`([^`\n]*)`/g)) {
    const k = (a ?? b).replace(/\$\{.*\}/, "{x}");
    if (zh.test(k) && !/^--by=/.test(k) && !server[k]) missing.push(`${f}: ${k}`);
  }
  // Names of models and sliders.
  const rules = JSON.parse(read("names.json")), named = Object.assign({}, ...rules.map((r) => r.en));
  for (const r of rules) for (const k of [r.title, ...r.items.map((i) => i[1])]) if (zh.test(k) && !named[k]) missing.push("names.json: " + k);
  for (const p of JSON.parse(read("tune.json"))) for (const k of [...Object.values(p.controls).flatMap((c) => [c.label, c.hint]), ...Object.values(p.models).map((m) => m.note).filter(Boolean)]) if (zh.test(k) && !p.en?.[k]) missing.push("tune.json: " + k);
  // The same values appear in both languages.
  const holes = (s) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort().join();
  for (const [k, v] of [...Object.entries(words), ...Object.entries(server)]) if (holes(k) !== holes(v) || zh.test(v)) missing.push("wrong: " + k);
  assert.deepEqual(missing, []);
});
const TURN = { name: "x", axis: [0, 0, 1], min: -90, max: 90 }, near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9) || assert.fail(`${a} is not ${b}`);
test("a joint carries everything that hangs on it", () => {
  const joints = { hand: { on: "arm", at: [20, 0, 0], turns: [TURN] }, arm: { at: [10, 0, 0], turns: [TURN] } };
  const at = places(joints, { arm: [90], hand: [-90] });
  near(put(at.arm, [20, 0, 0]), [10, 10, 0]);
  near(put(at.hand, [30, 0, 0]), [20, 10, 0]);
  near(put(places(joints, {}, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -4]).hand, [30, 0, 0]), [30, 0, -4]); // the body stands lower
  near(put(at[""], [1, 2, 3]), [1, 2, 3]);
});
test("a joint stops at its limits", () => {
  const lean = [{ ...TURN, min: -14, max: 10 }, { ...TURN, min: -14, max: 14 }, TURN];
  assert.deepEqual(within({ turns: lean }, [30, -30, 5]), [10, -14, 5]);
  const [a, b, c] = within({ turns: lean, round: true }, [30, 30, 5]); // leaning both ways at once shares one limit
  assert.ok(Math.abs(Math.hypot(a / 10, b / 14) - 1) < 1e-9 && a > 0 && b > 0 && c === 5);
  assert.deepEqual(within({ turns: lean }, []), [0, 0, 0]);
  assert.deepEqual([ends({ turns: lean }, [10, 0, -90]), ends({ turns: lean, round: true }, [a, b, c]), ends({ turns: lean, round: true }, [5, 5, 0])], [[true, false, true], [true, true, false], [false, false, false]]);
});
test("a ball goes as far as was measured each way, a clicking joint stops on its clicks", () => {
  // Measured in four ways around a middle: far to the right and up, little to the left and down. It shrinks to half of that when turned.
  const turns = [30, 30, 20].map((max) => ({ ...TURN, min: -max, max })), ball = { turns, round: true, room: [[-20, [0, 0], [5, 5, 5, 5]], [0, [4, 2], [20, 10, 8, 6]], [20, [4, 2], [10, 5, 4, 3]]] };
  near(within(ball, [30, 2, 0]), [24, 2, 0]);
  near(within(ball, [4, -30, 0]), [4, -4, 0]);
  near(within(ball, [30, 2, 10]), [19, 2, 10]); // between two measured turns
  near(within(ball, [-30, 0, -20]), [-5, 0, -20]);
  near(within(ball, [10, 5, 0]), [10, 5, 0]); // inside, nothing changes
  const [a, b] = within(ball, [30, 28, 0]); // between right and up the end is on the line from one to the other
  assert.ok(Math.abs((a - 4) / 20 + (b - 2) / 10 - 1) < 1e-9 && Math.abs((a - 4) / (b - 2) - 1) < 1e-9);
  assert.deepEqual([ends(ball, [24, 2, 0]), ends(ball, [10, 5, 20])], [[true, false, false], [true, true, true]]);
  near(within({ ...ball, room: [[0, [1, 1], [0, 0, 5, 5]]] }, [9, 9, 0]), [1, 1, 0]); // no room at all that way
  const knee = { turns: [{ ...TURN, min: 0, max: 18, step: 9 }] };
  assert.deepEqual([[4], [5], [14], [40], [-3]].map((v) => settle(knee, v)[0]), [0, 9, 18, 18, 0]);
  assert.deepEqual(settle(ball, [10, 5, 0]), [10, 5, 0]);
});
test("a chain bends until its ends meet the parts it joins", () => {
  // Five links of 10 mm along x between the body and a slider that hangs 50 mm away, a little bent to begin with.
  const joints = { arm: { at: [0, 0, 0], turns: [TURN] }, far: { at: [0, 0, 0], turns: [TURN] } }, ten = (a) => [Math.cos(a) * 10, 0, Math.sin(a) * 10], points = [[0, 0, 0]];
  for (const a of [0.4, 0.2, 0, -0.2, -0.4]) points.push(points.at(-1).map((v, i) => v + ten(a)[i]));
  const deg = (0.2 * 180) / Math.PI, chain = { from: { at: points[0] }, to: { on: "far", at: points[5] }, axis: [0, 1, 0], hinges: points.slice(1, 5), min: -deg, max: 40 }, body = places(joints, {});
  const at = (x, y, z) => ({ ...body, far: shift([x, y, z]) }), whole = ({ links }) => links.every((m, i) => { near(put(m, points[i]), i ? put(links[i - 1], points[i]) : put(m, points[i])); return true; }); // each link still holds the next
  const rest = bend(chain, body);
  rest.links.forEach((m, i) => put(m, points[i]).forEach((v, k) => assert.ok(Math.abs(v - points[i][k]) < 1e-3))); // as it was made
  assert.equal(rest.tight, false);
  for (const way of [[-20, 0, 0], [-8, 9, 0], [-10, -5, 12]]) {
    const bent = bend(chain, at(...way)), end = put(bent.links[4], points[5]);
    assert.ok(Math.hypot(...end.map((v, i) => v - points[5][i] - way[i])) < 1e-3, `${end} for ${way}`);
    near(put(bent.links[0], points[0]), points[0]);
    assert.ok(whole(bent) && !bent.tight);
  }
  assert.ok(put(bend(chain, at(-20, 0, 0)).links[2], points[2])[2] > points[2][2] + 3); // it bends further the way it was bent
  const pulled = bend(chain, at(20, 0, 0)), end = put(pulled.links[4], points[5]);
  assert.ok(pulled.tight && whole(pulled));
  near([Math.hypot(...end).toFixed(3)], [50]); // straight, and no longer than it is
  // It goes along with what it hangs on.
  const lifted = shift([0, 0, 7]), moved = bend(chain, { "": lifted, arm: lifted, far: lifted });
  moved.links.forEach((m, i) => assert.ok(Math.hypot(...put(m, points[i]).map((v, k) => v - points[i][k] - (k === 2 ? 7 : 0))) < 1e-3));
});
test("a joint turns until the grabbed spot is under the pointer", () => {
  const arm = { at: [0, 0, 0], turns: [TURN] }, seen = (joint, spot) => (a) => put(places({ joint }, { joint: a }).joint, spot).slice(0, 2);
  assert.ok(Math.abs(follow(arm, [0], seen(arm, [100, 0, 0]), [60, 80])[0] - 53.1) < 0.2);
  assert.deepEqual(follow(arm, [0], seen(arm, [100, 0, 0]), [-90, 40]), [90]); // as far as it goes
  assert.deepEqual(follow(arm, [30], seen(arm, [100, 0, 0]), [86.6, 50]), [30]);
  // Two turns: the first one is at its end, so the second does the rest. Only the turns asked for move.
  const two = { at: [0, 0, 0], turns: [{ ...TURN, max: 10 }, TURN] }, spot = seen(two, [100, 0, 0]);
  assert.deepEqual(follow(two, [0, 0], spot, [50, 86.6]).map(Math.round), [10, 50]);
  assert.deepEqual(follow(two, [0, 5], spot, [50, 86.6], [0]).map(Math.round), [10, 5]);
});
test("a drag moves the turn that goes that way, a ball leans and turns as it is pushed", () => {
  // Seen from the front: y is depth, z is up. The spot hangs below and beside the joint, like a thigh from a hip.
  const out = { name: "out", axis: [0, 1, 0], min: -90, max: 90 }, swing = { name: "swing", axis: [1, 0, 0], min: -90, max: 90 }, hip = { at: [0, 0, 0], turns: [out, swing] };
  const from = (way) => (a) => { const [x, y, z] = put(places({ hip }, { hip: a }).hip, [20, 0, -20]); return way === "front" ? [x, -z] : [y, -z]; };
  assert.deepEqual(meant(hip, [0, 0], from("front"), [60, 20]), [0]);
  assert.deepEqual(meant(hip, [0, 0], from("side"), [40, 20]), [1]);
  assert.deepEqual(meant({ ...hip, round: true }, [0, 0], from("side"), [40, 20]), [0, 1]);
});
test("parts that run into each other are found, neighbours are not", () => {
  const joints = { arm: { at: [0, 0, 0], turns: [TURN] }, hand: { on: "arm", at: [10, 0, 0], turns: [TURN] }, leg: { at: [0, 30, 0], turns: [TURN] } };
  const block = (joint, x, y) => { const { positions } = unpack(pack(Buffer.from(box(10, 10, 10)))); return { joint, points: positions.map((v, i) => v + [x, y, 0.5 * y][i % 3]) }; };
  const parts = gather([block("arm", 0, 1), block("hand", 5, 2), block("leg", -11, 9), block("leg", 60, 60)]), hit = (turned) => crossing(joints, places(joints, turned), parts);
  assert.deepEqual(hit({}), []); // the arm and the hand overlap, as a joint does
  assert.deepEqual(hit({ arm: [90] }), [["arm", "leg"], ["hand", "leg"]]);
  assert.deepEqual(hit({ arm: [90], leg: [90] }), []);
});
test("chrome-headless-shell is used first, the newest one, unless CHROME says otherwise", async () => {
  const cache = await mkdtemp(path.join(tmpdir(), "models-viewer-cache-")), name = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const put = async (version, file = name) => { const f = path.join(cache, "chrome-headless-shell", `mac_arm-${version}`, "chrome-headless-shell-mac-arm64", file); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, ""); return f; };
  try {
    // Without any of them it is still a path, for the message that Chrome is missing.
    for (const system of ["darwin", "linux", "win32"]) assert.match(findChrome({ PUPPETEER_CACHE_DIR: cache }, system), /^(?!.*headless).*chrom/i, system);
    await put("99.0.1.1");
    const newest = await put("159.0.10.9");
    await put("159.0.9.20");
    await put("160.0.0.0", "half a download");
    assert.equal(findChrome({ PUPPETEER_CACHE_DIR: cache }), newest);
    assert.equal(findChrome({ PUPPETEER_CACHE_DIR: cache, CHROME: "/my/chrome" }), "/my/chrome");
  } finally { await rm(cache, { recursive: true, force: true }); }
});
