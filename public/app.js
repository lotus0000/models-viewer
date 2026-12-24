import * as THREE from "/vendor/three.module.js";
import { OrbitControls } from "/vendor/OrbitControls.js";
import { STLLoader } from "/vendor/STLLoader.js";

const $ = (s) => document.querySelector(s);
const main = $("main"), info = $("#info"), list = $("#list"), q = $("#q");
let models = [], current = null, mesh = null, radius = 100, token = 0;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
main.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1e22);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
camera.up.set(0, 0, 1);
scene.add(new THREE.HemisphereLight(0xffffff, 0x59626c, 1.8), camera);
const lamp = new THREE.DirectionalLight(0xffffff, 1.8);
lamp.position.set(-1, 1, 1);
camera.add(lamp);
const controls = new OrbitControls(camera, renderer.domElement);
const draw = () => renderer.render(scene, camera);
controls.addEventListener("change", draw);
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = main;
  if (!w || !h) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  draw();
}).observe(main);

const VIEWS = { iso: [1, -1.3, 0.9], top: [0, -0.001, 1], front: [0, -1, 0], side: [1, 0, 0] };
function view(name) {
  const fov = THREE.MathUtils.degToRad(camera.fov) / 2;
  const half = Math.min(fov, Math.atan(Math.tan(fov) * camera.aspect));
  controls.target.set(0, 0, 0);
  camera.position.set(...VIEWS[name]).setLength((radius / Math.sin(half)) * 1.1);
  camera.near = radius / 100;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.update();
  draw();
}
for (const b of document.querySelectorAll("#bar [data-v]")) b.onclick = () => view(b.dataset.v);

// One preview colour for every model, remembered in this browser. The STL itself has no colour.
const COLORS = { 藍: "#5f9fd4", 白: "#eeeeea", 灰: "#8d949b", 黑: "#2a2c2f", 紅: "#cf3f3a", 橘: "#ee8434", 黃: "#efc73c", 綠: "#4ba56a", 紫: "#8662b8", 粉: "#eb9ab6" };
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } }, // storage may be blocked
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* not remembered, still works */ } },
};
const savedColor = store.get("color");
let color = /^#[0-9a-f]{6}$/i.test(savedColor) ? savedColor : COLORS["藍"];
const custom = Object.assign(document.createElement("input"), { type: "color", title: "自訂顏色" });
custom.setAttribute("aria-label", "自訂顏色");
custom.oninput = () => pick(custom.value);
const customBox = document.createElement("label");
customBox.append(custom);
const swatches = Object.entries(COLORS).map(([name, value]) => {
  const b = Object.assign(document.createElement("button"), { title: name, onclick: () => pick(value) });
  b.dataset.color = value;
  b.style.background = value;
  b.setAttribute("aria-label", name);
  return b;
});
$("#colors").append(...swatches, customBox);
const colorBtn = $("#colorbtn"), colorBox = $("#colors");
function showColors(open) {
  colorBox.hidden = !open;
  colorBtn.setAttribute("aria-expanded", open);
  store.set("colorsOpen", open ? "1" : "");
}
colorBtn.onclick = () => showColors(colorBox.hidden);
showColors(store.get("colorsOpen") === "1");
function pick(value) {
  color = value;
  store.set("color", value);
  paint();
}
function paint() {
  const value = color;
  colorBtn.firstChild.style.background = value;
  for (const b of swatches) b.setAttribute("aria-pressed", b.dataset.color === value);
  customBox.classList.toggle("on", !Object.values(COLORS).includes(value));
  custom.value = value;
  const c = new THREE.Color(value);
  // Dark parts get a lighter backdrop so their edges stay visible.
  scene.background.set(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b < 0.06 ? 0x59626c : 0x1b1e22);
  if (mesh) mesh.material.color.copy(c);
  draw();
}

paint();

async function open(m) {
  const mine = ++token;
  current = m.id;
  setScope(m);
  history.replaceState(null, "", "#" + m.id);
  mark();
  info.textContent = `載入 ${m.label}…`;
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; draw(); }
  try {
    const r = await fetch("/api/model/" + m.id);
    if (!r.ok) throw new Error(r.status === 404 ? "檔案已不存在，請重新整理" : "伺服器錯誤 " + r.status);
    const geo = new STLLoader().parse(await r.arrayBuffer());
    if (mine !== token) return geo.dispose();
    geo.computeBoundingBox();
    const s = geo.boundingBox.getSize(new THREE.Vector3());
    if (!(s.length() > 0)) throw new Error("模型是空的");
    geo.center();
    radius = s.length() / 2;
    mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.65, side: THREE.DoubleSide }));
    scene.add(mesh);
    info.replaceChildren(Object.assign(document.createElement("strong"), { textContent: `${m.title}｜${m.label}${m.kind === "main" ? "" : "｜" + KINDS[m.kind]}` }),
      Object.assign(document.createElement("small"), { textContent: `長 ${s.x.toFixed(1)} × 寬 ${s.y.toFixed(1)} × 高 ${s.z.toFixed(1)} mm · ${m.source} · ${m.file}` }));
    view("iso");
  } catch (e) {
    if (mine === token) info.textContent = `打不開 ${m.label}：${e.message}`;
  }
}

const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KINDS = { main: "", test: "試印件", old: "舊版" };
let saved = {};
try { saved = JSON.parse(localStorage.getItem("folders")) || {}; } catch { /* storage may be blocked; use defaults */ }

