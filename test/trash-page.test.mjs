// Deleting and putting back on the page, in a real (hidden) Chrome. SHOTS names a folder for pictures of it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { findChrome } from "../shot.mjs";
import { openPage, startChrome } from "./browser.mjs";
import { box, site } from "./site.mjs";

const skip = !existsSync(findChrome()) && "Chrome is not installed", PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, WIDE = { width: 1280, height: 860 };
let browser, plain, timed;
const problems = [];
before(async () => { if (!skip) [plain, timed, browser] = await Promise.all([site(), site({ trashDays: 3 }), startChrome()]); });
after(async () => { await browser?.close(); await Promise.all([plain?.close(), timed?.close()]); });
async function visit(s, viewport, { lang, hash = "" } = {}) {
  const p = await openPage(browser);
  p.asked = []; p.sent = 0; // questions, and requests to delete or put back
  p.on("request", (q) => { if (q.method() === "POST" && q.url().endsWith("/api/deleted")) p.sent++; });
  p.on("dialog", async (d) => { p.asked.push(d.message()); await (p.answer === false ? d.dismiss() : d.accept()); });
  p.on("pageerror", (e) => problems.push(e.message));
  await p.setViewport(viewport);
  if (lang) await p.evaluateOnNewDocument((l) => localStorage.setItem("lang", l), lang);
  await p.goto(s.url + "/" + hash, { waitUntil: "networkidle0" });
  await p.waitForFunction(() => document.querySelector("#info summary"));
  return p;
}
const shot = async (p, name) => { if (process.env.SHOTS) { await new Promise((r) => setTimeout(r, 300)); await p.screenshot({ path: path.join(process.env.SHOTS, name + ".png") }); } };
const names = (p) => p.$$eval("#list button", (all) => all.map((b) => b.querySelector(".thumb + span").firstChild.data));
async function choose(p, name) {
  await p.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.innerText.startsWith(n)).click(), name);
  await p.waitForFunction((n) => document.querySelector("#info summary strong")?.textContent.includes(n) && !document.querySelector("#info").classList.contains("busy"), {}, name);
  await p.evaluate(() => { document.querySelector("#info details").open = true; document.querySelector("#info .remove").scrollIntoView(); });
}
const press = (p, where, words) => p.evaluate((w, t) => [...document.querySelectorAll(w)].find((b) => b.textContent.includes(t)).click(), where, words);
const listed = (p, n) => p.waitForFunction((k) => document.querySelectorAll("#list button").length === k, {}, n);

// Deleted and done with: the list is shorter, the notice names the model (the last thing that happens), and no question is open.
const deleted = (p, n, name) => p.waitForFunction((k, t) => document.querySelectorAll("#list button").length === k && !document.querySelector("#notice").hidden && document.querySelector("#notice").firstChild.data.endsWith(t) && !document.querySelector("#remove").open, {}, n, name);

