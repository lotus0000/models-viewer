// The page in a real (hidden) Chrome.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import puppeteer from "puppeteer-core";
import { CHROME_ARGS, findChrome } from "../shot.mjs";
import { box, design, site } from "./site.mjs";

const chrome = findChrome();
const skip = !existsSync(chrome) && "Chrome is not installed";
let s, browser, page, problems = [];
// The page draws with the next frame, which comes late on a busy computer. After two frames everything asked for until now is drawn.
const frames = (p = page) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const settle = async (ms = 150, p = page) => { await new Promise((r) => setTimeout(r, ms)); await frames(p); };
const canvasOf = async (p = page) => { await frames(p); return (await p.$("canvas")).screenshot({ encoding: "base64" }); };
const text = (sel) => page.$eval(sel, (e) => e.textContent);
const until = (f, ...args) => page.waitForFunction(f, { timeout: 8000, polling: 50 }, ...args);
const refresh = async () => { await until(() => !document.querySelector("#refresh").disabled); await page.click("#refresh"); }; // it rests for a moment after each use
const shows = (words) => until((w) => document.querySelector("#info").textContent.includes(w), words);
const choose = (name) => page.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.innerText.startsWith(n)).click(), name);
const pressed = (sel) => page.$eval(sel, (e) => e.getAttribute("aria-pressed"));
// Is there something drawn that is not the background?
async function drawn(p = page) {
  const png = await canvasOf(p);
  return p.evaluate(async (b) => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64," + b).catch(() => ({ blob: () => new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]) }))).blob());
    const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
    c.drawImage(image, 0, 0);
    const at = c.getImageData(image.width / 2, image.height * 0.45, 1, 1).data, corner = c.getImageData(image.width - 3, image.height - 3, 1, 1).data;
    return Math.abs(at[0] - corner[0]) + Math.abs(at[1] - corner[1]) + Math.abs(at[2] - corner[2]) > 30;
  }, png);
}
async function visit(viewport) {
  const p = await (await browser.createBrowserContext()).newPage();
  await p.setViewport(viewport);
  p.on("pageerror", (e) => problems.push(e.message));
  await p.evaluateOnNewDocument(() => { window.timers = 0; const real = window.setInterval; window.setInterval = (...a) => { window.timers++; return real(...a); }; });
  await p.goto(s.url, { waitUntil: "networkidle0" });
  await p.waitForFunction(() => /長 /.test(document.querySelector("#info").textContent));
  return p;
}
before(async () => {
  if (skip) return;
  s = await site();
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--use-angle=swiftshader", ...CHROME_ARGS] });
  page = await visit({ width: 1200, height: 800 });
});
after(async () => { await browser?.close(); await s?.close(); });

