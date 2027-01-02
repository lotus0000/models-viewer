// The drop folder on the page, in a real (hidden) Chrome. SHOTS names a folder for pictures of it.
import assert from "node:assert/strict";
import { existsSync, renameSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { findChrome, takePictures } from "../shot.mjs";
import { openPage, startChrome } from "./browser.mjs";
import { readPng, trimPng } from "../png.mjs";
import { bambu, box, drawn, layered, png, site, zip } from "./site.mjs";

const skip = !existsSync(findChrome()) && "Chrome is not installed", PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, WIDE = { width: 1280, height: 860 };
let browser, s;
const problems = [], folder = () => path.join(s.dir, "3D 模型"), paste = (name, body) => s.put(`3D 模型/${name}`, body);
before(async () => {
  if (skip) return;
  [s, browser] = await Promise.all([site((dir) => ({ trashDays: 3, dropFolders: [path.join(dir, "3D 模型")] })), startChrome()]);
});
after(async () => { await browser?.close(); await s?.close(); });
async function visit(viewport, lang) {
  const p = await openPage(browser);
  p.on("pageerror", (e) => problems.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.setViewport(viewport);
  if (lang) await p.evaluateOnNewDocument((l) => localStorage.setItem("lang", l), lang);
  await p.goto(s.url, { waitUntil: "load" });
  await p.waitForFunction(() => document.querySelector("#info summary"));
  return p;
}
const shot = async (p, name) => { if (process.env.SHOTS) { await new Promise((r) => setTimeout(r, 400)); await p.screenshot({ path: path.join(process.env.SHOTS, name + ".png") }); } };
const listed = (p, name) => p.waitForFunction((n) => [...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith(n)), {}, name);
const details = (p, words) => p.waitForFunction((w) => !document.querySelector("#info").classList.contains("busy") && document.querySelector("#info").textContent.includes(w), {}, words);
async function choose(p, name, words = name) {
  await listed(p, name);
  await p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith(n)).click(), name);
  await details(p, words);
  await p.evaluate(() => { document.querySelector("#info details").open = true; });
}
// The colours at these places of the window.
async function seen(p, ...places) {
  await new Promise((r) => setTimeout(r, 400));
  const { pixels, w, n } = readPng(Buffer.from(await p.screenshot()));
  return places.map(([x, y]) => [...pixels.subarray((y * w + x) * n, (y * w + x) * n + 3)]);
}
const info = (p) => p.$eval("#info", (e) => e.innerText);