test("a model is deleted after one question, and the notice puts it back", { skip }, async () => {
  const file = path.join(plain.dir, "projects/demo/base.stl"), body = await readFile(file), p = await visit(plain, WIDE);
  assert.equal(await p.$eval("#binbtn", (b) => b.hidden ? "" : b.textContent), "回收區（0）");
  assert.equal(await p.$("#list .remove"), null); // only in the details
  await choose(p, "base");
  p.answer = false;
  await p.click("#info .remove");
  await p.waitForFunction(() => !document.querySelector("#info .remove").disabled);
  assert.deepEqual([(await names(p)).length, p.sent], [4, 0]);
  assert.match(p.asked[0], /把「demo｜base」移到回收區？\n檔案不會刪除，隨時可以放回。/);
  assert.doesNotMatch(p.asked[0], /天/);
  p.answer = true;
  await p.click("#info .remove");
  await deleted(p, 3, "已移到回收區：base");
  assert.ok(!(await names(p)).includes("base"));
  await p.waitForFunction(() => document.querySelector("#info summary") && !document.querySelector("#info").textContent.includes("base.stl"));
  assert.equal(await p.$eval("#binbtn", (b) => b.textContent), "回收區（1）");
  await shot(p, "wide-1-deleted");
  await press(p, "#notice button", "放回");
  await listed(p, 4);
  await p.waitForFunction(() => document.querySelector("#info").textContent.includes("base.stl"));
  assert.equal(await p.$eval("#binbtn", (b) => b.hidden ? "" : b.textContent), "回收區（0）");
  assert.ok((await readFile(file)).equals(body));
});
test("the assembly goes without its parts, says which part was deleted, and the bin has everything", { skip }, async () => {
  const p = await visit(plain, WIDE);
  await choose(p, "lid");
  await p.click("#info .remove");
  await deleted(p, 3, "lid");
  await choose(p, "組裝圖");
  await p.waitForFunction(() => document.querySelector("#info").textContent.includes("已刪除的零件沒有顯示：lid"));
  await p.click("#info .remove");
  await deleted(p, 2, "組裝圖");
  assert.match(p.asked.at(-1), /零件會留著/);
  await p.click("#binbtn");
  assert.equal(await p.$$eval("#bin article", (a) => a.length), 2);
  assert.doesNotMatch(await p.$eval("#bin", (b) => b.textContent), /永久/);
  await shot(p, "wide-2-bin-without-days");
  for (const left of [1, 0]) { await p.click("#bin article button"); await p.waitForFunction((n) => document.querySelectorAll("#bin article").length === n, {}, left); }
  assert.match(await p.$eval("#bin", (b) => b.textContent), /回收區是空的。刪除的模型會先放在這裡，可以放回。$/);
  await listed(p, 4);
});
test("with days to keep, the whole list is shown first, and the bin shows the time left", { skip }, async () => {
  const p = await visit(timed, WIDE);
  await choose(p, "block");
  await p.click("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  const words = await p.$eval("#remove", (b) => b.textContent);
  for (const w of ["把「demo｜block」移到回收區？", "3 天後", "永久刪除", "demo/block.stl", "demo/block.scad"]) assert.ok(words.includes(w), w);
  await shot(p, "wide-3-confirm-with-days");
  await press(p, "#remove button", "取消");
  // The lid is made by the same design file as the base.
  await choose(p, "lid");
  await p.click("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  assert.match(await p.$eval("#remove", (b) => b.textContent), /先留著，別的模型還在用1demo\/design\.scad.*還有在用的：base/);
  await shot(p, "wide-3-confirm-shared");
  await press(p, "#remove button", "取消");
  await choose(p, "block");
  assert.deepEqual([(await names(p)).length, p.sent], [4, 0]);
  await p.click("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  await p.click("#remove .yes");
  await deleted(p, 3, "block");
  await p.click("#binbtn");
  assert.match(await p.$eval("#bin", (b) => b.textContent), /[23] 天 \d+ 小時後永久刪除檔案/);
  assert.deepEqual(await p.$$eval("#bin button", (all) => all.map((b) => b.textContent)), ["關閉", "放回"]); // nothing that deletes at once
  await shot(p, "wide-4-bin-with-days");
  await p.click("#bin article button");
  await listed(p, 4);
  assert.deepEqual(p.asked, []);
});
test("on a phone, in English too, everything is in reach", { skip }, async () => {
  const p = await visit(timed, PHONE, { lang: "en" });
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().bottom <= innerHeight));
  await choose(p, "block");
  await shot(p, "phone-1-details");
  await p.tap("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  assert.ok(await fits());
  assert.doesNotMatch(await p.$eval("#remove", (b) => b.textContent), /[\u4e00-\u9fff]/);
  await shot(p, "phone-2-confirm");
  await p.tap("#remove .yes");
  await deleted(p, 3, "block");
  await shot(p, "phone-3-deleted");
  await p.tap("#binbtn");
  assert.ok(await fits());
  assert.match(await p.$eval("#bin", (b) => b.textContent), /Files deleted for good in/);
  await shot(p, "phone-4-bin");
  await p.tap("#bin article button");
  await p.waitForFunction(() => document.querySelector("#bin").textContent.includes("The recycle bin is empty"));
});
test("tasks of a deleted model are kept apart and lead nowhere else; an old link says where the model is", { skip }, async () => {
  timed.tasks("add", "Thicker base", "--by=Tester", "--project=demo", "--model=base");
  timed.tasks("add", "Other lid", "--by=Tester", "--project=demo", "--model=lid");
  const p = await visit(timed, WIDE), id = (await timed.models()).models.find((m) => m.stem === "base").id;
  const view = { eye: [50, -60, 40], target: [0, 0, 0], aspect: 1.5, apart: false, cut: null }, shotOf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString("base64");
  assert.equal(await p.evaluate((body) => fetch("/api/marks", { method: "POST", headers: { "content-type": "application/json" }, body }).then((r) => r.status),
    JSON.stringify({ open: id, text: "marked", marks: [{ id, v: "0".repeat(32), piece: 0, at: [1, 1, 5], normal: [0, 0, 1], thick: 5, shot: 0, view }], shots: [shotOf] })), 200);
  await p.reload({ waitUntil: "networkidle0" });
  await p.waitForFunction(() => document.querySelector("#info summary"));
  await choose(p, "base");
  await p.click("#info .remove");
  await p.waitForFunction(() => document.querySelector("#remove").open);
  await p.click("#remove .yes");
  await deleted(p, 3, "base");
  await p.click("#taskbtn");
  await p.evaluate(() => [...document.querySelectorAll("#taskhead button")].find((b) => b.textContent === "看全部").click());
  await p.waitForFunction(() => document.querySelector("#taskbtn").textContent === "任務 1" && document.querySelector("#taskpanel").textContent.includes("已刪除的模型的任務"));
  await p.evaluate(() => document.querySelectorAll("#taskpanel details").forEach((d) => { d.open = true; }));
  const text = await p.$eval("#taskpanel", (e) => e.textContent);
  assert.ok(text.includes("Thicker base") && text.includes("模型在回收區，放回後才能在模型上看"), text);
  assert.equal(await p.$(".marked button"), null);
  await shot(p, "wide-5-tasks");
  const late = await visit(timed, WIDE, { hash: "#" + id });
  await late.waitForFunction(() => document.querySelector("#notice").textContent.includes("這個模型在回收區"));
  await press(late, "#notice button", "看回收區");
  await late.click("#bin article button");
  await listed(late, 4);
  await p.evaluate(() => document.querySelector("#refresh").click());
  await p.waitForFunction(() => document.querySelector("#taskbtn").textContent === "任務 3" && document.querySelector(".marked button"));
});
test("the last model can be deleted too", { skip }, async () => {
  const p = await visit(plain, PHONE);
  for (let n = 4; n; n = (await names(p)).length) { // an assembly without any parts goes by itself
    // The details are those of the chosen model, and not still those of the one just deleted.
    await p.waitForFunction(() => document.querySelector("#info:not(.busy) .remove:enabled") && document.querySelector("#info summary strong").textContent.endsWith(document.querySelector('#list button[aria-current="true"] .thumb + span')?.firstChild.data ?? "?"));
    await p.evaluate(() => document.querySelector("#info .remove").click());
    await p.waitForFunction((k) => document.querySelectorAll("#list button").length < k, {}, n);
  }
  assert.match(await p.$eval("#list", (e) => e.textContent), /沒有 STL 模型/);
  await p.waitForFunction(() => !document.querySelector("#info").childNodes.length);
  await shot(p, "phone-5-empty");
  await p.tap("#binbtn");
  await p.tap("#bin article button");
  await p.waitForFunction(() => document.querySelector("#info summary"));
});
test("the tools under the model delete every kind of model, with the details closed", { skip }, async () => {
  const s = await site((dir) => ({ roots: [{ label: "專案", dir: path.join(dir, "projects"), depth: 1 }, { label: "工作區", dir: path.join(dir, "trees"), depth: 2 }] }));
  try {
    const print = (c, more, files) => Promise.all([s.put(`versions/prints/${c.repeat(64)}.3mf`, "x" + c), s.put(`versions/prints/${c.repeat(64)}.json`, JSON.stringify({ name: c + ".3mf", at: 1, title: "手辦", source: "Maker", colors: ["#ff0000"], ...more })), ...files.map(([ext, body]) => s.put(`versions/prints/${c.repeat(64)}.${ext}`, body))]);
    await print("d", { title: "彩色", label: "pretty" }, [["png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")]]);
    await print("e", { figure: true, label: "broken figure" }, [["glb", "not a model"]]);
    await s.put("trees/demo/w/lid.stl", box(30, 30, 3), 500); // an older copy of the lid
    await s.models();
    const p = await visit(s, WIDE);
    await p.evaluate(() => { document.querySelector("#info details").open = false; document.querySelectorAll("#list details").forEach((d) => { d.open = true; }); });
    let left = (await names(p)).length;
    assert.equal(left, 7);
    const old = (await s.models()).models.find((m) => m.kind === "old");
    // An older copy, an STL, a picture of a colour print, a figure that does not open, and an assembly.
    for (const [name, id] of [[old.label, old.id], ["block"], ["pretty"], ["broken figure"], ["組裝圖"]]) {
      await p.evaluate((n, i) => [...document.querySelectorAll("#list button")].find((b) => (i ? b.dataset.id === i : b.innerText.startsWith(n))).click(), name, id);
      await p.waitForFunction((n) => !document.querySelector("#info").classList.contains("busy") && document.querySelector("#info").textContent.includes(n) && !document.querySelector("#info").textContent.includes("載入 "), {}, name);
      if (name === "broken figure") assert.match(await p.$eval("#info", (e) => e.textContent), /打不開/); else assert.equal(await p.$eval("#info details", (d) => d.open), false);
      const button = await p.$eval("#removebtn", (b) => { const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { seen: b.contains(top), last: b === document.querySelector("#bar").lastElementChild, words: b.innerText.trim(), label: b.getAttribute("aria-label") }; });
      assert.deepEqual({ ...button, label: "" }, { seen: true, last: true, words: "刪除", label: "" }, name);
      assert.equal(button.label, name === "組裝圖" ? "刪除這張組裝圖" : "刪除這個模型");
      await p.click("#removebtn");
      left--;
      await deleted(p, left, name);
    }
    assert.match(p.asked.at(-1), /零件會留著/);
    assert.equal(p.sent, 5);
  } finally { await s.close(); }
});
test("the tools fit on a small phone, also with every button, in both languages", { skip }, async () => {
  for (const lang of ["zh", "en"]) for (const width of [360, 430]) {
    const p = await visit(plain, { ...PHONE, width, height: 780 }, { lang });
    const look = () => p.evaluate(() => {
      const bar = document.querySelector("#bar"), box = bar.getBoundingClientRect(), all = [...bar.children].filter((b) => !b.hidden && getComputedStyle(b).display !== "none").map((b) => b.getBoundingClientRect());
      return { inside: all.every((r) => r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom) && box.left >= 0 && box.right <= innerWidth && bar.scrollWidth <= bar.clientWidth,
        clear: document.querySelector("#info").getBoundingClientRect().bottom <= box.top, label: document.querySelector("#removebtn").getAttribute("aria-label"), words: document.querySelector("#removebtn").innerText.trim() };
    });
    await p.evaluate(() => { document.querySelector("#info details").open = true; });
    const stl = await look();
    assert.deepEqual(stl, { inside: true, clear: true, label: lang === "en" ? "Delete this model" : "刪除這個模型", words: "" }, `${lang} ${width}`); // one row or two: that is up to the letters of the system
    await shot(p, `phone-${width}-${lang}-stl`);
    // More than any model has: a figure with joints has no colours to choose.
    await p.evaluate((words) => { for (const b of document.querySelectorAll("#bar button")) b.hidden = false; document.querySelector("#pose").textContent = words[0]; document.querySelector("#mark").textContent = words[1]; const s = document.createElement("div"); s.style.height = "900px"; document.querySelector("#info .body").append(s); }, lang === "en" ? ["Pose: custom", "Mark (12)"] : ["姿勢：自訂", "標記（12）"]);
    await p.waitForFunction(() => document.querySelector("#info").getBoundingClientRect().bottom <= document.querySelector("#bar").getBoundingClientRect().top);
    assert.equal((await look()).inside, true, `${lang} ${width}, every button`);
    await shot(p, `phone-${width}-${lang}-every-button`);
    await p.close();
  }
});
test("the page reported no errors", { skip }, () => assert.deepEqual(problems, []));
