// The empty margins of the pictures that slicers put in their files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { onColour, readPng, trimPng } from "../png.mjs";
import { drawn, png } from "./site.mjs";

// A shape of 20 x 40 in a square of 64, at (22, 10), with another colour in every pixel.
const inside = (x, y) => x >= 22 && x < 42 && y >= 10 && y < 50, shade = (x, y) => [x * 5, y * 4, (x * y) % 200];
const square = (margin, shape = shade, how) => drawn(64, 64, (x, y) => (inside(x, y) ? shape(x, y) : margin), how);
const same = (body, what) => assert.ok(trimPng(body).equals(body), what);
function trimmed(body, pixel, [w, h, left, top] = [20, 40, 22, 10]) {
  const r = readPng(trimPng(body));
  assert.deepEqual([r.w, r.h], [w, h]);
  assert.deepEqual([...r.pixels], Array.from({ length: w * h }, (_, i) => pixel(left + (i % w), top + Math.floor(i / w))).flat());
  return r;
}

test("transparent margins go on all four sides, and no pixel of the shape changes", () => {
  const soft = (x, y) => [...shade(x, y), x === 22 ? 1 : 255]; // the faintest edge is a part of the shape
  for (const filter of [() => 0, () => 1, () => 2, (y) => y % 3]) trimmed(square([0, 0, 0, 0], soft, { type: 6, filter }), soft);
  trimmed(square([9, 0], (x, y) => [x + y, 255], { type: 4 }), (x, y) => [x + y, 255]);
  const r = trimmed(square([1], () => [0], { type: 3, more: { gAMA: [0, 0, 177, 143], PLTE: [200, 0, 0, 255, 255, 255], tRNS: [255, 0] } }), () => [0]);
  assert.deepEqual(r.all.map((c) => c.name), ["IHDR", "gAMA", "PLTE", "tRNS", "IDAT", "IEND"]);
});
test("white margins go when nothing is transparent, also when they are not quite even", () => {
  trimmed(square([255, 255, 255]), shade);
  trimmed(square([255, 255, 255, 255], (x, y) => [...shade(x, y), 255], { type: 6 }), (x, y) => [...shade(x, y), 255]);
  trimmed(square([250], (x) => [x], { type: 0 }), (x) => [x]);
  trimmed(square([1], () => [0], { type: 3, more: { PLTE: [200, 0, 0, 255, 255, 255] } }), () => [0]);
  trimmed(drawn(64, 64, (x, y) => (inside(x, y) ? shade(x, y) : [254 + (x % 2), 254, 255])), shade);
  // a shape that reaches the top and the bottom loses the sides only
  trimmed(drawn(64, 64, (x, y) => (x >= 22 && x < 42 ? shade(x, y) : [255, 255, 255])), shade, [20, 64, 22, 0]);
});
test("the off-white edge of a print is not taken for the white around it", () => {
  const card = (x, y) => (x > 30 && x < 34 ? [0, 0, 0] : [255, 254, 253]);
  trimmed(square([255, 255, 255], card), card);
});
test("on a ground of one colour nothing stays transparent", () => {
  const r = readPng(onColour(drawn(20, 20, (x) => [200, 100, 0, x < 10 ? 0 : x < 15 ? 51 : 255], { type: 6, more: { gAMA: [0, 0, 177, 143] } }), "#0000FF"));
  assert.deepEqual([r.type, r.all.map((c) => c.name).join(), ...[0, 12, 19].map((x) => [...r.pixels.subarray(x * 3, x * 3 + 3)])], [2, "IHDR,gAMA,IDAT,IEND", [0, 0, 255], [40, 20, 204], [200, 100, 0]]);
  const two = readPng(onColour(drawn(20, 20, (x) => [x % 2], { type: 3, more: { PLTE: [9, 8, 7, 255, 255, 255], tRNS: [255, 0] } }), "#102030"));
  assert.deepEqual([...two.pixels.subarray(0, 6)], [9, 8, 7, 16, 32, 48]);
  for (const body of [png(), drawn(20, 20, () => [1, 2, 3, 255], { type: 6 }), Buffer.alloc(50)]) assert.ok(onColour(body, "#FFFFFF").equals(body));
});
test("what is no margin stays as it is", () => {
  same(png(), "one colour that is not white");
  same(png(64, 64, [255, 255, 255]), "all white");
  same(drawn(64, 64, () => [0, 0, 0, 0], { type: 6 }), "all transparent");
  same(drawn(64, 64, shade), "no margin");
  same(square([120, 120, 120]), "a grey margin");
  same(drawn(64, 64, (x, y) => (inside(x, y) ? shade(x, y) : x < 32 ? [255, 255, 255] : [242, 242, 242])), "two whites");
  same(drawn(64, 64, (x, y) => (x === 30 && y > 20 && y < 50 ? [0, 0, 0] : [255, 255, 255])), "too little would stay");
  same(square([255, 255, 255, 255], (x, y) => [...shade(x, y), 90], { type: 6 }), "white around something transparent");
});
test("a picture that cannot be read here stays as it is", () => {
  const good = square([255, 255, 255]), bent = Buffer.from(good);
  bent[60] ^= 255;
  for (const [what, body] of Object.entries({ "changed inside": bent, "half of it": good.subarray(0, good.length / 2), "without an end": good.subarray(0, -12), "only its beginning": good.subarray(0, 20), nothing: Buffer.alloc(0), "no PNG": Buffer.alloc(99, 7),
    "too few pixels": drawn(64, 64, () => [255, 255, 255], { type: 6 }), "too many pixels": drawn(64, 64, () => [255, 255, 255], { type: 0 }), "no such filter": drawn(64, 64, () => [255, 255, 255], { filter: () => 9 }) })) same(body, what);
  same(square([255, 255, 255], shade, { interlaced: 1 }), "interlaced");
  same(drawn(64, 64, (x, y) => (inside(x, y) ? [0, 0, 0, 0, 0, 0] : Array(6).fill(255)), { bits: 16 }), "16 bits");
  same(square([255, 255, 255], shade, { more: { tRNS: [0, 255, 0, 255, 0, 255] } }), "one colour stands for transparent");
  same(square([255, 255, 255], shade, { more: { acTL: [0, 0, 0, 1, 0, 0, 0, 0] } }), "animated");
});