test("opens the newest model, draws it, and never checks by itself", { skip }, async () => {
  assert.match(await text("#info"), /長 4\.00 × 寬 3\.00 × 高 0\.50 cm/);
  assert.equal(await drawn(), true);
  assert.equal(await page.evaluate(() => window.timers), 0);
});
test("thumbnails appear for every model in the open folder", { skip }, async () => {
  await until(() => [...document.querySelectorAll("#list .thumb i")].every((i) => i.style.backgroundImage));
});
test("the assembly comes apart and its parts open", { skip }, async () => {
  await choose("組裝圖");
  await shows("高 0.80 cm");
  assert.equal(await page.$$eval("#info button[data-id]", (b) => b.length), 2);
  await page.click("#apart");
  assert.equal(await pressed("#apart"), "true");
  await page.evaluate(() => document.querySelector("#info button[data-id]").click());
  await shows("base");
});
test("keys: next model, views, section, measure, search", { skip }, async () => {
  const before = await page.evaluate(() => location.hash);
  await page.keyboard.press("ArrowDown");
  await until((h) => location.hash !== h, before);
  await page.keyboard.press("ArrowUp");
  await until((h) => location.hash === h, before);
  await page.keyboard.press("2");
  await page.keyboard.press("s");
  assert.equal(await pressed("#section"), "true");
  assert.match(await text("#cutpos"), /0\.25 cm/);
  await page.$eval("#cutat", (e) => { e.value = 1000; e.dispatchEvent(new Event("input")); });
  await until(() => document.querySelector("#cutpos").textContent === "0.50 cm");
  await page.keyboard.press("s");
  await page.keyboard.press("m");
  assert.equal(await pressed("#measure"), "true");
  await page.keyboard.press("m");
  await page.keyboard.press("/");
  await page.keyboard.type("lid");
  await until(() => document.querySelectorAll("#list button").length === 1);
  await page.keyboard.press("Escape");
  await until(() => document.querySelectorAll("#list button").length === 4);
});
test("measuring two points gives a distance", { skip }, async () => {
  await choose("base");
  await shows("高 0.50 cm");
  await page.keyboard.press("2"); // from above
  await page.click("#measure");
  const { x, y, width, height } = await (await page.$("canvas")).boundingBox();
  await page.mouse.click(x + width / 2 - 60, y + height / 2);
  assert.match(await text("#readout"), /這裡厚 0\.500 cm/);
  await page.mouse.click(x + width / 2 + 60, y + height / 2);
  assert.match(await text("#readout"), /距離 \d\.\d+ cm/);
  await page.click("#measure");
});
test("marks on the model become a task that shows them again", { skip }, async () => {
  await choose("base");
  await shows("高 0.50 cm");
  await page.keyboard.press("2"); // from above
  await page.keyboard.press("n");
  assert.equal(await pressed("#mark"), "true");
  const { x, y, width, height } = await (await page.$("canvas")).boundingBox(), cx = x + width / 2, cy = y + height / 2;
  const pink = () => page.evaluate(() => { const c = document.querySelector("#overlay"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 3] > 200) n++; return n; });
  await page.mouse.click(5 + x, 300 + y); // beside the model: nothing
  assert.equal(await page.$eval("#marksave", (b) => b.disabled), true);
  await page.mouse.click(cx, cy);
  assert.equal(await text("#markhint"), "1 個標記");
  await settle();
  const one = await pink();
  assert.ok(one > 100);
  await page.click("#markline");
  await page.mouse.move(cx - 80, cy - 40);
  await page.mouse.down();
  for (const [dx, dy] of [[-40, -40], [-40, 20], [-80, 20], [-80, -38]]) await page.mouse.move(cx + dx, cy + dy, { steps: 5 });
  await page.mouse.up();
  assert.equal(await text("#markhint"), "2 個標記");
  await page.mouse.click(cx + 60, cy);
  await page.click("#markundo");
  assert.equal(await text("#markhint"), "2 個標記");
  await settle();
  assert.ok(await pink() > one);
  await page.type("#marktext", "1 太薄，2 加圓角");
  await choose("lid"); // looking at another model keeps the marks
  await shows("lid");
  assert.equal(await text("#markhint"), "拖曳圈出要改的地方");
  await choose("base");
  await until(() => document.querySelector("#markhint").textContent === "2 個標記");
  assert.equal(await page.$eval("#marktext", (e) => e.value), "1 太薄，2 加圓角");
  await page.click("#marksave");
  await until(() => document.querySelector("#notice").textContent.includes("已存成任務"));
  assert.equal(await page.$eval("#marker", (e) => e.hidden), true);
  const task = (await (await fetch(s.url + "/api/tasks")).json()).at(-1), doc = await (await fetch(`${s.url}/api/marks/${task.log[0].marks}.json`)).json();
  assert.deepEqual([task.title, task.models, doc.marks.length, doc.shots.length], ["1 太薄，2 加圓角", ["base"], 2, 1]);
  const [p, line] = doc.marks;
  assert.ok(Math.abs(p.at[0] - 20) < 0.3 && Math.abs(p.at[1] - 15) < 0.3 && p.at[2] === 5, String(p.at)); // the file's own coordinates
  assert.deepEqual([p.normal, p.thick, p.line], [[0, 0, 1], 5, null]);
  assert.ok(line.line.length > 8 && line.line.every((q) => q[2] === 5));
  await choose("lid");
  await shows("lid");
  await page.evaluate(() => { document.querySelector("#notice button")?.click(); document.querySelector("#taskpanel").hidden && document.querySelector("#taskbtn").click(); [...document.querySelectorAll("#taskhead button")].find((b) => b.textContent === "看全部")?.click(); });
  await page.evaluate(() => [...document.querySelectorAll(".marked button")].at(-1).click());
  await until(() => !document.querySelector("#seeing").hidden);
  await shows("base");
  await settle();
  assert.ok(await pink() > one);
  await page.evaluate(() => [...document.querySelectorAll("#seeing button")].at(-1).click());
  await settle();
  assert.equal(await pink(), 0);
  await page.evaluate(() => { [...document.querySelectorAll("#taskhead button")].find((b) => b.textContent === "只看選取的")?.click(); document.querySelector("#taskbtn").click(); });
});
test("the refresh button brings new versions, moved parts and lets versions be compared", { skip }, async () => {
  await s.put("projects/demo/base.stl", box(40, 30, 7), 30);
  await s.put("projects/demo/design.scad", design(7), 30);
  await s.models();
  await refresh();
  await shows("高 0.70 cm");
  await page.select("#info select", "0");
  await shows("外框 4.000 × 3.000 × 0.500 → 4.000 × 3.000 × 0.700 cm");
  await choose("組裝圖");
  await shows("高 1.00 cm");
});
test("a slider makes the new size, offers it as a file, and goes back", { skip }, async () => {
  const slide = (n, to) => page.evaluate((k, v) => { const e = document.querySelectorAll(".tune input")[k]; e.value = v; e.dispatchEvent(new Event("input")); e.dispatchEvent(new Event("change")); }, n, to);
  await choose("block");
  await shows("高 1.00 cm");
  assert.deepEqual(await page.$$eval(".tune output", (o) => o.map((x) => x.textContent)), ["10.0 mm", "0.00 mm"]);
  await page.click(".tune summary");
  await slide(0, 15);
  await shows("外框 2.000 × 2.000 × 1.000 → 2.000 × 2.000 × 1.500 cm");
  assert.match(await page.$eval(".tune a", (a) => a.getAttribute("href")), /^\/api\/tune\/[0-9a-f]{16}\.stl\?tall=15&hole=0$/);
  await slide(1, 10);
  await shows("壁太薄");
  assert.equal(await page.$(".tune a"), null);
  await slide(1, 0);
  await until(() => document.querySelector(".tune a"));
  await page.evaluate(() => [...document.querySelectorAll(".tune button")].find((b) => b.textContent === "回到原本").click());
  await until(() => document.querySelector(".tune output").textContent === "10.0 mm" && !document.querySelector(".tune a"));
  await choose("組裝圖");
  await shows("高 1.00 cm");
  assert.equal(await page.$(".tune"), null);
});
test("a figure keeps its own colours", { skip }, async () => {
  const p = new Float32Array([0, 0, 0, 0.04, 0, 0, 0, 0, 0.03, 0, 0.02, 0]), t = new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]), bin = Buffer.concat([Buffer.from(p.buffer), Buffer.from(t.buffer)]);
  let json = JSON.stringify({ accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: 1, componentType: 5125, count: 12, type: "SCALAR" }], bufferViews: [{ byteOffset: 0, byteLength: 48 }, { byteOffset: 48, byteLength: 48 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }] });
  json += " ".repeat((4 - (json.length % 4)) % 4);
  const word = (...n) => Buffer.from(new Uint32Array(n).buffer), base = "versions/prints/" + "a".repeat(64);
  await s.put(base + ".glb", Buffer.concat([word(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), Buffer.from(json), word(bin.length, 0x4e4942), bin]));
  await s.put(base + ".3mf", "x");
  await s.put(base + ".json", JSON.stringify({ name: "f.3mf", at: 1, title: "手辦", figure: true, label: "小恐龍", source: "MakerWorld", colors: ["#ff0000"], steps: ["先印第 1 盤", "再印第 2 盤"] }));
  await s.models();
  await refresh();
  await until(() => [...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith("小恐龍")));
  await page.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("小恐龍")).click());
  await shows("手辦｜小恐龍");
  assert.match(await text("#info"), /長 4\.00 × 寬 3\.00 × 高 2\.00 cm/);
  assert.doesNotMatch(await text("#info"), /耗材/);
  assert.equal(await page.$eval("#colorbtn", (b) => b.offsetParent === null), true); // its colours are fixed
  assert.equal(await page.evaluate(async () => {
    const box = (s) => document.querySelector(s).getBoundingClientRect(), title = () => box("#info summary strong").left;
    const details = document.querySelector("#info details"), opened = title(), beside = box("#info").right <= box("canvas").left;
    const toggled = () => new Promise((r) => details.addEventListener("toggle", () => r(), { once: true }));
    let done = toggled(); details.open = false; await done;
    const closed = title();
    done = toggled(); details.open = true; await done;
    return beside && Math.abs(opened - closed) < 10; // it opens where its title was
  }), true);
  assert.deepEqual(await page.$$eval("#info .steps li", (l) => l.map((x) => x.textContent)), ["先印第 1 盤", "再印第 2 盤"]);
  await choose("組裝圖");
  await shows("高 1.00 cm");
});
test("a figure comes apart, and a click names the part in all its colours", { skip }, async () => {
  // Two boxes of 20 mm next to each other; the right one has two colours and moves 30 mm away. It hangs on a joint at its back left edge.
  const corner = (x, z) => [[x, z, 0], [x + 0.02, z, 0], [x + 0.02, z, 0.02], [x, z, 0.02]].flat(), quad = (x) => new Float32Array([...corner(x, 0), ...corner(x, 0.01)]);
  // A belt of two links goes from one to the other, inside them, hanging back in the middle.
  const link = (from, to) => { const [u, v] = [to[0] - from[0], to[1] - from[1]].map((d, _, all) => (d / Math.hypot(...all)) * 2); return new Float32Array([9, 9.5].flatMap((z) => [[from, -1], [to, -1], [to, 1], [from, 1]].flatMap(([p, s]) => [p[0] - v * s, z, p[1] + u * s])).map((mm) => mm / 1000)); };
  const order = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]), bin = Buffer.concat([quad(0), quad(0.02), order, link([10, 18], [20, 11.4]), link([20, 11.4], [30, 18])].map((a) => Buffer.from(a.buffer)));
  const shape = (points, material) => ({ attributes: { POSITION: points }, indices: 2, material });
  const joints = { 右臂: { at: [20, 0, 0], turns: [{ name: "左右擺", axis: [0, 0, 1], min: -30, max: 90 }] } }, poses = { 走路: { turned: { 右臂: [90] } } };
  const chains = { 帶子: { from: { at: [10, -18, 9] }, to: { on: "右臂", at: [30, -18, 9] }, axis: [0, 0, -1], hinges: [[20, -11.4, 9]], min: -66.8, max: 60 } };
  let json = JSON.stringify({ extras: { joints, poses, chains }, accessors: [0, 1, 2, 3, 4].map((i) => (i === 2 ? { bufferView: i, componentType: 5125, count: 12, type: "SCALAR" } : { bufferView: i, componentType: 5126, count: 8, type: "VEC3" })),
    bufferViews: [[0, 96], [96, 96], [192, 48], [240, 96], [336, 96]].map(([byteOffset, byteLength]) => ({ byteOffset, byteLength })), materials: [[1, 0, 0, 1], [0, 0, 1, 1]].map((baseColorFactor) => ({ pbrMetallicRoughness: { baseColorFactor } })),
    meshes: [{ name: "左塊 · 第 1 盤", extras: { apart: [0, 0, 0] }, primitives: [shape(0, 0)] }, { name: "右塊 · 第 2 盤", extras: { apart: [30, 0, 0], joint: "右臂" }, primitives: [shape(1, 0), shape(1, 1)] },
      { name: "帶子 · 第 1 盤", extras: { apart: [0, 0, 0], chain: "帶子" }, primitives: [3, 4].map((points, i) => ({ ...shape(points, 1), extras: { link: i } })) }] });
  json += " ".repeat((4 - (Buffer.byteLength(json) % 4)) % 4);
  const chunk = Buffer.from(json), word = (...n) => Buffer.from(new Uint32Array(n).buffer), base = "versions/prints/" + "c".repeat(64);
  await s.put(base + ".glb", Buffer.concat([word(0x46546c67, 2, 28 + chunk.length + bin.length, chunk.length, 0x4e4f534a), chunk, word(bin.length, 0x4e4942), bin]));
  await s.put(base + ".3mf", "x");
  await s.put(base + ".json", JSON.stringify({ name: "h.3mf", at: 1, title: "手辦", figure: true, series: "Dino set", label: "two blocks", source: "MakerWorld", view: "top", colors: ["#ff0000", "#0000ff"], plates: [{ name: "left", seconds: 7200 }, { name: "right", seconds: 3600 }] }));
  await s.models();
  await refresh();
  await until(() => [...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith("two blocks")));
  await page.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("two blocks")).click());
  await shows("手辦｜Dino set｜two blocks");
  // Prints of one figure share a folder inside the figures folder, and so do their tasks.
  assert.deepEqual(await page.evaluate(() => { const b = [...document.querySelectorAll("#list button")].find((x) => x.textContent.startsWith("two blocks")), inner = b.closest("details"); return [inner, inner.parentElement.closest("details")].map((d) => d.querySelector("summary").textContent); }), ["Dino set1", "手辦2"]);
  await page.evaluate(() => [...document.querySelectorAll("#list summary")].find((x) => x.textContent === "Dino set1").click());
  assert.equal(await text("#taskhead strong"), "Dino set");
  await page.evaluate(() => [...document.querySelectorAll("#list summary")].find((x) => x.textContent === "Dino set1").click());
  assert.match(await page.$eval("#info", (e) => e.textContent), /長 4\.00 × 寬 2\.00 × 高 1\.00 cm/);
  assert.equal(await page.$eval("#apart", (b) => b.hidden), false);
  await page.click("#twist"); // works before a pose was chosen
  assert.equal(await text("#twister strong"), "拖曳零件，它的關節就會跟著轉");
  await page.click("#twist");
  const names = async () => { // what clicks along the middle of the picture say
    const { x, y, width, height } = await (await page.$("canvas")).boundingBox(), said = new Set();
    for (let i = 1; i < 12; i++) { await page.mouse.click(x + (width * i) / 12, y + height / 2); await settle(30); said.add(await page.$eval("#info summary i", (e) => e.textContent)); }
    return said;
  };
  // Plates are ticked off, and stay so for everyone.
  assert.match(await text("#info .plates"), /已印 0／2 盤，還剩約 3 小時 0 分/);
  await page.click("#info .plates input");
  await until(() => document.querySelector("#info .plates").textContent.includes("已印 1／2 盤，還剩約 1 小時 0 分"));
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("two blocks")).textContent.includes("1／2 盤")), true);
  const figure = async () => (await s.models()).models.find((m) => m.label === "two blocks");
  assert.deepEqual((await figure()).plates.map((p) => Boolean(p.done)), [true, false]);
  assert.equal(await page.evaluate(async (id) => (await fetch(`/api/prints/${id}/plate`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"plate":3,"done":true}' })).status, (await figure()).id), 400);
  await page.click("#info .plates input");
  await until(() => document.querySelector("#info .plates").textContent.includes("已印 0／2 盤"));
  await page.click("#viewbtn");
  await page.click("[data-v=top]");
  const together = await names();
  assert.ok(together.has("｜左塊 · 第 1 盤") && together.has("｜右塊 · 第 2 盤"), [...together].join());
  // The whole canvas without what lies over it. The soft shadows of the controls are not the same to the last bit every time, and they reach far.
  const shot = async () => {
    const bare = await page.addStyleTag({ content: "main > :not(canvas, #overlay) { opacity: 0 !important; transition: none !important }" });
    try { return await canvasOf(); } finally { await bare.evaluate((e) => e.remove()); }
  };
  const before = await shot();
  await page.click("#apart");
  assert.equal(await pressed("#apart"), "true");
  await settle();
  assert.notEqual(await shot(), before);
  assert.ok((await names()).has("｜右塊 · 第 2 盤"));
  await page.click("#apart");
  assert.equal(await pressed("#apart"), "false");
  // A figure with joints goes through its poses and back. Taking it apart starts from the first one.
  assert.equal(await text("#pose"), "姿勢");
  await page.click("#pose");
  assert.equal(await text("#pose"), "姿勢：走路");
  await settle();
  assert.notEqual(await shot(), before);
  await page.click("#apart");
  assert.equal(await text("#pose"), "姿勢");
  await page.click("#pose");
  assert.deepEqual([await pressed("#apart"), await text("#pose")], ["false", "姿勢：走路"]);
  await page.click("#pose");
  assert.equal(await text("#pose"), "姿勢");
  // Dragging a part turns its joint, seen from above around the middle of the back edge.
  await page.click("[data-v=top]");
  await page.click("#twist");
  assert.deepEqual([await pressed("#twist"), await text("#twister")], ["true", "拖曳零件，它的關節就會跟著轉"]);
  await settle();
  const { x, y, width, height } = await (await page.$("canvas")).boundingBox(), mm = (Math.min(width, height) * 0.79) / 40, middle = [x + width / 2, y + (height - 190) / 2], still = await shot(); // the sliders take 190 pixels
  const drag = async (...way) => { await page.mouse.move(...way[0]); await page.mouse.down(); for (const p of way.slice(1)) await page.mouse.move(...p, { steps: 4 }); await page.mouse.up(); await settle(); };
  const at = (right, back) => [middle[0] + right * mm, middle[1] - back * mm], angle = () => text("#twister output");
  await page.mouse.click(...at(10, 0));
  assert.deepEqual([await text("#twister strong"), await angle(), await text("#pose")], ["右臂", "0°", "姿勢"]); // a click only picks it
  await drag(at(10, 0), at(18, 10));
  const half = parseInt(await angle());
  assert.ok(half > 38 && half < 52, `turned ${half}°`);
  assert.equal(await text("#pose"), "姿勢：自訂");
  await drag(at(-15, 18), at(-10, 24)); // beside the model: the view turns, the joint stays
  assert.equal(parseInt(await angle()), half);
  const slide = (to) => page.$eval("#twister input", (i, v) => { i.value = v; i.dispatchEvent(new Event("input")); }, to);
  await slide(200);
  assert.equal(await angle(), "90°（到底）");
  // The belt went along, and says it is too short for this.
  assert.equal(await text("#twister small"), "帶子拉緊了，實物轉不到這裡");
  await page.click("#twist");
  await page.click("[data-v=top]");
  await settle();
  await page.mouse.click(x + width / 2 + 4 * mm, y + height / 2 - 6 * mm);
  assert.equal(await page.$eval("#info summary i", (e) => e.textContent), "｜帶子 · 第 1 盤");
  await page.click("#twist");
  await page.mouse.click(...at(10, 16)); // the right block is behind the left one's edge now
  assert.equal(await text("#twister strong"), "右臂");
  await page.click("#twister button");
  assert.deepEqual([await angle(), await text("#twister small")], ["0°", ""]);
  await page.click("#pose"); // the first press puts a figure turned by hand back
  assert.equal(await text("#pose"), "姿勢");
  await page.click("#twist");
  assert.deepEqual([await pressed("#twist"), await page.$eval("#twister", (e) => e.hidden)], ["false", true]);
  await page.click("[data-v=top]");
  await page.click("#twist");
  await settle();
  assert.equal(await shot(), still);
  await page.click("#measure"); // one way to use the pointer at a time
  assert.deepEqual([await pressed("#twist"), await pressed("#measure")], ["false", "true"]);
  await page.click("#measure");
  await page.click("#twist");
  await page.click("#apart");
  assert.deepEqual([await pressed("#twist"), await pressed("#apart")], ["false", "true"]);
  await page.click("#apart");
  // A mark on a figure turned by hand brings it back the way it was.
  await page.click("#twist");
  await page.mouse.click(...at(10, 0));
  await slide(40);
  await page.click("#mark");
  await page.click("#markpoint");
  await page.mouse.click(...at(10, 6));
  await page.type("#marktext", "這裡加圓角");
  await page.click("#marksave");
  await until(() => document.querySelector("#marker").hidden);
  await page.click("#pose");
  await until(() => [...document.querySelectorAll("#tasks button")].some((b) => b.textContent === "在模型上看"));
  await page.evaluate(() => [...document.querySelectorAll("#tasks button")].find((b) => b.textContent === "在模型上看").click());
  await until(() => document.querySelector("#pose").textContent === "姿勢：自訂");
  await page.click("#twist");
  await page.mouse.click(...at(10, 6));
  assert.equal(await angle(), "40°");
  await page.click("#twist");
  await page.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("小恐龍")).click());
  await shows("手辦｜小恐龍");
  assert.deepEqual(await page.$$eval("#apart, #pose, #twist", (l) => l.map((b) => b.hidden)), [true, true, true]); // one piece: nothing to take apart or move
  await choose("組裝圖");
  await shows("高 1.00 cm");
});
test("the model stays whole when its space gets narrow, and the title stays tidy", { skip }, async () => {
  const cut = async () => page.evaluate( // model pixels at the left and right edge
    async (b) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))])), x = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
    x.drawImage(image, 0, 0);
    const back = x.getImageData(image.width - 2, image.height - 2, 1, 1).data; let n = 0;
    for (const at of [1, image.width - 2]) { const d = x.getImageData(at, 0, 1, image.height).data; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - back[0]) + Math.abs(d[i + 1] - back[1]) + Math.abs(d[i + 2] - back[2]) > 12) n++; }
    return n;
  }, await canvasOf());
  await page.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("小恐龍")).click());
  await shows("手辦｜小恐龍");
  await page.evaluate(() => { document.querySelector("#info details").open = true; });
  await settle();
  await page.setViewport({ width: 1100, height: 1000 });
  await settle(300);
  const [w, h] = await page.$eval("canvas", (c) => [c.clientWidth, c.clientHeight]);
  assert.ok(w < h, `the space is upright (${w}×${h})`);
  assert.equal(await cut(), 0);
  await page.setViewport({ width: 1200, height: 800 });
  // While the next model loads, the closed card only changes its words.
  await page.evaluate(() => { document.querySelector("#info details").open = false; });
  await settle();
  const widths = await page.evaluate(async () => {
    const card = document.querySelector("#info"), seen = [];
    const o = new MutationObserver(() => seen.push(Math.round(card.getBoundingClientRect().width))); o.observe(card, { childList: true, subtree: true, characterData: true });
    [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("組裝圖")).click();
    while (!card.textContent.includes("高 1.00 cm")) await new Promise((r) => setTimeout(r, 20));
    o.disconnect(); return seen;
  });
  assert.ok(widths.length && Math.max(...widths) < 260, `card widths ${widths}`);
  await page.evaluate(() => { document.querySelector("#info details").open = true; });
  // Escape closes the task panel.
  await page.click("#taskbtn");
  assert.equal(await page.$eval("#taskpanel", (e) => e.hidden), false);
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#taskpanel", (e) => e.hidden), true);
});
test("a model that should not be printed yet says so, and why", { skip }, async () => {
  const badge = () => page.evaluate(() => [...document.querySelectorAll("#list button")].filter((b) => b.textContent.includes("還不能印")).map((b) => b.dataset.id));
  const lid = (await s.models()).models.find((m) => m.stem === "lid" && m.kind === "main").id;
  await page.evaluate((id) => document.querySelector(`#list button[data-id="${id}"]`).click(), lid);
  await shows("demo｜lid");
  assert.deepEqual(await badge(), []);
  const id = s.tasks("add", "Lid too thin", "--by=Tester", "--project=demo", "--model=lid", "--hold=lid.stl=Measure the box first").match(/task (\d+)/)[1];
  assert.match(s.tasks("list"), /還不能印 lid：Measure the box first/);
  await refresh();
  await shows("還不能印Measure the box first");
  assert.deepEqual(await badge(), [lid]);
  assert.equal(await page.evaluate(() => { const a = document.querySelector("#info .acts a").getBoundingClientRect(), p = document.querySelector("#info .hold").getBoundingClientRect(); return p.bottom <= a.top; }), true);
  s.tasks("log", id, "--by=Tester", "--type=change", "--text=measured", "--ready=lid");
  await until(() => !document.querySelector("#refresh").disabled);
  await refresh();
  await until(() => !document.querySelector("#info .hold") && !document.querySelector("#list").textContent.includes("還不能印"));
  // A finished task holds nothing back, even when it is opened again.
  const hold = async () => (await (await fetch(s.url + "/api/tasks")).json()).find((x) => x.id === Number(id)).hold;
  s.tasks("log", id, "--by=Tester", "--type=note", "--text=again", "--hold=lid=Wait");
  assert.deepEqual(await hold(), { lid: "Wait" });
  s.tasks("log", id, "--by=Tester", "--type=review", "--text=fine", "--status=done");
  s.tasks("log", id, "--by=Tester", "--type=note", "--text=reopened", "--status=todo");
  assert.deepEqual(await hold(), {});
  assert.doesNotMatch(s.tasks("list"), /還不能印/);
  await choose("組裝圖");
  await shows("高 1.00 cm");
});
test("sizes are filled in on the page, a few at a time", { skip }, async () => {
  const ask = [{ id: "pad", label: "pad height", unit: "mm", model: "lid", hint: "Stack cards" }, { id: "back", label: "back board", options: ["yes", "no"] }];
  const id = s.tasks("add", "Sizes", "--by=Tester", "--next=One at a time is fine", `--ask=${JSON.stringify(ask)}`).match(/task (\d+)/)[1];
  const held = s.tasks("add", "Lid", "--by=Tester", "--project=demo", "--model=lid", "--next=Measure first", "--text=long story", "--hold=lid=Too low").match(/task (\d+)/)[1];
  await until(() => !document.querySelector("#refresh").disabled);
  await refresh();
  await page.evaluate((id) => document.querySelector(`#list button[data-id="${id}"]`).click(), (await s.models()).models.find((m) => m.stem === "lid" && m.kind === "main").id);
  await shows("Too low");
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => { document.querySelector("#info details").open = true; [...document.querySelectorAll("#info .hold button")].find((b) => b.textContent === "填尺寸").click(); });
  const at = `[data-task="${id}"]`;
  await until((q) => document.querySelector(q)?.open, at);
  await settle();
  assert.equal(await page.$eval(at + " .ask input", (f) => { const r = f.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === f; }), true); // on a phone the details make room
  await page.setViewport({ width: 1200, height: 800 });
  await page.evaluate(() => { document.querySelector("#info details").open = true; });
  assert.equal(await text(at + ">summary"), "SizesOne at a time is fine還差 2 個");
  assert.equal(await text(`[data-task="${held}"]>summary`), "LidMeasure first待辦"); // plain words first, the story folded away
  assert.equal(await page.evaluate((h) => { const p = [...document.querySelectorAll(`[data-task="${h}"] p`)].find((x) => x.textContent.includes("long story")); return p.closest("details").open; }, held), false);
  await page.type(at + " .ask input", "abc");
  await page.click(at + " .ask button");
  await until((q) => document.querySelector(q + " .ask output").textContent.includes("「pad height」要填大於 0"), at);
  await page.$eval(at + " .ask input", (f) => { f.value = "15.5"; f.dispatchEvent(new Event("input")); });
  await page.click(at + " .ask button");
  await until((q) => document.querySelector(q + ">summary").textContent.includes("還差 1 個"), at);
  await shows("已填 15.5 mm，等 AI 改模型");
  await page.select(at + " .ask select", "yes");
  await page.$eval(at + " .ask select", (f) => f.dispatchEvent(new Event("input")));
  await page.click(at + " .ask button");
  await until((q) => document.querySelector(q + ">summary").textContent.includes("待辦"), at);
  assert.deepEqual((await (await fetch(s.url + "/api/tasks")).json()).find((x) => x.id === Number(id)).answers, { pad: 15.5, back: "yes" });
  for (const x of [id, held]) s.tasks("log", x, "--by=Tester", "--type=note", "--text=ok", "--status=done");
  await until(() => !document.querySelector("#refresh").disabled);
  await page.evaluate(() => { document.activeElement.blur(); document.querySelector("#refresh").click(); });
  await until(() => !document.querySelector("#info .hold"));
  await page.click("#taskbtn");
  await choose("組裝圖");
  await shows("高 1.00 cm");
});
test("a print that was taken away leaves the list", { skip }, async () => {
  const { rm } = await import("node:fs/promises"), base = "/versions/prints/" + "b".repeat(64);
  for (const [end, body] of [[".3mf", "x"], [".png", "x"], [".json", JSON.stringify({ name: "g.3mf", at: 1, label: "舊的手辦", colors: [] })]]) await s.put(base.slice(1) + end, body);
  assert.ok((await s.models()).models.some((m) => m.label === "舊的手辦"));
  await rm(s.dir + base + ".json");
  assert.ok(!(await s.models()).models.some((m) => m.label === "舊的手辦"));
});
test("double click on a part opens it", { skip }, async () => {
  const { x, y, width, height } = await (await page.$("canvas")).boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2, { count: 2 });
  await shows("demo｜lid");
});
test("a click right after opening uses the new view, even before it is drawn", { skip }, async () => {
  await page.evaluate(() => { window.realFrame = window.requestAnimationFrame; window.requestAnimationFrame = () => 1; [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("小恐龍")).click(); });
  await shows("手辦｜小恐龍");
  await choose("組裝圖");
  await shows("高 1.00 cm");
  await page.evaluate(() => { const c = document.querySelector("canvas"), r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent("dblclick", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); window.requestAnimationFrame = window.realFrame; });
  await shows("demo｜lid");
});
test("on a phone the details start closed and nothing sticks out", { skip }, async () => {
  const phone = await visit({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  assert.equal(await phone.$eval("#info details", (d) => d.open), false);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await drawn(phone), true);
  // The details stay above the toolbar, and scrolling them reaches every button for a tried size.
  await phone.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.innerText.startsWith("block")).click());
  await phone.waitForFunction(() => document.querySelector(".tune"));
  await phone.evaluate(() => { document.querySelector("#info details").open = true; document.querySelector(".tune").open = true; const e = document.querySelector(".tune input"); e.value = 15; e.dispatchEvent(new Event("change")); });
  await phone.waitForFunction(() => document.querySelector(".tune a"));
  assert.equal(await phone.evaluate(() => {
    const card = document.querySelector("#info"), box = (s) => document.querySelector(s).getBoundingClientRect();
    card.scrollTop = card.scrollHeight;
    return box(".tune").bottom <= box("#info").bottom && box("#info").bottom < box("#bar").top;
  }), true);
  // Marking with a finger leaves most of the model in sight.
  await phone.evaluate(() => { document.querySelector("#info details").open = false; });
  await phone.tap("#mark");
  await phone.tap("#markline");
  const at = await (await phone.$("canvas")).boundingBox(), finger = await phone.touchscreen.touchStart(at.x + at.width / 2 - 20, at.y + at.height / 2);
  for (let i = 1; i <= 5; i++) await finger.move(at.x + at.width / 2 - 20 + i * 8, at.y + at.height / 2);
  await finger.end();
  assert.equal(await phone.$eval("#markhint", (e) => e.textContent), "1 個標記");
  assert.equal(await phone.evaluate(() => document.querySelector("#marker").offsetHeight < 125 && document.documentElement.scrollWidth <= innerWidth), true);
  await phone.close();
});
test("settings change the language and the unit, and can be reset", { skip }, async () => {
  const p = await visit({ width: 1200, height: 800 }), words = (sel) => p.$eval(sel, (e) => e.textContent);
  const pick = async (sel, value) => { await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.select(sel, value)]); await p.waitForSelector("#settings[open]"); };
  const details = (re) => p.waitForFunction((r) => new RegExp(r).test(document.querySelector("#info").textContent), { timeout: 8000 }, re);
  await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.innerText.startsWith("block")).click());
  await details("block.*長 2\\.00 × 寬 2\\.00 × 高 1\\.00 cm");
  await p.click("#settingsbtn");
  await pick("#set-unit", "mm");
  await details("block.*長 20\\.0 × 寬 20\\.0 × 高 10\\.0 mm"); // the same model is open
  assert.match(await p.evaluate(() => getComputedStyle(document.querySelector(".dims b"), "::after").content), /mm/);
  await pick("#set-lang", "en");
  await details("Length 20\\.0 × Width 20\\.0 × Height 10\\.0 mm");
  assert.equal(await p.evaluate(() => document.documentElement.lang + document.title), "enMy 3D models");
  assert.deepEqual([await words("#measure"), await words("#refresh"), await p.$eval("#q", (e) => e.placeholder), await p.$eval("#measure", (e) => e.title)], ["Measure", "Refresh", "Search", "Shortcut M"]);
  assert.match(await words("#taskbtn"), /^Tasks \d+$/);
  // "提示" is the test's own hint; everything else on the page is English.
  await p.evaluate(() => { document.querySelector("#settings").close(); document.querySelector("#measure").click(); });
  assert.deepEqual(await p.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), found = []; while (w.nextNode()) if (/[\u4e00-\u9fff]/.test(w.currentNode.data) && !w.currentNode.parentElement.closest("#taskpanel,#settings,.tune label,style,script") && !/小恐龍/.test(w.currentNode.data)) found.push(w.currentNode.data); return found; }), []);
  // A refused answer from the server is in English too.
  await p.evaluate(() => { document.querySelector(".tune").open = true; const e = document.querySelectorAll(".tune input")[1]; e.value = 10; e.dispatchEvent(new Event("change")); });
  await details("This size does not give a printable part: a wall is too thin");
  // Marks not saved yet: starting again asks first, and "no" keeps everything.
  await p.evaluate(() => document.querySelector("#mark").click());
  await p.waitForFunction(() => !document.querySelector("#marker").hidden);
  await p.type("#marktext", "x");
  let asked = 0;
  p.once("dialog", (d) => { asked++; d.dismiss(); });
  await p.click("#settingsbtn");
  await p.select("#set-unit", "m");
  assert.deepEqual([asked, await p.$eval("#set-unit", (e) => e.value), await p.$eval("#marktext", (e) => e.value)], [1, "mm", "x"]);
  p.once("dialog", (d) => d.accept());
  const blockId = await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("block")).dataset.id);
  await p.evaluate((id) => { localStorage.setItem("tune:x", "{}"); localStorage.setItem("color", "#cf3f3a"); localStorage.setItem("color:" + id, "#4ba56a"); }, blockId);
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.click("#reset")]);
  await details("長 2\\.00 × 寬 2\\.00 × 高 1\\.00 cm");
  assert.deepEqual(await p.evaluate((id) => [localStorage.getItem("color"), localStorage.getItem("color:" + id), localStorage.getItem("tune:x"), Boolean(localStorage.getItem("seen"))], blockId), [null, null, "{}", true]);
  await p.evaluate(() => { document.querySelector("#settings").close(); if (document.querySelector("#colors").hidden) document.querySelector("#colorbtn").click(); });
  assert.equal(await p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color), "#5f9fd4");
  assert.equal(await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("block")).style.getPropertyValue("--model")), "#5f9fd4");
  await p.click("#settingsbtn");
  await p.waitForSelector("#settings[open]");
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.click("#clear")]);
  assert.equal(await p.evaluate(() => localStorage.getItem("tune:x")), null);
  await p.close();
});
test("each model keeps its own preview colour", { skip }, async () => {
  const p = await visit({ width: 1200, height: 800 });
  const pick = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).click(), name);
  const openColours = async () => { if (await p.$eval("#colors", (e) => e.hidden)) await p.click("#colorbtn"); };
  const swatch = () => p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color);
  const thumb = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).style.getPropertyValue("--model"), name);
  const idOf = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).dataset.id, name);
  const mid = async () => {
    const png = await canvasOf(p);
    return p.evaluate(async (b) => {
      const image = await createImageBitmap(await (await fetch("data:image/png;base64," + b).catch(() => ({ blob: () => new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]) }))).blob());
      const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      c.drawImage(image, 0, 0);
      return [...c.getImageData(image.width / 2, image.height * 0.45, 1, 1).data];
    }, png);
  };
  const openNamed = async (name) => {
    await pick(name);
    await p.waitForFunction((n) => {
      const b = [...document.querySelectorAll("#list button")].find((x) => x.getAttribute("aria-current") === "true");
      return Boolean(b && b.textContent.startsWith(n) && !document.querySelector("#info").classList.contains("busy") && /長 |Length /.test(document.querySelector("#info").textContent));
    }, { timeout: 8000 }, name);
  };
  await openNamed("base");
  await openColours();
  await p.click('#colors [data-color="#cf3f3a"]');
  assert.equal(await swatch(), "#cf3f3a");
  const baseId = await idOf("base"), lidId = await idOf("lid");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), baseId), "#cf3f3a");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), null);
  assert.equal(await thumb("base"), "#cf3f3a");
  assert.notEqual(await thumb("lid"), "#cf3f3a");
  const red = await mid();
  assert.ok(red[0] > red[1] && red[0] > red[2], `base should look red, got ${red}`);
  await openNamed("lid");
  assert.notEqual(await swatch(), "#cf3f3a");
  await p.click('#colors [data-color="#4ba56a"]');
  assert.equal(await swatch(), "#4ba56a");
  assert.equal(await thumb("lid"), "#4ba56a");
  assert.equal(await thumb("base"), "#cf3f3a");
  const green = await mid();
  assert.ok(green[1] > green[0] && green[1] > green[2], `lid should look green, got ${green}`);
  await openNamed("base");
  assert.equal(await swatch(), "#cf3f3a");
  const again = await mid();
  assert.ok(again[0] > again[1] && again[0] > again[2], `base should stay red, got ${again}`);
  await openNamed("lid");
  assert.equal(await swatch(), "#4ba56a");
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.reload()]);
  await p.waitForFunction(() => /長 /.test(document.querySelector("#info").textContent));
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), baseId), "#cf3f3a");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), "#4ba56a");
  await openNamed("base");
  await openColours();
  assert.equal(await swatch(), "#cf3f3a");
  await openNamed("lid");
  assert.equal(await swatch(), "#4ba56a");
  await p.close();
});
test("an older shared colour still paints models that have none of their own", { skip }, async () => {
  const p = await visit({ width: 1200, height: 800 });
  const idOf = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).dataset.id, name);
  const baseId = await idOf("base"), lidId = await idOf("lid");
  await p.evaluate((ids) => {
    localStorage.setItem("color", "#CF3F3A");
    localStorage.setItem("color:" + ids.base, "#4ba56a");
    localStorage.setItem("color:" + ids.lid, "nope");
    localStorage.setItem("color:gone", "nope");
  }, { base: baseId, lid: lidId });
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.reload()]);
  await p.waitForFunction(() => /長 /.test(document.querySelector("#info").textContent));
  if (await p.$eval("#colors", (e) => e.hidden)) await p.click("#colorbtn");
  await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("base")).click());
  await p.waitForFunction(() => [...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith("base") && b.getAttribute("aria-current") === "true") && !document.querySelector("#info").classList.contains("busy"));
  assert.equal(await p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color), "#4ba56a");
  await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("lid")).click());
  await p.waitForFunction(() => [...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith("lid") && b.getAttribute("aria-current") === "true") && !document.querySelector("#info").classList.contains("busy"));
  assert.equal(await p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color), "#cf3f3a");
  assert.equal(await p.evaluate(() => localStorage.getItem("color")), "#CF3F3A");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), "nope");
  assert.equal(await p.evaluate(() => localStorage.getItem("color:gone")), "nope");
  await p.close();
});
test("an assembly keeps each part colour, including white, and follows the selected part", { skip }, async () => {
  const p = await visit({ width: 1200, height: 800 });
  const pick = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).click(), name);
  const openColours = async () => { if (await p.$eval("#colors", (e) => e.hidden)) await p.click("#colorbtn"); };
  const swatch = () => p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color).catch(() => null);
  const thumb = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).style.getPropertyValue("--model"), name);
  const idOf = (name) => p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).dataset.id, name);
  const openNamed = async (name) => {
    await pick(name);
    await p.waitForFunction((n) => {
      const b = [...document.querySelectorAll("#list button")].find((x) => x.getAttribute("aria-current") === "true");
      return Boolean(b && b.textContent.startsWith(n) && !document.querySelector("#info").classList.contains("busy") && /長 |Length /.test(document.querySelector("#info").textContent));
    }, { timeout: 8000 }, name);
  };
  const paint = async (hex) => {
    await openColours();
    if (await p.$(`#colors [data-color="${hex}"]`)) await p.click(`#colors [data-color="${hex}"]`);
    else await p.$eval("#colors input", (e, value) => { e.value = value; e.dispatchEvent(new Event("input")); }, hex);
  };
  const pixels = async () => {
    const png = await canvasOf(p);
    return p.evaluate(async (b) => {
      const image = await createImageBitmap(await (await fetch("data:image/png;base64," + b).catch(() => ({ blob: () => new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]) }))).blob());
      const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      c.drawImage(image, 0, 0);
      const data = c.getImageData(0, 0, image.width, image.height).data, corner = [...c.getImageData(image.width - 3, image.height - 3, 1, 1).data];
      let red = 0, green = 0, white = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i] > data[i + 1] + 25 && data[i] > data[i + 2] + 25) red++;
        if (data[i + 1] > data[i] + 20 && data[i + 1] > data[i + 2] + 20) green++;
        if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) white++;
      }
      return { red, green, white, corner };
    }, png);
  };
  const clickCanvas = async (fx, fy) => {
    const box = await (await p.$("canvas")).boundingBox();
    await p.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await settle(150, p);
  };
  await openNamed("base");
  await paint("#cf3f3a");
  await openNamed("lid");
  await paint("#4ba56a");
  await openNamed("組裝圖");
  await openColours();
  const mixed = await pixels();
  assert.ok(mixed.red > 20 && mixed.green > 20, `assembly should show red and green parts, got ${JSON.stringify(mixed)}`);
  assert.equal(await swatch(), null);
  assert.match(await p.$eval("#colorbtn i", (e) => e.style.background), /gradient/);
  await clickCanvas(0.5, 0.45);
  const selected = await p.$eval("#info summary i", (e) => e.textContent);
  assert.match(selected, /base|lid/);
  const chosen = selected.includes("lid") ? "#4ba56a" : "#cf3f3a";
  assert.equal(await swatch(), chosen);
  await paint("#efc73c");
  const baseId = await idOf("base"), lidId = await idOf("lid");
  if (selected.includes("lid")) {
    assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), "#efc73c");
    assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), baseId), "#cf3f3a");
  } else {
    assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), baseId), "#efc73c");
    assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), "#4ba56a");
  }
  await clickCanvas(0.02, 0.02);
  await p.waitForFunction(() => !document.querySelector("#info summary i")?.textContent);
  await paint("#8662b8");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), baseId), "#8662b8");
  assert.equal(await p.evaluate((id) => localStorage.getItem("color:" + id), lidId), "#8662b8");
  assert.equal(await swatch(), "#8662b8");
  assert.equal(await thumb("組裝圖"), "#8662b8");
  await openNamed("base");
  await paint("#cf3f3a");
  await openNamed("lid");
  await paint("#ffffff");
  await openNamed("組裝圖");
  const white = await pixels();
  assert.ok(white.red > 20, `white on the lid should leave the base red, got ${JSON.stringify(white)}`);
  assert.ok(white.white > 10, `assembly should still show the white part, got ${JSON.stringify(white)}`);
  await openNamed("base");
  await paint("#2a2c2f");
  await openNamed("lid");
  await paint("#2a2c2f");
  await openNamed("組裝圖");
  assert.equal(await swatch(), "#2a2c2f");
  assert.equal(await thumb("組裝圖"), "#2a2c2f");
  const dark = await pixels();
  assert.ok(dark.corner[0] + dark.corner[1] + dark.corner[2] > 180, `dark assembly should use the lighter backdrop, got ${dark.corner}`);
  await p.close();
});
test("a fixed-colour figure ignores preview colours and keeps a dark thumbnail backdrop", { skip }, async () => {
  if (!(await s.models()).models.some((m) => m.label === "小恐龍")) {
    const pts = new Float32Array([0, 0, 0, 0.04, 0, 0, 0, 0, 0.03, 0, 0.02, 0]), order = new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]), bin = Buffer.concat([Buffer.from(pts.buffer), Buffer.from(order.buffer)]);
    let json = JSON.stringify({ accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: 1, componentType: 5125, count: 12, type: "SCALAR" }], bufferViews: [{ byteOffset: 0, byteLength: 48 }, { byteOffset: 48, byteLength: 48 }],
      materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }] });
    json += " ".repeat((4 - (json.length % 4)) % 4);
    const word = (...n) => Buffer.from(new Uint32Array(n).buffer), base = "versions/prints/" + "a".repeat(64);
    await s.put(base + ".glb", Buffer.concat([word(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), Buffer.from(json), word(bin.length, 0x4e4942), bin]));
    await s.put(base + ".3mf", "x");
    await s.put(base + ".json", JSON.stringify({ name: "f.3mf", at: 1, title: "手辦", figure: true, label: "小恐龍", source: "MakerWorld", colors: ["#ff0000"], steps: ["先印第 1 盤"] }));
    await s.models();
  }
  const p = await visit({ width: 1200, height: 800 });
  await p.evaluate(() => localStorage.setItem("color", "#2a2c2f"));
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }), p.reload()]);
  await p.waitForFunction(() => /長 /.test(document.querySelector("#info").textContent));
  await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("小恐龍")).click());
  await p.waitForFunction(() => document.querySelector("#info").textContent.includes("小恐龍") && !document.querySelector("#info").classList.contains("busy"));
  assert.equal(await p.$eval("#colorbtn", (b) => b.offsetParent === null), true);
  assert.equal(await p.$eval("#list button .thumb.own", (e) => getComputedStyle(e).backgroundColor), "rgb(27, 30, 34)");
  const png = await canvasOf(p);
  const corner = await p.evaluate(async (b) => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64," + b).catch(() => ({ blob: () => new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]) }))).blob());
    const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
    c.drawImage(image, 0, 0);
    return [...c.getImageData(image.width - 3, image.height - 3, 1, 1).data];
  }, png);
  assert.ok(corner[0] + corner[1] + corner[2] < 120, `figure backdrop should stay dark, got ${corner}`);
  await p.evaluate(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("base")).click());
  await p.waitForFunction(() => document.querySelector("#info").textContent.includes("base") && !document.querySelector("#info").classList.contains("busy"));
  if (await p.$eval("#colors", (e) => e.hidden)) await p.click("#colorbtn");
  assert.equal(await p.$eval('#colors [aria-pressed="true"]', (e) => e.dataset.color), "#2a2c2f");
  await p.close();
});
test("without a connection the button says so", { skip }, async () => {
  await s.stop();
  await refresh();
  await until(() => document.querySelector("#refresh").textContent === "更新失敗");
});
test("the page reported no errors", { skip }, () => assert.deepEqual(problems, []));