function item(m) {
  const t = new Date(m.mtime).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const b = el("button", { onclick: () => open(m), title: `${m.source} · ${m.file}` }, m.label, el("small", { textContent: t }));
  b.dataset.id = m.id;
  b.setAttribute("aria-current", m.id === current);
  return b;
}
function folder(key, title, count, byDefault, forced, kids) {
  const d = el("details", { open: forced || (saved[key] ?? byDefault) },
    el("summary", {}, el("span", { textContent: title }), el("em", { textContent: count })), ...kids);
  d.firstChild.onclick = () => { // runs before the toggle, and only on a real click
    if (!key.includes("/")) setScope({ title });
    if (forced) return;
    saved[key] = !d.open;
    try { localStorage.setItem("folders", JSON.stringify(saved)); } catch { /* storage may be blocked; use defaults */ }
  };
  return d;
}
function render() {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = models.filter((m) => {
    const text = `${m.title} ${m.label} ${KINDS[m.kind]} ${m.file} ${m.source}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const forced = words.length > 0;
  const titles = [...new Set(hits.map((m) => m.title))].sort((a, b) => a.localeCompare(b, "zh-TW"));
  list.replaceChildren(...titles.map((title) => {
    const mine = hits.filter((m) => m.title === title);
    const of = (k) => mine.filter((m) => m.kind === k);
    const kids = of("main").map(item);
    for (const k of ["test", "old"]) {
      const ms = of(k);
      if (ms.length) kids.push(folder(`${title}/${k}`, KINDS[k], ms.length, false, forced, ms.map(item)));
    }
    return folder(title, title, mine.length, mine.some((m) => m.id === current), forced, kids);
  }));
  if (!hits.length) list.textContent = models.length ? "找不到符合的模型" : "沒有 STL 模型";
}
function mark() {
  for (const b of list.querySelectorAll("button")) b.setAttribute("aria-current", b.dataset.id === current);
}
// Task list: read only here; the AIs write to it with the model-tasks command.
const taskBtn = $("#taskbtn"), taskPanel = $("#taskpanel");
const STATUS = { doing: "進行中", review: "待 review", todo: "待辦", done: "完成" };
const TYPES = { add: "新增", change: "修改", review: "Review", note: "備註" };
const opened = new Set();
let lastTasks = "", tasks = [], scope = null, showAll = false;
// scope is the model being viewed, or { title } after clicking a whole folder.
function setScope(s) { scope = s; showAll = false; renderTasks(); }
const inScope = (t) => showAll || !scope ||
  (t.project === scope.title && (!scope.stem || !t.models.length || t.models.includes(scope.stem)));
const when = (at) => new Date(at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
function fold(key, title, right, kids) {
  const d = el("details", { open: opened.has(key) }, el("summary", {}, el("span", { textContent: title }), el("em", { textContent: right })), ...kids);
  d.ontoggle = () => { d.open ? opened.add(key) : opened.delete(key); };
  return d;
}
function renderTasks() {
  const last = (t) => t.log.at(-1);
  const mine = tasks.filter(inScope);
  const rows = (s) => mine.filter((t) => t.status === s).sort((a, b) => Date.parse(last(b).at) - Date.parse(last(a).at)).map((t) =>
    fold(t.id, t.title, STATUS[t.status], [...t.log].reverse().map((e) =>
      el("p", {}, el("small", { textContent: `${e.by} · ${TYPES[e.type] || e.type} · ${when(e.at)}` }), e.text || ""))));
  const open = ["doing", "review", "todo"].flatMap(rows), done = rows("done");
  taskBtn.textContent = `任務 ${open.length}`;
  const where = showAll || !scope ? "全部任務" : scope.label || scope.title;
  const head = el("div", { id: "taskhead" }, el("strong", { textContent: where }));
  if (scope) head.append(el("button", { textContent: showAll ? "只看選取的" : "看全部", onclick: () => { showAll = !showAll; renderTasks(); } }));
  taskPanel.replaceChildren(head, ...(open.length ? open : [el("p", { textContent: "沒有未完成的任務" })]),
    ...(done.length ? [fold("done", "已完成", done.length, done)] : []));
}
async function loadTasks() {
  try {
    const r = await fetch("/api/tasks");
    if (!r.ok) throw new Error(r.status);
    const text = await r.text();
    if (text === lastTasks) return;
    tasks = JSON.parse(text);
    lastTasks = text;
    renderTasks();
  } catch {
    taskBtn.textContent = "任務（讀取失敗）";
    lastTasks = "";
  }
}
taskBtn.onclick = () => {
  taskPanel.hidden = !taskPanel.hidden;
  taskBtn.setAttribute("aria-expanded", !taskPanel.hidden);
  if (!taskPanel.hidden) loadTasks();
};
loadTasks();
setInterval(() => { if (!document.hidden) loadTasks(); }, 20000);

q.oninput = render;

try {
  const r = await fetch("/api/models");
  if (!r.ok) throw new Error(r.status);
  models = await r.json();
  const first = models.find((m) => "#" + m.id === location.hash) ||
    models.filter((m) => m.kind === "main").sort((a, b) => b.mtime - a.mtime)[0] || models[0];
  current = first?.id;
  render();
  if (first) open(first);
} catch (e) {
  list.textContent = "無法載入清單，請重新整理（登入可能已過期）";
}