test("the page says where the folder is, copies its path, and shows what is put there by itself", { skip }, async () => {
  const p = await visit(WIDE);
  assert.match(await p.$eval("#drop", (e) => e.innerText), /找不到這個資料夾/);
  await paste("藍色 盒子 (v1.2).stl", box(20, 20, 10));
  await p.waitForFunction(() => !/找不到/.test(document.querySelector("#drop").textContent));
  await listed(p, "藍色 盒子 (v1.2).stl"); // nobody pressed anything
  assert.equal(await p.$eval("#drop code", (e) => e.textContent), folder());
  await browser.defaultBrowserContext().overridePermissions(s.url, []);
  await p.evaluate(() => { window.copied = ""; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (x) => { window.copied = x; } } }); });
  await p.click("#drop button");
  await p.waitForFunction(() => document.querySelector("#drop button").textContent === "已複製");
  assert.equal(await p.evaluate(() => window.copied), folder());
  await p.waitForFunction(() => document.querySelector("#drop button").textContent === "複製");
  await p.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("no"); }; });
  await p.click("#drop button");
  await p.waitForFunction(() => document.querySelector("#drop button").textContent === "已選取");
  assert.equal(await p.evaluate(() => String(getSelection())), folder());
  await choose(p, "藍色 盒子", "長 2.00");
  await p.close();
});
test("a 3MF in its colours, with its print facts; one that cannot be drawn says why", { skip }, async () => {
  await paste("玩具/雙色 [最終].gcode.3mf", bambu({ sliced: true }));
  await paste("玩具/painted.3mf", bambu({ paint: "8", files: { "Metadata/plate_1.png": png(256, 256) } }));
  await paste("玩具/broken.3mf", zip({ "a.txt": "x" }));
  const p = await visit(WIDE);
  await choose(p, "雙色 [最終].gcode.3mf", "22.60");
  assert.match(await info(p), /列印約 1 小時 30 分 · 13 g PLA · Printer/);
  assert.match(await info(p), /檔案裡有 2 盤/);
  assert.deepEqual(await p.$$eval(".inks i", (all) => all.map((i) => i.title)), ["#FF0000", "#0000FF", "#00AE42"]);
  assert.match(await p.$eval("#info a.main", (a) => `${a.textContent} ${a.getAttribute("href")}`), /^下載 3MF \/api\/model\/[0-9a-f]{16}\?download$/);
  await shot(p, "drop-wide-colours");
  await choose(p, "painted.3mf", "手動塗");
  assert.match(await info(p), /模型上有手動塗的顏色，所以這裡顯示檔案裡的圖片，不是 3D/);
  assert.equal(await p.$eval("#section", (b) => b.hidden), true);
  await shot(p, "drop-wide-picture");
  await choose(p, "broken.3mf", "檔案裡也沒有圖片");
  assert.deepEqual(await p.evaluate(() => [document.querySelector("#mark").hidden, document.querySelector(".dims").hidden, document.querySelector("#removebtn").hidden, document.querySelectorAll("#info .remove, #info a").length]), [true, true, false, 2]);
  await shot(p, "drop-wide-broken");
  await choose(p, "雙色 [最終].gcode.3mf", "22.60"); // and back
  await p.close();
});
test("renamed in the folder, the open model stays open under its new name; deleting works like for any other", { skip }, async () => {
  await paste("before.3mf", bambu());
  const p = await visit(WIDE);
  await choose(p, "before.3mf", "22.60");
  renameSync(path.join(folder(), "before.3mf"), path.join(folder(), "after.3mf"));
  await details(p, "after.3mf");
  await p.click("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  assert.match(await p.$eval("#remove", (e) => e.innerText), /會刪除\n?\s*1[^]*3D 模型\/after\.3mf/);
  await shot(p, "drop-wide-delete");
  await p.click("#remove .yes");
  await p.waitForFunction(() => ![...document.querySelectorAll("#list button")].some((b) => b.textContent.startsWith("after.3mf")) && !document.querySelector("#remove").open);
  await p.close();
});
test("the picture in a file is shown without its empty sides, and what is transparent in it shows the backdrop", { skip }, async () => {
  // a ring in a square, half transparent on its right, with nothing around it and nothing in its middle
  const ring = (nothing) => drawn(256, 256, (x, y) => { const r = Math.hypot((x - 128) * 2, y - 128); return r < 100 && r > 40 ? [230, 120, 40, ...(nothing.length > 3 ? [x < 128 ? 255 : 128] : [])] : nothing; }, { type: nothing.length > 3 ? 6 : 2 });
  const clear = ring([255, 255, 255, 0]), white = ring([255, 255, 255]);
  await paste("圖/clear.3mf", bambu({ paint: "8", files: { "Metadata/plate_1.png": clear } }));
  await paste("圖/white.3mf", bambu({ paint: "8", files: { "Metadata/plate_1.png": white } }));
  const p = await visit(WIDE);
  // Chrome reads the same pixels in it as in the one that was not cut
  const unlike = await p.evaluate(async (a, b) => {
    const [whole, cut] = await Promise.all([a, b].map(async (x) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(x), (k) => k.charCodeAt(0))])), c = new OffscreenCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return c; }));
    const { width: w, height: h } = cut.canvas, one = whole.getImageData((256 - w + 1) >> 1, (256 - h + 1) >> 1, w, h).data, two = cut.getImageData(0, 0, w, h).data;
    return [w, h, one.filter((v, i) => v !== two[i]).length];
  }, clear.toString("base64"), trimPng(clear).toString("base64"));
  assert.deepEqual(unlike, [99, 199, 0]);
  await choose(p, "clear.3mf", "手動塗");
  const [side, middle, left, right] = await seen(p, [660, 430], [960, 430], [870, 430], [1050, 430]);
  assert.deepEqual(middle, side); // the hole in the ring is the backdrop, not a grey or white patch
  assert.ok(left[0] > 180 && left[2] < 100, left.join());
  assert.ok(right[0] < left[0] - 40 && right[0] > side[0] + 40, right.join()); // half of it and half of the backdrop
  await shot(p, "drop-wide-clear");
  await p.evaluate(() => { for (const d of document.querySelectorAll("#list details")) d.open = true; }); // only what is in view gets one
  // the small picture in the list: its corner and its middle are open
  const small = await (await p.waitForFunction(async () => {
    const style = [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("clear.3mf")).querySelector(".thumb i").style.backgroundImage;
    if (!style) return null;
    const i = await createImageBitmap(new Blob([Uint8Array.from(atob(style.slice(5, -2).split(",")[1]), (k) => k.charCodeAt(0))])), c = new OffscreenCanvas(i.width, i.height).getContext("2d");
    c.drawImage(i, 0, 0);
    return [[2, 2], [i.width >> 1, i.height >> 1]].map(([x, y]) => c.getImageData(x, y, 1, 1).data[3]);
  })).jsonValue();
  assert.deepEqual(small, [0, 0]);
  await choose(p, "white.3mf", "手動塗");
  await shot(p, "drop-wide-white");
  await p.close();
});
test("colours made of thin layers are shown as the picture on a sheet that can be turned", { skip }, async () => {
  await paste("疊色/layered.3mf", layered());
  await paste("疊色/without.3mf", layered({ picture: null }));
  const p = await visit(WIDE);
  await choose(p, "layered.3mf", "4.00");
  assert.match(await info(p), /4\.00\s+寬\s+6\.00\s+高\s+0\.20[^]*這是疊色，畫面是預測的成品顏色/);
  await shot(p, "drop-wide-layered");
  const [side, top, bottom] = await seen(p, [660, 430], [960, 300], [960, 560]);
  assert.ok(top[0] > 200 && top[1] < 120 && top[2] > 100, top.join()); // the picture, and no filament's colour
  assert.ok(bottom[2] > bottom[0] + 20 && bottom[0] > side[0] + 20 && bottom[2] < 150, bottom.join());
  await p.evaluate(() => { for (const d of document.querySelectorAll("#list details")) d.open = true; });
  await p.waitForFunction(() => [...document.querySelectorAll("#list button")].find((b) => b.textContent.startsWith("layered.3mf")).querySelector(".thumb i").style.backgroundImage);
  await shot(p, "drop-wide-layered-list");
  await choose(p, "without.3mf", "線材原色");
  const r = await takePictures({ model: "layered", url: s.url, out: process.env.SHOTS || path.join(s.dir, "shots"), views: ["iso"], english: true });
  assert.deepEqual([r.size.map(Math.round), Math.round(r.volume), r.openEdges, r.files.length], [[40, 60, 2], 4800, 0, 1]);
  assert.match(r.notes.join(), /sheet of the model's size/);
  await p.close();
});
test("on a phone, and in English", { skip }, async () => {
  const p = await visit(PHONE, "en");
  await listed(p, "雙色");
  await p.evaluate(() => { for (const d of document.querySelectorAll("#list details")) d.open = true; });
  await choose(p, "雙色 [最終].gcode.3mf", "22.60");
  await p.evaluate(() => { document.querySelector("#info details").open = false; });
  const row = await p.evaluate(() => { const r = (e) => document.querySelector(e).getBoundingClientRect(); return [document.documentElement.scrollWidth, r("#drop").height, r("#drop button").right, r("#list").height]; });
  assert.ok(row[0] <= 390 && row[1] < 75 && row[2] <= 390 && row[3] > 110, row.join());
  await shot(p, "drop-phone");
  await p.evaluate(() => { document.querySelector("#info details").open = true; });
  await shot(p, "drop-phone-details");
  await choose(p, "painted.3mf", "Colours are painted on the model, so this is the picture in the file");
  assert.doesNotMatch((await info(p)).replace(/3D 模型|玩具|[／｜]/g, ""), /[\u4e00-\u9fff]/);
  await p.close();
});
test("pictures for an AI: a 3MF is measured in all its colours together", { skip }, async () => {
  const r = await takePictures({ model: "雙色 [最終]", url: s.url, out: path.join(s.dir, "shots"), english: true });
  assert.deepEqual([r.size.map(Math.round), Math.round(r.volume), r.openEdges, r.files.length], [[226, 10, 7], 1248, 0, 1]);
  const cut = await takePictures({ model: "雙色 [最終]", url: s.url, out: path.join(s.dir, "shots"), cuts: [{ axis: "z", at: 2 }] });
  assert.equal(cut.files.length, 1);
});
test("the page reported no errors", { skip }, () => assert.deepEqual(problems, []));
