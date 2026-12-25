// Makes the pictures in the README from the example project: node docs/record.mjs
// Needs Chrome, OpenSCAD and ffmpeg. Captions and the pointer are drawn here, not by the page.
// Everything on the pictures is real: the marks are made on the page, the text is what the MCP server answers,
// and the slot is widened in the design file, the way an agent does it.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import puppeteer from "puppeteer-core";
import { CHROME_ARGS } from "../shot.mjs";

const HERE = import.meta.dirname, REPO = path.join(HERE, ".."), OUT = path.join(HERE, "images");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OPENSCAD = process.env.MODELS_OPENSCAD || "openscad";
const WIDTH = 900, HEIGHT = 600, BAR = 54, SAYS = "The cable slot is too narrow for my plug. It needs 12 mm.";
const home = await mkdtemp(path.join(tmpdir(), "models-viewer-record-")), frames = [];
await mkdir(OUT, { recursive: true });

// Asks `models-viewer mcp` the way an agent's program does.
async function readTask(home) {
  const agent = spawn(process.execPath, [path.join(REPO, "cli.mjs"), "mcp", "--demo"], { env: { ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, "data") }, stdio: ["pipe", "pipe", "inherit"] });
  const send = (x) => agent.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...x }) + "\n");
  try {
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "record", version: "1" } } });
    send({ id: 2, method: "tools/call", params: { name: "read_task", arguments: { task: 1 } } });
    for await (const line of createInterface({ input: agent.stdout })) { const m = JSON.parse(line); if (m.id === 2) return m.result.content; }
  } finally { agent.stdin.end(); }
}
const server = spawn(process.execPath, [path.join(REPO, "cli.mjs"), "--demo", "--no-open"], { env: { ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, "data") } });
let browser;
try {
  const started = await new Promise((ok, no) => { let out = ""; server.on("exit", () => no(new Error(out))); for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { out += d; if (out.includes("Stop with Ctrl-C")) ok(out); }); });
  const url = started.match(/http:\S+/)[0], data = started.match(/Data +(.+)/)[1], project = path.join(data, "projects", "phone-stand");
  await rm(path.join(data, "tasks.jsonl")); // the task and its mark are made again below
  await rm(path.join(data, "marks"), { recursive: true });
  await (await fetch(url + "/api/models")).json(); // keeps the first version, to compare with

  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--hide-scrollbars", "--force-color-profile=srgb", ...CHROME_ARGS] });
  const visit = async (scene, width = WIDTH, height = HEIGHT) => {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 2 });
    await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, "language", { get: () => "en" }); });
    if (scene) await page.goto(url + scene, { waitUntil: "networkidle0" });
    return page;
  };
  const settle = (page) => page.evaluate(() => new Promise((ok) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(ok)), 60)));
  const frame = async (page, seconds) => {
    await settle(page);
    const png = path.join(home, `${String(frames.length).padStart(4, "0")}.png`);
    await page.screenshot({ path: png });
    frames.push([png, seconds]);
  };
  // A bar with the caption above the page, and a pointer.
  const dress = (page) => page.evaluate((bar) => {
    const add = (id, css, html = "") => { const e = document.createElement("div"); e.id = id; e.style.cssText = css; e.innerHTML = html; document.documentElement.append(e); };
    document.body.style.cssText += `;margin-top:${bar}px;height:calc(100dvh - ${bar}px)`;
    add("rec-caption", `position:fixed;inset:0 0 auto 0;height:${bar}px;display:flex;align-items:center;gap:12px;padding:0 18px;background:#f4f6f8;color:#14171b;font:600 21px/1 -apple-system,"Segoe UI",sans-serif;z-index:99`);
    add("rec-pointer", "position:fixed;left:0;top:0;z-index:100;pointer-events:none;display:none", '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2v22l6-5 4 9 4-2-4-9h8z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg>');
  }, BAR);
  const caption = (page, step, text) => page.evaluate((n, words) => {
    const badge = Object.assign(document.createElement("span"), { textContent: n });
    badge.style.cssText = "display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:#255a8c;color:#fff;font-size:17px";
    document.querySelector("#rec-caption").replaceChildren(badge, words);
  }, step, text);
  const point = async (page, x, y) => { await page.mouse.move(x, y); await page.evaluate((a, b) => { document.querySelector("#rec-pointer").style.cssText += `;display:block;transform:translate(${a - 3}px,${b - 2}px)`; }, x, y); };
  const glide = async (page, from, to, steps = 7) => { for (let i = 1; i <= steps; i++) { const k = (1 - Math.cos(Math.PI * i / steps)) / 2; await point(page, from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k); await frame(page, 0.06); } };
  const middle = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  const choose = async (page, name) => {
    await page.evaluate((n) => [...document.querySelectorAll("#list button")].find((b) => b.innerText.startsWith(n)).click(), name);
    await page.waitForFunction((n) => { const i = document.querySelector("#info"); return i.innerText.includes(n) && !i.classList.contains("busy"); }, {}, name);
  };
  const fold = (page) => page.evaluate(() => { document.querySelector("#info > details").open = false; });
  // Nearer to the slot, in the same way each time.
  const closer = async (page) => {
    const [x, y] = await middle(page, "canvas");
    await page.mouse.move(x, y);
    for (const [button, dx, dy] of [["left", 0, 42], ["right", 45, -55]]) { // from higher up, then to the middle
      await page.mouse.move(x, y);
      await page.mouse.down({ button });
      await page.mouse.move(x + dx, y + dy, { steps: 5 });
      await page.mouse.up({ button });
      await new Promise((ok) => setTimeout(ok, 300));
    }
    for (let i = 0; i < 6; i++) await page.mouse.wheel({ deltaY: -120 });
    await new Promise((ok) => setTimeout(ok, 500));
  };

  // 1. Mark the slot and say what is wrong.
  let page = await visit("/");
  await choose(page, "Back");
  await dress(page);
  await fold(page);
  await page.click("#mark");
  await closer(page);
  await page.click("#markline");
  await caption(page, 1, "Circle the spot and say what is wrong");
  const [cx, cy] = [614, 288], round = (i) => { const a = -2.2 + i / 22 * 2 * Math.PI; return [cx + 38 * Math.cos(a), cy + 40 * Math.sin(a)]; };
  let at = [480, 190];
  await point(page, ...at);
  await frame(page, 0.5);
  await glide(page, at, round(0));
  await page.mouse.down();
  for (let i = 1; i <= 22; i++) { await point(page, ...round(i)); await frame(page, 0.05); }
  await page.mouse.up();
  at = round(22);
  await frame(page, 0.25);
  const [fx, fy] = await middle(page, "#marktext"), field = [fx + 95, fy + 18]; // clear of the text
  await glide(page, at, field, 5);
  await page.click("#marktext");
  for (let i = 0; i < SAYS.length; i += 3) { await page.keyboard.type(SAYS.slice(i, i + 3)); await frame(page, 0.07); }
  await frame(page, 0.35);
  const save = await middle(page, "#marksave");
  await glide(page, field, save, 5);
  await page.click("#marksave");
  await page.waitForFunction(() => /Saved as a task/.test(document.querySelector("#notice").textContent));
  await page.evaluate(() => { document.querySelector("#rec-pointer").style.display = "none"; });
  await frame(page, 0.9);
  await page.close();

  // 2. What the agent reads: the real answer of the MCP server. Lines that repeat something are left out.
  const answer = await readTask(home);
  const said = answer.find((c) => c.type === "text").text, picture = answer.find((c) => c.type === "image");
  console.log(said);
  const lines = said.split("\n").filter((l) => /^#1 |^Marked on|^1\. /.test(l));
  page = await visit("");
  await page.setContent(`<body style="margin:0;height:100dvh;box-sizing:border-box;padding:26px 30px;background:#14171b;color:#e8ecf0;font:18px/1.6 ui-monospace,Menlo,monospace"><div><span style="color:#8fd0a4">agent</span> read_task { "task": 1 }</div><div id="said" style="visibility:hidden"><div id="place" style="margin-top:6px;font-size:16px;overflow-wrap:anywhere"></div><img style="display:block;margin-top:14px;height:335px;border-radius:8px" src="data:${picture.mimeType};base64,${picture.data}"></div></body>`);
  await page.$eval("#place", (e, all) => e.append(...all.map((l) => Object.assign(document.createElement("div"), { textContent: l, style: l.startsWith("1. ") ? "color:#ffd479" : "" }))), lines);
  await dress(page);
  await caption(page, 2, "Your AI agent gets the exact place, in mm, and a picture");
  await frame(page, 0.6);
  await page.$eval("#said", (e) => { e.style.visibility = "visible"; });
  await frame(page, 2.9);
  await page.close();

  // Still pictures.
  const still = async (name, prepare, side, width) => { // the square to the right of the list
    const p = await visit("/#asm-phone-stand", width, side), clip = { x: 300, y: 0, width: side, height: side };
    await prepare(p);
    await settle(p);
    await settle(p);
    const png = path.join(home, name);
    await p.screenshot({ path: png, clip });
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", png, "-vf", "split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none", "-map_metadata", "-1", path.join(OUT, name)]);
    await p.close();
  };
  await still("sizes.png", async (p) => { // before the design is changed below
    await choose(p, "Back");
    await p.evaluate(() => { document.querySelector("#info > details").open = true; document.querySelector(".tune").open = true; const r = document.querySelector(".tune input"); r.value = 12; r.dispatchEvent(new Event("input")); r.dispatchEvent(new Event("change")); });
    await p.waitForFunction(() => /Download adjusted/.test(document.querySelector("#info").textContent));
  }, 880, 1180);

  // 3. The design is changed and exported again, then compared with the version before.
  const design = path.join(project, "phone-stand.scad");
  await writeFile(design, (await readFile(design, "utf8")).replace("slot_width = 7;", "slot_width = 12;"));
  execFileSync(OPENSCAD, ["--export-format", "binstl", "-o", path.join(project, "back.stl"), "-D", 'part="back"', design], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 3200)); // the server looks at most every 3 seconds
  page = await visit("/");
  await choose(page, "Back");
  await dress(page);
  await page.evaluate(() => { const s = document.querySelector("#info select"); s.selectedIndex = 1; s.dispatchEvent(new Event("change")); });
  const press = (words) => page.evaluate((w) => [...document.querySelectorAll("#info .compare button")].find((b) => b.textContent === w).click(), words);
  await page.waitForFunction(() => [...document.querySelectorAll("#info .compare button")].some((b) => b.textContent === "Differences"));
  await fold(page);
  await closer(page);
  for (const [button, words, seconds] of [["Old only", "Before", 0.9], ["New only", "After: the slot is wider", 1.3], ["Differences", "See what changed: red is gone, green is new", 2.8]]) {
    await press(button);
    await fold(page);
    await caption(page, 3, words);
    await frame(page, seconds);
  }
  await page.close();

  await still("assembly.png", async (p) => { await fold(p); await p.click("#apart"); }, 600);
  await still("section.png", async (p) => { await fold(p); await p.click("#section"); await p.click("#cut [data-axis='0']"); }, 600);
  // Frames keep their own time, so still moments cost nothing and nothing flickers.
  const list = path.join(home, "frames.txt");
  await writeFile(list, frames.map(([f, s]) => `file '${f}'\nduration ${s}`).join("\n") + `\nfile '${frames.at(-1)[0]}'\n`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", "split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-fps_mode", "vfr", "-map_metadata", "-1", path.join(OUT, "demo.gif")]);
  console.log(`${frames.length} frames, ${frames.reduce((n, [, s]) => n + s, 0).toFixed(1)} s`);
} finally {
  await browser?.close();
  server.kill();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
}
