// Pictures of a model for an AI. `model-tasks shot` and the MCP server use it.
// The page draws them, in a hidden Chrome with a profile of its own that is thrown away afterwards.
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { constants, existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { wholeStl } from "./mesh.mjs";
import { serve } from "./serve.mjs";
import { server as ENGLISH_WHY } from "./public/en.js";
import { drawInPage } from "./shot-page.mjs";

export const VIEWS = ["front", "back", "left", "right", "top", "bottom", "iso"];
// What the pictures and their descriptions say in English. The axes' names stay, so a view's own name is enough.
const ENGLISH = {
  前: "", 右: "", 後: "", 左: "", 上: "", 下: "", 斜: "", "放大到填滿，不照比例尺": "enlarged to fit, not to scale", 拆開: "taken apart", "姿勢：{pose}": "pose: {pose}",
  "和上一版比較（綠：新增，紅：移除）": "compared with the previous version (green: added, red: removed)", 沒有封閉: "not closed", 封閉: "closed", 全部角度: "every side", "剖面 {cut}": "section {cut}",
  看得到這一點的斜角: "an angle from which the spot can be seen", " 被擋住": " hidden", 每個方向: "any side", "{view}看不到 --at 這一點，前面有東西擋住；可以加 --cut 剖開": "the spot can't be seen from {view}, something is in front of it; a cut can open the model there",
  "--at 這一點不在表面上，在模型{side}，離最近的表面 {n} mm": "the spot is not on the surface: it is {side} the model, {n} mm from the nearest surface", 裡面: "inside", 外面: "outside",
  "{what}：這個範圍裡沒有東西": "{what}: nothing is in this area", "剖面 {cut}，從 {view} 看": "section {cut}, seen from {view}", "{view}，以標記點為中心": "{view}, centred on the spot", 以標記點為中心: "centred on the spot",
};
/** For every Chrome that is started here. A running Chrome keeps a second copy of itself in a temporary folder on a Mac, with the
 *  same program file. macOS can take that for the program of a Chrome that is just starting, and refuse to start it when the copy
 *  is only half there: "Target closed". So the hidden ones make no copy. Without a graphics card Chrome draws in software only when it is told that
 *  it may; with one it still uses the card. Linux on GitHub does not allow Chrome's sandbox. The Macs there have a
 *  make-believe graphics card that Chrome loses now and then ("Context was lost"), so on them it draws in software. */
export const CHROME_ARGS = ["--disable-features=MacAppCodeSignClone", "--enable-unsafe-swiftshader", ...(!process.env.CI ? [] : { linux: ["--no-sandbox"], darwin: ["--use-angle=swiftshader"] }[process.platform] || [])];
/** The one CHROME names; or chrome-headless-shell, which on a Mac never shows in the Dock, where @puppeteer/browsers keeps it, the
 *  newest first; or Chrome or Chromium where it is usually installed. */
export function findChrome(env = process.env, system = process.platform) {
  if (env.CHROME) return env.CHROME;
  const kept = path.join(env.PUPPETEER_CACHE_DIR || path.join(homedir(), ".cache", "puppeteer"), "chrome-headless-shell"); // <system>-<version>/chrome-headless-shell-<system>/
  const inside = (dir) => { try { return readdirSync(dir).map((name) => path.join(dir, name)); } catch { return []; } };
  const version = (dir) => path.basename(dir).replace(/^.*?-/, "");
  const shell = inside(kept).sort((a, b) => version(b).localeCompare(version(a), "en", { numeric: true }))
    .flatMap(inside).map((dir) => path.join(dir, system === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell")).find((f) => existsSync(f));
  if (shell) return shell;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const places = system === "darwin" ? [mac, path.join(homedir(), mac), "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    : system === "win32" ? [env.ProgramFiles || "C:\\Program Files", env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, "Google\\Chrome\\Application\\chrome.exe"))
    : (env.PATH || "").split(path.delimiter).flatMap((d) => ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((n) => path.join(d, n)));
  return places.find((f) => existsSync(f)) || places[0];
}
// Chrome's helpers, such as the one for the network, can outlive it for a moment. They are in one group with it, except on Windows.
async function ended({ pid }) {
  if (!pid || process.platform === "win32") return;
  for (let i = 0; i < 200; i++) {
    try { process.kill(-pid, "SIGKILL"); } catch { return; } // none left
    await pause(10);
  }
}
// Something the person or AI who asked can put right. The message says how.
export class Problem extends Error {}

// How many letters differ, for "did you mean".
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
export function similar(name, names) {
  const plain = (s) => s.toLowerCase().replace(/[\s_-]+/g, ""), want = plain(name);
  const far = (s) => { const x = plain(s); return x.includes(want) || want.includes(x) ? 0.2 : distance(want, x) / Math.max(want.length, x.length); };
  return [...new Set(names)].map((s) => [far(s), s]).filter(([d]) => d < 0.6).sort((a, b) => a[0] - b[0]).slice(0, 5).map(([, s]) => s);
}
// A model on the page by name: an STL without .stl, an assembly's folder or id, or a figure.
function find(name, { models, layouts, deleted = [] }) {
  const all = [
    ...models.map((m) => ({ id: m.id, name: m.stem || [m.series, m.label].filter(Boolean).join(" "), where: `${m.title}，${m.source}：${m.file}`, model: m, names: [m.id, m.stem, m.type === "3MF" ? m.stem.replace(/(\.gcode)?\.3mf$/i, "") : undefined, m.label, m.series, m.series && `${m.series} ${m.label}`], rank: (m.kind === "old" ? 2 : 0) + (m.source === "專案" || m.picture ? 0 : 1), at: m.mtime })),
    ...layouts.map((a) => ({ id: a.id, name: a.id, where: `${a.title}，組裝圖`, names: [a.id, a.title, `${a.title} 組裝圖`], rank: 0, at: 0 })),
  ];
  const wanted = name.replace(/\.stl$/i, "").toLowerCase(), hits = all.filter((x) => x.names.some((n) => n?.toLowerCase() === wanted)).sort((a, b) => a.rank - b.rank || b.at - a.at);
  if (hits.length) return { ...hits[0], others: hits.slice(1) };
  if (deleted.some((m) => [m.id, m.stem, m.label, m.series].some((n) => n?.toLowerCase() === wanted))) throw new Problem(`"${name}" is in the page's recycle bin: the owner deleted it`);
  const near = similar(name, all.flatMap((x) => x.names.slice(1).filter(Boolean).concat(x.name.startsWith("asm-") ? x.name : [])));
  throw new Problem(`no model "${name}" on the page${near.length ? `. Similar: ${near.join(", ")}` : ""}. For a file, give its path, ending in .stl`);
}
async function ask(url) {
  let r;
  try { r = await fetch(url + "/api/models?now", { signal: AbortSignal.timeout(20000) }); } catch (e) {
    throw new Problem(e.name === "TimeoutError" ? `the page at ${url} does not answer; look at its log, or give the path of an STL file instead` : `the page is not running at ${url}; start it, or give the path of an STL file instead`);
  }
  if (!r.ok) throw new Problem(`the page at ${url} answered ${r.status}`);
  return r.json();
}
async function readStl(file) {
  const s = await stat(file).catch(() => null);
  if (!s) throw new Problem(`no such file: ${file}`);
  const body = s.isFile() && /\.stl$/i.test(file) && await readFile(file);
  if (!body || !wholeStl(body) || !(body.length > 84 && body.length === 84 + 50 * body.readUInt32LE(80) || body.includes("vertex"))) throw new Problem(`not an STL file, or not a complete one: ${file}`);
}

/** Take pictures of a model.
 *  model:  a name on the page, or the path of an STL file (with a / or ending in .stl)
 *  views:  some of VIEWS. cuts: [{ axis: "x", at: 12.5 }]. at: [x, y, z] with radius: only this spot. All in the file's own mm.
 *          None of these: one sheet with every view. With cuts, views says from where to look at them.
 *  apart, pose, compare: the exploded view, a figure's pose by name, the difference with the previous version. english: labels and notes in English.
 *  out:    folder for the PNG files; a new temporary one if missing. url: the page. signal: stops it early.
 *  A 3MF of which the page has only the picture that is in it gives that picture, and size, low, high, volume and openEdges are missing.
 *  Returns { name, where, others, size, low, high, volume (mm³), openEdges (0: closed), parts, notes, files: [{ file, what }] }. */
export async function takePictures({ model, views = [], cuts = [], at, radius, apart = false, pose = "", compare = false, english = false, out, url = `http://127.0.0.1:${process.env.MODELS_PORT || 8795}`, signal }) {
  const chrome = findChrome();
  const wrong = views.find((x) => !VIEWS.includes(x));
  if (wrong !== undefined) throw new Problem(`no view "${wrong}". Views: ${VIEWS.join(", ")}`);
  if (cuts.some((c) => !["x", "y", "z"].includes(c.axis) || !Number.isFinite(c.at))) throw new Problem("a cut needs an axis and a position, such as x=12.5");
  if (at && !(at.length === 3 && at.every(Number.isFinite))) throw new Problem("--at needs three numbers, such as 10,20,5");
  if (radius !== undefined && !(at && radius > 0)) throw new Problem("--radius needs --at, and must be more than 0");
  if (compare && (apart || pose) || apart && pose) throw new Problem("--apart, --pose and --compare can't be combined");
  if (at && (apart || pose)) throw new Problem("--at can't be combined with --apart or --pose: the parts are not where the file has them");
  if (model.includes("/") && /\.3mf$/i.test(model)) throw new Problem("a 3MF can be shown only when it is on the page: put it in the page's drop folder and give its file name");
  const isFile = model.includes("/") || (/\.stl$/i.test(model) && existsSync(model));
  if (isFile) await readStl(model);
  if (!isFile) {
    const hit = find(model, await ask(url)), m = hit.model;
    if (m?.type && m.busy) throw new Problem(`"${hit.name}" has just been put there and is not ready yet; try again in a moment`);
    if (m?.type && m.picture === "none") throw new Problem(`"${hit.name}" can't be shown. ${ENGLISH_WHY[m.why] || m.why}`);
    if (m?.type === "3MF" && compare) throw new Problem("--compare: earlier versions of a 3MF are not kept");
    if (m?.type && m.picture === "png") {
      if (views.length || cuts.length || at || apart || pose) throw new Problem(`"${hit.name}" can't be seen from a side, cut open or looked at closely: the page has only the picture that is in the file. ${ENGLISH_WHY[m.why] || m.why}`);
      const r = await fetch(`${url}/api/picture/${m.id}.png`, { signal });
      if (!r.ok) throw new Problem(`the page at ${url} answered ${r.status}`);
      const folder = out ? path.resolve(out) : await mkdtemp(path.join(tmpdir(), "model-shot-")), file = path.join(folder, `${hit.name.replace(/[^\p{L}\p{N}._-]+/gu, "_")}.png`);
      await mkdir(folder, { recursive: true });
      await writeFile(file, Buffer.from(await r.arrayBuffer()));
      const what = english ? "the picture in the file" : "檔案裡的圖片";
      return { name: hit.name, where: hit.where, others: hit.others.map(({ id, where }) => ({ id, where })), parts: [], notes: [english ? `This is only the picture that is in the file, so there is no size, volume or view from another side. ${ENGLISH_WHY[m.why] || m.why}.` : `${m.why}，所以只有檔案裡的圖片，沒有尺寸、體積和其他角度`], files: [{ file, what }] };
    }
  }
  if (!existsSync(chrome)) throw new Problem(`Google Chrome is missing: ${chrome}. Install it, or set CHROME to the program of another Chrome or Chromium`);
  const { default: puppeteer, TimeoutError } = await import("puppeteer-core").catch(() => { throw new Problem(`puppeteer-core is missing; run "npm install" in ${import.meta.dirname}`); });

  const work = await mkdtemp(path.join(tmpdir(), "model-shot-work-"));
  let site, browser, open = false, over = false; // promises, so that what is still starting is stopped too
  // puppeteer keeps the program to itself when Chrome does not get as far as answering. Here is every one that was started, with what it says.
  const profile = path.join(work, "profile"), programs = [], giveUp = new AbortController();
  let gone; // called when the program ends
  const seen = ({ process: p }) => process.nextTick(() => {
    if (!p.spawnargs?.includes(`--user-data-dir=${profile}`)) return;
    programs.push(p);
    p.over = new Promise((r) => p.once("close", r));
    p.once("exit", () => gone?.());
    p.stderr?.on("data", (d) => { p.said = ((p.said || "") + d).slice(-4000); });
  });
  subscribe("child_process", seen);
  const why = async (e, late) => {
    const p = programs.at(-1);
    await Promise.race([p?.over, pause(1000)]); // its last words may still be on the way
    const how = late ? "" : p?.signalCode ? `it was ended by ${p.signalCode}` : p?.exitCode ? `it ended with code ${p.exitCode}` : "", said = (p?.said || "").trim().split("\n").at(-1).slice(0, 300);
    return [how || e.message.trim().split("\n")[0], said, !late && process.platform === "darwin" && p?.signalCode === "SIGKILL" && "Chrome may be updating itself; if so, it works again in a minute"].filter(Boolean).join(". ");
  };
  const goOn = () => { if (over) throw new Problem("stopped"); }; // nothing new starts once the cleaning has begun
  const stopped = AbortSignal.any([AbortSignal.timeout(300000), ...(signal ? [signal] : [])]);
  const aborted = new Promise((_, no) => stopped.addEventListener("abort", () => no(signal?.aborted ? signal.reason : new Problem("gave up after 5 minutes")), { once: true }));
  const job = async () => {
    // puppeteer does not notice when Chrome ends between its first answer and its first page, and would wait for the whole minute.
    const start = () => new Promise((ok, no) => {
      gone = () => no(new Error("it closed while it was starting"));
      puppeteer.launch({ executablePath: chrome, headless: true, pipe: true, timeout: 60000, protocolTimeout: 300000, userDataDir: profile, args: CHROME_ARGS, signal: giveUp.signal, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }).then(ok, no);
    });
    // Chrome updates itself on a Mac. While its files are exchanged, which was seen to take a second and a half, macOS ends every Chrome that
    // starts. Another one that starts can end ours too, with the copy it makes. So ours is started once more, when that is over.
    const launched = () => (goOn(), browser = start().catch(async (e) => {
      if (process.platform !== "darwin" || e instanceof TimeoutError) throw e;
      goOn();
      await pause(3000, null, { signal: giveUp.signal }).catch(() => {});
      goOn();
      return start();
    }).then((b) => { open = true; return b; }, async (e) => { throw e instanceof Problem ? e : new Problem(`Google Chrome did not start: ${await why(e, over || e instanceof TimeoutError)}`); }));
    let hit, names = {};
    if (isFile) {
      launched().catch(() => {}); // both take a moment, so start them together
      const stem = path.basename(model).replace(/\.stl$/i, "");
      await mkdir(path.join(work, "models", "file"), { recursive: true });
      await copyFile(model, path.join(work, "models", "file", "model.stl"), constants.COPYFILE_FICLONE);
      await mkdir(path.join(work, "layouts"));
      await Promise.all([["config.json", { roots: [{ label: "檔案", dir: path.join(work, "models"), depth: 1 }], hosts: [] }], ["layouts/layouts.json", []], ["tune.json", []]].map(([name, body]) => writeFile(path.join(work, name), JSON.stringify(body))));
      goOn();
      site = serve(work, { MODELS_QUICK: "1" });
      ({ url } = await site);
      const { models } = await ask(url);
      if (!models.length) throw new Problem(`could not read ${model}`);
      hit = { id: models[0].id, name: stem, where: path.resolve(model), others: [] };
    } else {
      const all = await ask(url);
      names = all.english || {}; // the names of the models
      hit = find(model, all);
      launched().catch(() => {});
    }
    const page = await (await browser).newPage(), errors = [];
    const cantDraw = new Promise((_, no) => page.on("pageerror", (e) => {
      errors.push(e.message);
      if (/WebGL context/.test(e.message)) no(new Problem("Chrome can't draw 3D on this computer: WebGL did not start, with the graphics card or in software. chrome://gpu in that Chrome says why"));
    }));
    cantDraw.catch(() => {}); // it may come when nobody waits for it any more
    await page.evaluateOnNewDocument((lang) => { localStorage.setItem("unit", "mm"); localStorage.setItem("lang", lang); }, english ? "en" : "zh");
    await page.goto(url + "/?shot", { waitUntil: "load" });
    const ready = page.waitForFunction(() => window.viewer, { timeout: 60000, polling: 30 }).catch(() => { throw new Problem(`the page at ${url} can't take pictures; it may be older than this command${errors.length ? ` (${errors[0]})` : ""}`); });
    ready.catch(() => {});
    await Promise.race([ready, cantDraw]);
    const made = await page.evaluate(drawInPage, { id: hit.id, name: isFile ? hit.name : "", views: [...new Set(views)], cuts, at, radius: at ? radius ?? 10 : undefined, apart, pose, compare, words: english ? { ...names, ...ENGLISH } : {} });
    if (made.problem) throw new Problem(made.problem);
    goOn();
    const folder = out ? path.resolve(out) : await mkdtemp(path.join(tmpdir(), "model-shot-")), base = hit.name.replace(/[^\p{L}\p{N}._-]+/gu, "_"), files = [];
    await mkdir(folder, { recursive: true });
    for (const { name, what, png } of made.pictures) {
      const file = path.join(folder, `${[base, name.replace(/[^\p{L}\p{N}._-]+/gu, "_")].filter(Boolean).join("_")}.png`);
      await writeFile(file, Buffer.from(png, "base64"));
      files.push({ file, what });
    }
    return { name: hit.name, where: hit.where, others: hit.others.map(({ id, where }) => ({ id, where })), ...made.facts, notes: [...(hit.model?.stacked === "picture" && hit.model.picture === "glb" ? [english ? "The colours are made of thin layers, so this is only a sheet of the model's size with the predicted picture on it: the volume and the sections are those of the sheet" : "這是疊色，所以只是和模型一樣大的薄板，貼上預測的成品圖；體積和剖面是薄板的"] : []), ...(hit.model?.misses || []).map((x) => (english ? `${ENGLISH_WHY[x] || x}; the 3D view leaves that out` : `${x}，這裡的 3D 沒有畫出來`)), ...made.notes], files };
  };
  const working = job();
  working.catch(() => {});
  try { return await Promise.race([working, aborted]); } finally {
    over = true;
    const close = async (b) => {
      const p = b.process(), late = setTimeout(() => p?.kill("SIGKILL"), 4000);
      await b.close().catch(() => p?.kill("SIGKILL"));
      clearTimeout(late);
    };
    if (!open) giveUp.abort(); // one that is still starting may take a minute to answer
    await Promise.all([browser?.then(close, () => {}), site?.then((s) => s.stop(), () => {})]);
    unsubscribe("child_process", seen);
    await Promise.all(programs.map(ended));
    await Promise.race([working.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); // it may still be writing there
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** `model-tasks shot`: takes the pictures, prints the facts and ends the program. */
export async function shotCommand(options) {
  const stop = new AbortController();
  for (const [name, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(name, () => { process.exitCode = code; stop.abort(new Problem("stopped")); });
  const n = (x, digits = 2) => String(Number(x.toFixed(digits)) || 0);
  try {
    const r = await takePictures({ ...options, signal: stop.signal });
    console.log(`${r.name}（${r.where}）`);
    for (const o of r.others) console.log(`   同名的還有 ${o.id}：${o.where}`);
    if (r.size) console.log(`大小 ${r.size.map((x) => n(x)).join(" × ")} mm（${["X", "Y", "Z"].map((a, k) => `${a} ${n(r.low[k])}~${n(r.high[k])}`).join("，")}）`);
    if (r.size) console.log(`體積 ${n(r.volume / 1000)} cm³`);
    const some = (parts, most) => parts.slice(0, most).map((p) => p.name + (p.times > 1 ? ` ×${p.times}` : "")).join("、") + (parts.length > most ? `，還有 ${parts.length - most} 種` : "");
    if (r.size) console.log(r.openEdges ? `沒有封閉：有 ${r.openEdges} 條邊沒接好${r.parts.length > 1 ? `（${some(r.parts.filter((p) => p.openEdges), 6)}）` : ""}，體積和剖面的填色可能不對` : "封閉");
    if (r.parts.length > 1) console.log(`零件 ${some(r.parts, 12)}`);
    for (const x of r.notes) console.log(`注意：${x}`);
    for (const f of r.files) console.log(`圖（${f.what}）：${f.file}`);
  } catch (e) {
    console.error(e instanceof Problem ? e.message : e);
    process.exitCode ||= 1;
  }
  process.exit(); // an interrupted page load would keep a timer for half a minute
}
