import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readLayout } from "../layouts.mjs";
import { pack, wholeStl } from "../mesh.mjs";
import { area, split, volume } from "../public/compare.js";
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
