import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readLayout } from "../layouts.mjs";
import { pack, wholeStl } from "../mesh.mjs";
import { area, split, volume } from "../public/compare.js";
import { crossing, ends, follow, meant, places, put, within } from "../public/twist.js";
import { box } from "./site.mjs";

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
test("public/three.js is up to date with three-entry.js", () => {
  const out = execFileSync(path.join(HERE, "node_modules/.bin/esbuild"), ["three-entry.js", "--bundle", "--format=esm", "--minify", "--legal-comments=inline", "--log-level=error"], { cwd: HERE, maxBuffer: 3e7 });
  assert.ok(out.equals(readFileSync(path.join(HERE, "public/three.js"))), "run: npm run build");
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
  for (const f of ["server.mjs", "tune.mjs"]) for (const [, a, b] of code(f).matchAll(/"([^"\n]*)"|`([^`\n]*)`/g)) {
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
  const block = (joint, x, y) => { const { positions } = unpack(pack(Buffer.from(box(10, 10, 10)))); return { joint, points: positions.map((v, i) => v + [x, y, 0.5 * y][i % 3]), low: [x, y, 0.5 * y], high: [x + 10, y + 10, 0.5 * y + 10] }; };
  const parts = [block("arm", 0, 1), block("hand", 5, 2), block("leg", -11, 9)], hit = (turned) => crossing(joints, places(joints, turned), parts);
  assert.deepEqual(hit({}), []); // the arm and the hand overlap, as a joint does
  assert.deepEqual(hit({ arm: [90] }), [["arm", "leg"], ["hand", "leg"]]);
  assert.deepEqual(hit({ arm: [90], leg: [90] }), []);
});
