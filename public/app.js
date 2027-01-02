import * as THREE from "/three.js";
import { el, lang, learn, len, said, sized, store, t, translate, unit, when } from "/base.js";
import { openSettings, reopenSettings } from "/settings.js";
import { bend, crossing, ends, follow, gather, meant, places, put as putAt, settle, within } from "/twist.js";

const $ = (s) => document.querySelector(s);
translate(document.body);
const main = $("main"), info = $("#info"), list = $("#list"), q = $("#q");
let models = [], current = null, shown = null, radius = 100, token = 0, openModel = null, picked = null;
let binned = [], gone = [], binProblem = "", trashDays = 0; // the recycle bin, and what was deleted for good
let drop = null; // the folders in which the owner puts files, when the server has any
let absent = {}; // what is not installed, in words, when started with one command

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.localClippingEnabled = true;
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
const controls = new THREE.OrbitControls(camera, renderer.domElement);
// Many changes in one frame cost one drawing.
let due = 0;
const drawNow = () => { cancelAnimationFrame(due); due = 0; renderer.render(scene, camera); paintMarks(); };
const draw = () => { due ||= requestAnimationFrame(drawNow); };
controls.addEventListener("change", draw);
// How much of the space around the model fits in the narrower direction of the picture.
const slope = () => Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), reach = (free = 1) => Math.sin(Math.atan(slope() * Math.min(free, camera.aspect)));
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = main;
  if (!w || !h) return;
  const before = reach();
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  camera.position.sub(controls.target).multiplyScalar(before / reach()).add(controls.target); // as much of the model stays in sight
  drawNow(); // resizing clears the picture
}).observe(main);

const VIEWS = { iso: [1, -1.3, 0.9], top: [0, -0.001, 1], front: [0, -1, 0], side: [1, 0, 0], bottom: [0, -0.001, -1], figure: [1, -0.6, 0.35], above: [0, -0.22, 1] };
const firstView = (m) => (m && Object.hasOwn(VIEWS, m.view) ? m.view : m?.figure ? "figure" : m?.picture ? "top" : "iso");
function fit(direction) {
  const covered = twisting ? Math.min(0.4, 190 / main.clientHeight) : 0; // by the sliders
  controls.target.set(0, 0, 0);
  camera.position.copy(direction).setLength((radius / reach(1 - covered)) * 1.1);
  camera.near = radius / 100;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.update();
  if (covered) { // the model goes in the middle of what is left
    const down = new THREE.Vector3(0, -covered * camera.position.length() * slope(), 0).applyQuaternion(camera.quaternion);
    controls.target.add(down);
    camera.position.add(down);
    controls.update();
  }
  camera.updateMatrixWorld(); // a click may come before the next drawing
  draw();
}
function view(name) {
  const own = name === "front" && models.find((m) => m.id === current)?.front;
  fit(new THREE.Vector3(...(own || VIEWS[name])));
}
for (const b of document.querySelectorAll("#views [data-v]")) b.onclick = () => view(b.dataset.v);

// Each printable model keeps its own preview colour in this browser. The STL itself has no colour.
// An older single "color" key is still the fallback for models that have no colour of their own.
const COLORS = [["藍", "#5f9fd4"], ["白", "#eeeeea"], ["灰", "#8d949b"], ["黑", "#2a2c2f"], ["紅", "#cf3f3a"], ["橘", "#ee8434"], ["黃", "#efc73c"], ["綠", "#4ba56a"], ["紫", "#8662b8"], ["粉", "#eb9ab6"]];
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (value) => (HEX.test(value) ? value.toLowerCase() : null);
const fallbackColor = () => hex(store.get("color")) || COLORS[0][1];
const colorOf = (id) => hex(store.get("color:" + id)) || fallbackColor();
const colorsOf = (m) => (m?.parts ? [...new Set(m.parts.map((p) => colorOf(p.model.id)))] : []);
let color = fallbackColor();
const custom = Object.assign(document.createElement("input"), { type: "color", title: t("自訂顏色") });
custom.setAttribute("aria-label", t("自訂顏色"));
custom.oninput = () => pick(custom.value);
const customBox = document.createElement("label");
customBox.append(custom);
const swatches = COLORS.map(([name, value]) => {
  const b = Object.assign(document.createElement("button"), { title: t(name), onclick: () => pick(value) });
  b.dataset.color = value;
  b.style.background = value;
  b.setAttribute("aria-label", t(name));
  return b;
});
$("#colors").append(...swatches, customBox);
const colorBtn = $("#colorbtn"), colorBox = $("#colors");
// A button that opens and closes a row of choices, remembered in this browser.
function foldable(button, box, key) {
  const show = (open) => {
    box.hidden = !open;
    button.setAttribute("aria-expanded", open);
    store.set(key, open ? "1" : "");
  };
  button.onclick = () => show(box.hidden);
  show(store.get(key) === "1");
}
foldable(colorBtn, colorBox, "colorsOpen");
foldable($("#viewbtn"), $("#views"), "viewsOpen");
function shownColor(m = openModel) {
  if (!m || m.picture) return fallbackColor();
  if (m.parts) {
    if (picked && m.id === openModel?.id) return colorOf(picked.userData.model.id);
    const colors = colorsOf(m);
    return colors.length === 1 ? colors[0] : null; // mixed parts have no single swatch
  }
  return colorOf(m.id);
}
function pick(value) {
  value = hex(value);
  if (!value || !openModel || openModel.picture) return;
  if (openModel.parts) {
    // A selected part keeps its own colour; with none selected, every part of the assembly takes this colour.
    if (picked) store.set("color:" + picked.userData.model.id, value);
    else for (const p of openModel.parts) store.set("color:" + p.model.id, value);
  } else store.set("color:" + openModel.id, value);
  color = value;
  paint();
}
// In an assembly each kind of part gets its own shade of that part's colour, so matching colours stay distinct.
const SHADES = [1, 0.7, 0.85, 0.55];
function tint(group, value, uniform = false) {
  const own = Boolean(group.userData.assembly) && !uniform;
  for (const x of group.children) {
    const hexValue = x.userData.fixed || (own ? colorOf(x.userData.model.id) : value);
    const c = new THREE.Color(hexValue);
    if (!x.userData.fixed) c.multiplyScalar(SHADES[x.userData.kind % SHADES.length]);
    x.material.color.copy(c);
    x.children[0]?.material.color.copy(x.userData.fixed ? new THREE.Color(value) : c).lerp(new THREE.Color("#ffb454"), 0.65);
  }
}
function dark(value) {
  const c = new THREE.Color(value);
  // Dark parts get a lighter backdrop so their edges stay visible.
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b < 0.06;
}
function backdrop(value) {
  return dark(value) ? "#59626c" : "#1b1e22";
}
function paintThumbs() {
  for (const b of list.querySelectorAll("button")) {
    const m = models.find((x) => x.id === b.dataset.id);
    if (!m || m.picture) continue;
    const colors = m.parts ? colorsOf(m) : [colorOf(m.id)];
    const value = colors.length === 1 ? colors[0] : fallbackColor();
    b.style.setProperty("--model", value);
    b.style.setProperty("--back", colors.some(dark) ? "#59626c" : backdrop(value));
  }
}
function paint() {
  const mixed = Boolean(openModel?.parts && !picked && shownColor() === null);
  const value = mixed ? null : shownColor();
  color = value;
  if (mixed) {
    colorBtn.firstChild.style.background = `linear-gradient(135deg, ${colorsOf(openModel).join(",")})`;
    for (const b of swatches) b.setAttribute("aria-pressed", "false");
    customBox.classList.remove("on");
  } else {
    colorBtn.firstChild.style.background = value;
    for (const b of swatches) b.setAttribute("aria-pressed", b.dataset.color === value);
    customBox.classList.toggle("on", !COLORS.some(([, v]) => v === value));
    custom.value = value;
  }
  if (openModel?.picture) scene.background.set("#1b1e22");
  else if (openModel?.parts) scene.background.set(colorsOf(openModel).some(dark) ? "#59626c" : backdrop(value || fallbackColor()));
  else scene.background.set(backdrop(value || fallbackColor()));
  if (shown) tint(shown, value || fallbackColor());
  paintThumbs();
  draw();
}

paint();

const time = (s) => { const min = Math.round(s.seconds / 60), h = Math.floor(min / 60); return h ? t("{h} 小時 {m} 分", { h, m: min % 60 }) : t("{m} 分", { m: min }); };
function printInfo(m) {
  const line = (textContent, warn) => el("small", { textContent, className: warn ? "warn" : "" });
  const [s] = m.slices, many = m.slices.length > 1;
  if (!s) return [line([t("還沒有切片檔，無法估計列印時間"), said(absent.slicer)].filter(Boolean).join(t("。")))];
  return [el("div", { className: "facts" },
    ...m.slices.map((x) => line(`${x.copies > 1 || many ? t("{n} 件：", { n: x.copies }) : ""}${t("列印約 {time}", { time: time(x) })} · ${x.grams < 10 ? x.grams.toFixed(1) : x.grams.toFixed(0)} g ${x.filament}`)),
    line(`${t("{n} 層壁", { n: s.walls })} · ${t("{n} 層底", { n: s.bottoms })} · ${t("層高 {n} mm", { n: s.layer })} · ${s.support ? t("要支撐") : t("免支撐")} · ${s.printer} · ${s.plate}`),
    ...(m.slices.some((x) => x.stale) ? [line(t("切片檔比模型舊，請重新切片再印"), true)] : []))];
}
// Every button of a model in one block; the file you print from comes first.
function actions(m) {
  const many = m.slices.length > 1;
  const links = m.type && m.picture ? [[`/api/model/${m.id}?download`, m.type === "3MF" ? t("下載 3MF") : t("下載 STL")]] : m.picture
    ? [m.print && [`/api/picture/${m.id}.print`, t("下載列印檔")], m.slices[0] && [`/api/picture/${m.id}.gcode`, t("下載切片檔")]].filter(Boolean)
    : [...m.slices.map((x) => [`/api/slice/${x.id}`, (x.stale ? t("下載舊切片檔") : t("下載切片檔")) + (x.copies > 1 || many ? t("（{n} 件）", { n: x.copies }) : ""), x.stale]), [`/api/model/${m.id}?download`, t("下載 STL")]];
  return el("div", { className: "acts" }, ...links.map(([href, textContent, stale], i) => el("a", { href, textContent, download: "", className: i || stale ? "" : "main" })), ...printsButton(m));
}

// Shapes already loaded stay in memory, so going back to a model or opening an assembly is instant.
const shapes = new Map();
function loadGeometry(v) {
  const had = shapes.get(v);
  shapes.delete(v); // move to the end: the front is the longest unused
  const shape = had || fetchGeometry(v);
  shapes.set(v, shape);
  if (!had) shape.catch(() => shapes.delete(v));
  if (shapes.size > 60) shapes.delete(shapes.keys().next().value);
  return shape;
}
async function fetchGeometry(v) {
  const r = await fetch("/api/" + (v.startsWith("tune/") ? v : "mesh/" + v));
  if (!r.ok) throw new Error(v.startsWith("tune/") && r.status < 500 ? said(await r.text()) : r.status === 404 ? t("檔案已更新或不存在，請按「更新」") : t("伺服器錯誤 {n}", { n: r.status }));
  const buffer = await r.arrayBuffer(), [count, triangles] = new Uint32Array(buffer, 0, 2), end = 8 + count * 12;
  const points = new Float32Array(buffer, 8, count * 3), order = new (count > 65535 ? Uint32Array : Uint16Array)(buffer, end, triangles * 3);
  const p = new Float32Array(triangles * 9);
  for (let i = 0; i < order.length; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = points[order[i] * 3 + k];
  const geo = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  if (!(geo.boundingBox.getSize(new THREE.Vector3()).length() > 0)) throw new Error(t("模型是空的"));
  return geo;
}
// The child is the cut surface: where a section opens a solid you look at the inside of its far
// walls, so painting those inner faces one flat colour makes the cut look filled.
function solid(geometry, userData) {
  const x = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.65, side: THREE.DoubleSide }));
  const inside = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.BackSide }));
  inside.visible = false;
  x.userData = userData;
  return x.add(inside);
}
// Lumina's colour preview (GLB: metres, Y up) as parts in mm, Z up. Only what Lumina writes is supported.
async function loadPicture(m) {
  const r = await fetch(`/api/picture/${m.id}.${m.picture}?v=${m.v}&at=${stampOf(m)}`);
  if (!r.ok) throw new Error(r.status === 404 ? t("檔案已不存在，請重新整理") : t("伺服器錯誤 {n}", { n: r.status }));
  const texture = async (blob, how) => {
    const t = new THREE.Texture(await createImageBitmap(blob, how));
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  if (m.picture === "png") { // no 3D preview: show the picture as a flat card
    const map = await texture(await r.blob(), { premultiplyAlpha: "none" }), w = m.size?.width || 60, g = new THREE.PlaneGeometry(w, (w * map.image.height) / map.image.width);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    return [{ geometry: g.toNonIndexed(), map, clear: true }];
  }
  const buffer = await r.arrayBuffer(), view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error(t("預覽檔格式不對"));
  const jsonSize = view.getUint32(12, true), doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const bytes = (v) => new Uint8Array(buffer, 28 + jsonSize + (v.byteOffset || 0), v.byteLength);
  const read = (i) => {
    const a = doc.accessors[i], b = bytes(doc.bufferViews[a.bufferView]), n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    return new { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType](b.slice(a.byteOffset || 0).buffer, 0, n);
  };
  // A figure has a mesh for each part (its name, and in `extras.apart` how far it moves, in mm with Z up), with one shape per colour.
  // A figure with joints also has them, and a few poses, in the file's own `extras`; `extras.joint` of a part is the one it hangs on.
  // `extras.chain` of a part is the chain it is, with `extras.link` for each of its shapes. See twist.js.
  const all = await Promise.all(doc.meshes.flatMap((mesh) => mesh.primitives.map(async (p) => {
    const g = new THREE.BufferGeometry(), pbr = doc.materials[p.material].pbrMetallicRoughness;
    const turned = (i, scale) => { const s = read(i), o = new Float32Array(s.length); for (let k = 0; k < s.length; k += 3) { o[k] = s[k] * scale; o[k + 1] = -s[k + 2] * scale; o[k + 2] = s[k + 1] * scale; } return new THREE.BufferAttribute(o, 3); };
    g.setAttribute("position", turned(p.attributes.POSITION, 1000));
    if (p.attributes.NORMAL !== undefined) g.setAttribute("normal", turned(p.attributes.NORMAL, 1));
    if (p.attributes.TEXCOORD_0 !== undefined) g.setAttribute("uv", new THREE.BufferAttribute(read(p.attributes.TEXCOORD_0), 2));
    g.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
    const image = pbr.baseColorTexture && doc.images[doc.textures[pbr.baseColorTexture.index].source];
    const geometry = g.toNonIndexed();
    if (!geometry.attributes.normal) geometry.computeVertexNormals(); // flat faces
    return { geometry, part: mesh.extras?.apart && mesh, link: p.extras?.link, map: image && await texture(new Blob([bytes(doc.bufferViews[image.bufferView])], { type: image.mimeType })),
      color: pbr.baseColorFactor && "#" + new THREE.Color(...pbr.baseColorFactor.slice(0, 3)).getHexString() };
  })));
  return Object.assign(all, { rig: doc.extras?.joints && { poses: {}, turned: {}, ...doc.extras } });
}
// One group for a single model or a whole assembly.
const ALONE = [{ at: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], apart: [0, 0, 0] }];
async function build(m) {
  if (m.picture === "none") throw new Error(said(m.why)); // no thumbnail either
  if (m.picture) {
    const group = new THREE.Group(), pieces = await loadPicture(m);
    group.userData.rig = pieces.rig;
    for (const { geometry, map, part, link, color: own, clear } of pieces) {
      const x = solid(geometry, { kind: 0, place: { ...ALONE[0], ...part?.extras }, part, link, model: m, fixed: own || "#ffffff" });
      if (map) x.material.map = map;
      if (clear) x.material.transparent = true; // what the picture leaves open shows the backdrop
      group.add(x);
    }
    arrange(group, false);
    return group;
  }
  const parts = m.parts || [{ model: m, places: ALONE }];
  const geos = await Promise.all(parts.map((p) => loadGeometry(p.model.v)));
  const group = new THREE.Group();
  parts.forEach((p, kind) => {
    for (const place of p.places) {
      const x = solid(geos[kind], { kind, place, model: p.model });
      const [a, b, c, d, e, f, g, h, i] = place.rot;
      x.setRotationFromMatrix(new THREE.Matrix4().set(a, b, c, 0, d, e, f, 0, g, h, i, 0, 0, 0, 0, 1));
      group.add(x);
    }
  });
  arrange(group, false);
  return group;
}
// Put the parts together or apart, centre the result, and return its size. Together, a figure with joints stands the way they are turned.
function arrange(group, apart) {
  group.position.set(0, 0, 0);
  const { rig } = group.userData;
  for (const x of group.children) {
    if (rig) x.quaternion.identity();
    x.position.set(...x.userData.place.at.map((v, i) => v + (apart ? x.userData.place.apart[i] : 0)));
  }
  if (rig && !apart) pose(group);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group), size = box.getSize(new THREE.Vector3());
  box.getCenter(group.position).negate();
  group.updateMatrixWorld(true);
  group.userData.radius = size.length() / 2;
  group.userData.size = size;
  return size;
}
function pose({ children, userData: { rig } }) {
  rig.at = places(rig.joints, rig.turned, rig.body);
  rig.bent = Object.fromEntries(Object.entries(rig.chains || {}).map(([name, chain]) => [name, bend(chain, rig.at)]));
  for (const x of children) {
    const { joint = "", chain, still } = x.userData.part.extras;
    if (!still) new THREE.Matrix4().set(...(chain ? rig.bent[chain].links[x.userData.link] : rig.at[joint]), 0, 0, 0, 1).decompose(x.position, x.quaternion, x.scale);
  }
}
function dispose(group) {
  group.traverse((x) => { x.geometry?.dispose(); x.material?.map?.dispose(); x.material?.dispose(); });
}

const apartBtn = $("#apart");
const isApart = () => apartBtn.getAttribute("aria-pressed") === "true";
apartBtn.onclick = () => { if (shown) setApart(!isApart()); };
function setApart(apart, name = "", own) {
  apartBtn.setAttribute("aria-pressed", apart);
  const { rig } = shown.userData;
  if (rig) Object.assign(rig, { body: undefined, turned: {} }, structuredClone(own || rig.poses[name]));
  if (apart && twisting) setTwisting(false);
  arrange(shown, apart);
  radius = shown.userData.radius;
  clearPoints();
  applyCut();
  fit(camera.position.clone().sub(controls.target));
  namePose(own ? OWN : name);
}

// A figure with joints goes through its poses, and back to how it was made.
const poseBtn = $("#pose"), OWN = "own"; // turned by hand
function namePose(name) {
  poseBtn.value = name;
  poseBtn.textContent = name ? t("姿勢：{name}", { name: name === OWN ? t("自訂") : said(name) }) : t("姿勢");
  if (twisting) showJoint();
}
poseBtn.onclick = () => {
  if (!shown) return;
  const all = ["", ...Object.keys(shown.userData.rig.poses)];
  setApart(false, all[(all.indexOf(poseBtn.value) + 1) % all.length]);
};

// Twist: drag a part and its joint turns with it, as far as it really can. The sliders do the same, one for each way the joint turns.
const twistBtn = $("#twist"), twister = $("#twister");
let twisting = false, joint = "", grabbed = null;
function setTwisting(on) {
  twisting = on;
  if (on) {
    if (measuring) setMeasuring(false);
    if (marking) setMarking(false);
    if (picked) choose(null);
    if (isApart()) setApart(false);
    makeRoom();
  }
  joint = "";
  twistBtn.setAttribute("aria-pressed", on);
  main.classList.toggle("twisting", on);
  twister.hidden = !on;
  showJoint();
}
twistBtn.onclick = () => { setTwisting(!twisting); fit(camera.position.clone().sub(controls.target)); };
function showJoint() {
  const rig = shown?.userData.rig, on = twisting && rig;
  if (on) rig.gathered ||= gather(shown.children.flatMap(({ geometry, userData: { part: { extras: { joint = "", chain, still } } } }) => (chain || still ? [] : [{ joint, points: geometry.attributes.position.array }])));
  const bumped = on ? crossing(rig.joints, rig.at, rig.gathered) : [];
  const tight = on ? Object.keys(rig.bent).filter((name) => rig.bent[name].tight) : [];
  if (rig) for (const x of shown.children) {
    const { joint: name = "", chain, still } = x.userData.part.extras;
    x.material.emissive.set((chain ? tight.includes(chain) : !still && bumped.some((b) => b.includes(name))) ? 0x8a1500 : on && joint && name === joint ? 0x7a5200 : 0);
  }
  if (!on) return draw();
  const own = rig.joints[joint] || { turns: [] }, { turns } = own, now = turns.map((_, i) => rig.turned[joint]?.[i] || 0), end = ends(own, now);
  if (twister.dataset.joint !== joint || !twister.firstChild) { // the sliders stay while one is held
    twister.dataset.joint = joint;
    twister.replaceChildren(el("div", {}, el("strong", { textContent: joint ? said(joint) : t("拖曳零件，它的關節就會跟著轉") }), ...(joint ? [el("button", { type: "button", textContent: t("轉回原位"), onclick: () => turnTo(turns.map(() => 0)) })] : [])),
      ...turns.map((x) => el("label", {}, said(x.name), el("input", { type: "range", min: x.min, max: x.max, step: x.step || 0.5, oninput: () => turnTo([...twister.querySelectorAll("input")].map((i) => Number(i.value))) }), el("output"))), el("small", { role: "status" }));
  }
  twister.querySelectorAll("label").forEach((l, i) => {
    l.querySelector("input").value = now[i];
    l.querySelector("output").textContent = `${Math.round(now[i])}°` + (end[i] ? t("（到底）") : "");
  });
  const wrong = [...bumped.map(([a, b]) => t("{a}碰到{b}，實物轉不到這裡", { a: said(a) || t("身體"), b: said(b) || t("身體") })), ...tight.map((a) => t("{a}拉緊了，實物轉不到這裡", { a: said(a) }))];
  twister.lastChild.textContent = (wrong[0] || "") + (wrong.length > 1 ? t("（還有 {n} 處）", { n: wrong.length - 1 }) : "");
  draw();
}
function turnTo(angles) {
  const { rig } = shown.userData;
  rig.turned[joint] = settle(rig.joints[joint], angles);
  pose(shown);
  shown.updateMatrixWorld(true);
  if (cut.on) applyCut();
  namePose(OWN);
}
main.addEventListener("pointerdown", (e) => { // before the camera's own controls, which move the view when no joint is grabbed
  if (!twisting || e.target !== renderer.domElement) return;
  const u = e.isPrimary && !e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && under(e), name = u && u.mesh.userData.part.extras.joint;
  grabbed = name ? { spot: u.mesh.worldToLocal(u.point.clone()).toArray(), angles: within(shown.userData.rig.joints[name], shown.userData.rig.turned[name] || []), from: [e.clientX, e.clientY] } : null; // a second finger moves the view
  controls.enableRotate = !grabbed;
  if (!name || name === joint) return;
  joint = name;
  showJoint();
}, true);
renderer.domElement.addEventListener("pointermove", (e) => {
  if (!grabbed || !e.isPrimary) return;
  if (grabbed.from && Math.hypot(e.clientX - grabbed.from[0], e.clientY - grabbed.from[1]) < 4) return; // a click only picks the joint
  grabbed.from = null;
  const { rig } = shown.userData, box = renderer.domElement.getBoundingClientRect();
  const seen = (angles) => {
    const p = shown.localToWorld(new THREE.Vector3(...putAt(places(rig.joints, { ...rig.turned, [joint]: angles }, rig.body)[joint], grabbed.spot))).project(camera);
    return [((p.x + 1) / 2) * box.width + box.left, ((1 - p.y) / 2) * box.height + box.top];
  };
  const own = rig.joints[joint], to = [e.clientX, e.clientY];
  grabbed.turns ||= meant(own, grabbed.angles, seen, to);
  turnTo(follow(own, grabbed.angles, seen, to, grabbed.turns));
});
for (const type of ["pointerup", "pointercancel"]) renderer.domElement.addEventListener(type, () => {
  if (!grabbed) return;
  grabbed = null;
  controls.enableRotate = true;
});

// Clicking (not dragging) a part of an assembly shows which one it is.
let pressed = null;
const whole = (x) => (x?.userData.part ? shown.children.filter((y) => y.userData.part === x.userData.part) : x ? [x] : []);
function choose(x) {
  for (const y of whole(picked)) y.material.emissive.set(0);
  picked = x;
  for (const y of whole(x)) y.material.emissive.set(0x7a5200);
  const name = info.querySelector("summary i");
  if (name) name.textContent = x ? "｜" + said(x.userData.part?.name || x.userData.model.label) : "";
  for (const b of info.querySelectorAll("[data-id]")) b.setAttribute("aria-current", b.dataset.id === x?.userData.model.id);
  if (shown?.userData.assembly) { color = shownColor(); paint(); } else draw();
}
renderer.domElement.addEventListener("pointerdown", (e) => {
  pressed = e.isPrimary ? [e.clientX, e.clientY] : null;
  if (!marking || !tracing) return;
  stroke = e.isPrimary && e.button === 0 ? startStroke(e) : null; // a second finger moves the view instead
  draw();
});
renderer.domElement.addEventListener("pointermove", (e) => { if (stroke && e.isPrimary) growStroke(e); });
renderer.domElement.addEventListener("pointercancel", () => { stroke = null; draw(); });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (stroke && e.isPrimary) return endStroke();
  if (!pressed || !shown || twisting || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
  if (measuring) return addPoint(probe(e));
  if (marking) return e.button === 0 && !tracing ? addMark(under(e)) : undefined;
  if (!apartBtn.hidden) choose(probe(e)?.mesh || null);
});

// Double click: a part of an assembly opens, anything else puts the view back.
const resetView = () => { if (shown) view(firstView(openModel)); };
renderer.domElement.addEventListener("dblclick", (e) => {
  if (measuring || marking || twisting || !shown) return;
  const part = shown.userData.assembly && probe(e)?.mesh;
  if (part) open(part.userData.model); else resetView();
});

// Section: hide everything on one side of a plane. Positions are in the centred view, in mm.
const cut = { on: false, axis: 2, at: 0.5, flip: false }, plane = new THREE.Plane();
const cutLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff }));
cutLines.frustumCulled = false;
scene.add(cutLines);
const solids = () => (shown ? shown.children.filter((x) => x.visible && !x.userData.ghost) : []);
function applyCut() {
  $("#section").setAttribute("aria-pressed", cut.on);
  $("#cut").hidden = !cut.on;
  for (const b of document.querySelectorAll("[data-axis]")) b.setAttribute("aria-pressed", Number(b.dataset.axis) === cut.axis);
  cutLines.visible = cut.on;
  if (!shown) return draw();
  const size = shown.userData.size.getComponent(cut.axis), at = (cut.at - 0.5) * size;
  // Start by removing the side that faces the usual view: right, front or top.
  const keep = (cut.axis === 1 ? 1 : -1) * (cut.flip ? -1 : 1);
  plane.normal.set(0, 0, 0).setComponent(cut.axis, keep);
  plane.constant = -keep * at;
  $("#cutpos").textContent = sized(cut.at * size, 2);
  for (const x of shown.children) {
    x.material.clippingPlanes = cut.on ? [plane] : null;
    if (!x.children[0]) continue;
    x.material.side = cut.on ? THREE.FrontSide : THREE.DoubleSide;
    x.children[0].visible = cut.on;
    x.children[0].material.clippingPlanes = cut.on ? [plane] : null;
  }
  const lines = [];
  if (cut.on) {
    for (const x of solids()) {
      const p = x.geometry.attributes.position.array, e = x.matrixWorld.elements, row = cut.axis;
      const [ex, ey, ez] = [e[row], e[row + 4], e[row + 8]], shift = e[row + 12] - at;
      for (let i = 0; i < p.length; i += 9) {
        const da = p[i] * ex + p[i + 1] * ey + p[i + 2] * ez + shift, db = p[i + 3] * ex + p[i + 4] * ey + p[i + 5] * ez + shift, dc = p[i + 6] * ex + p[i + 7] * ey + p[i + 8] * ez + shift;
        if (da >= 0 === db >= 0 && db >= 0 === dc >= 0) continue; // most triangles are not on the plane
        const d = [da, db, dc];
        for (let k = 0; k < 3; k++) {
          const n = (k + 1) % 3;
          if (d[k] >= 0 === d[n] >= 0) continue;
          const t = d[k] / (d[k] - d[n]), a = i + k * 3, b = i + n * 3;
          const [px, py, pz] = [0, 1, 2].map((c) => p[a + c] + (p[b + c] - p[a + c]) * t);
          for (let r = 0; r < 3; r++) lines.push(e[r] * px + e[r + 4] * py + e[r + 8] * pz + e[r + 12]);
        }
      }
    }
  }
  cutLines.geometry.dispose();
  cutLines.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  draw();
}
const changeCut = (change) => { Object.assign(cut, change); clearPoints(); applyCut(); };
// On a phone the details would cover the model.
const makeRoom = () => { const box = info.querySelector("details"); if (box && innerWidth < 1100) box.open = false; };
$("#section").onclick = () => { changeCut({ on: !cut.on }); if (cut.on) makeRoom(); };
$("#cutflip").onclick = () => changeCut({ flip: !cut.flip });
let sliding = 0;
$("#cutat").oninput = (e) => { sliding ||= requestAnimationFrame(() => { sliding = 0; changeCut({ at: e.target.value / 1000 }); }); };
for (const b of document.querySelectorAll("[data-axis]")) b.onclick = () => changeCut({ axis: Number(b.dataset.axis) });

// Measuring: two clicks give a distance. Clicks near a corner, or near a section outline, snap to it.
let measuring = false, points = [];
const readout = $("#readout");
const marks = new THREE.Group();
marks.add(new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffc46b, depthTest: false, transparent: true })),
  new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffc46b, size: 9, sizeAttenuation: false, depthTest: false, transparent: true })));
for (const x of marks.children) { x.frustumCulled = false; x.renderOrder = 9; }
scene.add(marks);
function showPoints() {
  for (const x of marks.children) { x.geometry.dispose(); x.geometry = new THREE.BufferGeometry().setFromPoints(points.map((p) => p.point)); }
  marks.visible = points.length > 0;
  readout.hidden = !measuring;
  const [a, b] = points;
  if (!a) readout.textContent = t("點模型上的第一點");
  else if (!b) readout.textContent = (a.thick ? t("這裡厚 {size}。", { size: sized(a.thick) }) : "") + t("再點第二點量距離");
  else {
    const d = b.point.clone().sub(a.point);
    readout.textContent = t("距離 {size}（左右 {x}、前後 {y}、上下 {z}）", { size: sized(d.length()), x: len(Math.abs(d.x)), y: len(Math.abs(d.y)), z: len(Math.abs(d.z)) });
  }
  draw();
}
function clearPoints() { points = []; showPoints(); }
function addPoint(p) {
  if (!p) return;
  points = points.length === 1 ? [points[0], p] : [p];
  showPoints();
}
function setMeasuring(on) {
  measuring = on;
  $("#measure").setAttribute("aria-pressed", on);
  main.classList.toggle("measuring", on);
  if (on && marking) setMarking(false);
  if (on && twisting) setTwisting(false);
  if (on && picked) choose(null);
  if (on) makeRoom();
  clearPoints();
}
$("#measure").onclick = () => setMeasuring(!measuring);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("dialog[open]")) return;
  if (measuring) setMeasuring(false); else openTasks(false); // unsaved words are kept
});

// What is under the pointer, as the eye sees it: hidden parts and the removed side don't count.
function under(e) {
  const r = renderer.domElement.getBoundingClientRect(), caster = new THREE.Raycaster();
  caster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
  const hit = caster.intersectObjects(solids(), true).find((h) => h.object.visible && (!cut.on || plane.distanceToPoint(h.point) > -1e-4));
  if (!hit) return null;
  const onCut = cut.on && hit.object.material.side === THREE.BackSide;
  const mesh = onCut ? hit.object.parent : hit.object;
  const point = onCut ? caster.ray.intersectPlane(plane, new THREE.Vector3()) : hit.point;
  if (!point) return null;
  const normal = onCut ? plane.normal.clone().negate() : hit.face.normal.clone().transformDirection(mesh.matrixWorld);
  return { mesh, point, normal, onCut, face: hit.face, ray: caster.ray, r };
}
function thickness({ mesh, point, normal, onCut, ray }) {
  const inward = normal.clone().negate();
  if (onCut || inward.dot(ray.direction) <= 0) return 0;
  const through = new THREE.Raycaster(point.clone().addScaledVector(inward, 0.001), inward);
  const thick = through.intersectObject(mesh, true).find((h) => h.distance > 0.005)?.distance || 0;
  return thick && thick + 0.001;
}
function probe(e) {
  const u = under(e);
  if (!u) return null;
  const { mesh, point, onCut, face, r } = u, thick = thickness(u);
  const pixels = (p) => { const s = p.clone().project(camera); return Math.hypot(((s.x + 1) / 2) * r.width + r.left - e.clientX, ((1 - s.y) / 2) * r.height + r.top - e.clientY); };
  let best = null, near = 12;
  const offer = (p, limit = near) => { const d = pixels(p); if (d < Math.min(near, limit)) { near = d; best = p.clone(); } };
  if (!onCut) for (const i of [face.a, face.b, face.c]) {
    const p = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    if (!cut.on || plane.distanceToPoint(p) > -1e-4) offer(p);
  }
  if (cut.on) {
    const p = cutLines.geometry.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3();
    // Outline corners first; anywhere else on the outline only if no corner is close.
    for (let i = 0; i < p.count; i++) offer(a.fromBufferAttribute(p, i));
    if (!best && onCut) for (let i = 0; i < p.count; i += 2) offer(new THREE.Line3(a.fromBufferAttribute(p, i), b.fromBufferAttribute(p, i + 1)).closestPointToPoint(point, true, q));
  }
  return { mesh, point: best || point, thick };
}

// Swap what is on screen.
function put(group) {
  if (shown) { scene.remove(shown); dispose(shown); }
  picked = null;
  if (twisting) setTwisting(false);
  shown = group;
  if (group) {
    radius = group.userData.radius;
    tint(group, color || fallbackColor());
    scene.add(group);
  }
  clearPoints();
  applyCut();
  stroke = null;
  if (marking && (!group || group.userData.compared)) setMarking(false); else showMarks();
}

// Compare with an earlier version: green is surface only the current one has, red is surface it lost.
const WORDS = { names: [t("差異"), t("只看新版"), t("只看舊版")], same: t("形狀沒有差異"), differ: t("綠色：新版才有的表面，紅色：已移除的表面") };
async function compare(m, v, out, words = WORDS) {
  const mine = ++token;
  for (const x of info.querySelectorAll(".compare")) x.replaceChildren();
  out.replaceChildren(el("small", { textContent: words === WORDS ? t("比較中…") : t("產生中…") }));
  try {
    const [now, old, { area, split, volume }] = await Promise.all([loadGeometry(m.v), loadGeometry(v.id), import("/compare.js")]);
    if (mine !== token) return;
    const a = now.attributes.position.array, b = old.attributes.position.array;
    const size = (g) => g.boundingBox.getSize(new THREE.Vector3()), sa = size(now), sb = size(old);
    const edge = Math.max(2, sa.length() / 90), added = split(a, b, edge), lost = split(b, a, edge);
    const group = new THREE.Group();
    const piece = (positions, data) => {
      const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(positions, 3));
      g.computeVertexNormals();
      const x = solid(g, { kind: 0, place: ALONE[0], model: m, ...data });
      if (positions.length) group.add(x);
      return x;
    };
    const same = piece(added.same, {}), fresh = piece(added.changed, { fixed: "#35c46a" });
    const gone = piece(lost.changed, { fixed: "#ff5147", ghost: true }), before = piece(b, {});
    gone.remove(gone.children[0]);
    Object.assign(gone.material, { transparent: true, opacity: 0.6, depthWrite: false });
    now.dispose(); old.dispose();
    const show = (mode) => {
      same.visible = fresh.visible = mode !== "old";
      gone.visible = mode === "diff";
      before.visible = mode === "old";
      fresh.userData.fixed = mode === "diff" ? "#35c46a" : null;
      for (const x of buttons) x.setAttribute("aria-current", x.value === mode);
      tint(group, color || fallbackColor());
    };
    const buttons = ["diff", "new", "old"].map((value, i) =>
      el("button", { type: "button", value, textContent: words.names[i], onclick: () => { show(value); clearPoints(); applyCut(); } }));
    show("diff");
    arrange(group, false);
    Object.assign(group.userData, { model: m, compared: true });
    stopSeeing();
    put(group);
    fit(camera.position.clone());
    const va = volume(a) / 1000, vb = volume(b) / 1000, change = area(added.changed) + area(lost.changed);
    const dims = (s) => `${len(s.x)} × ${len(s.y)} × ${len(s.z)}`;
    out.replaceChildren(...[
      change < 0.01 ? words.same : words.differ,
      dims(sa) === dims(sb) ? t("外框尺寸沒變") : t("外框 {old} → {now}", { old: dims(sb), now: `${dims(sa)} ${unit}` }),
      t("體積 {old} → {now} cm³（{change}%）", { old: vb.toFixed(2), now: va.toFixed(2), change: (va >= vb ? "+" : "") + ((va / vb - 1) * 100).toFixed(1) }),
    ].map((textContent) => el("small", { textContent })), ...buttons);
    return true;
  } catch (e) {
    if (mine === token) out.replaceChildren(el("small", { className: "warn", textContent: words === WORDS ? t("無法比較：{why}", { why: e.message }) : e instanceof TypeError ? t("連線失敗，登入可能已過期，請重新整理") : e.message }));
  }
}
// Try other sizes: letting go of a slider makes the shape on the Mac and shows it against the current one.
// The project is never changed. The last numbers stay in this browser.
const TRIED = { names: [t("差異"), t("只看調整後"), t("只看原本")], same: t("和原本一樣"), differ: t("綠色：調整後才有的表面，紅色：已移除的表面") };
let tuneOpen = false;
function tuneInfo(m) {
  if (!m.tune) return [];
  const { controls, note, design } = m.tune, out = el("div", { className: "compare" }), save = el("div"), key = "tune:" + m.id;
  let last = {};
  try { last = JSON.parse(store.get(key)) || {}; } catch { /* start from the design */ }
  const show = (c, v) => `${Number(v).toFixed(c.step < 0.1 ? 2 : 1)} mm`;
  const rows = controls.map((c) => {
    const value = el("output"), at = el("input", { type: "range", min: c.min, max: c.max, step: c.step });
    at.value = last[c.id] ?? c.value;
    at.setAttribute("aria-label", said(c.label));
    at.oninput = () => { value.textContent = show(c, at.value); };
    at.oninput();
    at.onchange = apply;
    return { c, at, box: el("label", {}, el("span", { textContent: said(c.label) }), value, at, el("small", { textContent: t("原本 {size}。{hint}", { size: show(c, c.value), hint: said(c.hint) }) })) };
  });
  async function apply() {
    const values = Object.fromEntries(rows.map(({ c, at }) => [c.id, String(Number(at.value))])), query = new URLSearchParams(values);
    store.set(key, JSON.stringify(values));
    save.replaceChildren();
    if (rows.every(({ c, at }) => Number(at.value) === c.value)) { out.replaceChildren(); return reset(); }
    if (await compare({ ...m, v: `tune/${m.id}.mesh?${query}&design=${design}` }, { id: m.v }, out, TRIED)) {
      save.replaceChildren(el("a", { href: `/api/tune/${m.id}.stl?${query}`, textContent: t("下載調整後的 STL"), download: "" }), el("button", { type: "button", textContent: t("回到原本"), onclick: reset }));
    }
  }
  function reset() { store.set(key, "{}"); open(m); }
  const box = el("details", { className: "tune", open: tuneOpen }, el("summary", { textContent: t("調整尺寸") }),
    ...(note ? [el("small", { textContent: said(note) })] : []), ...rows.map((r) => r.box),
    ...(rows.some(({ c, at }) => Number(at.value) !== c.value) ? [el("button", { type: "button", textContent: t("套用上次的數字"), onclick: (e) => { e.target.remove(); apply(); } })] : []), out, save);
  box.ontoggle = (e) => { e.stopPropagation(); tuneOpen = box.open; };
  return [box];
}
function versionInfo(m) {
  if (!m.versions?.length) return [el("small", { textContent: t("還沒有舊版可比較，之後有更新會自動保留") })];
  const out = el("div", { className: "compare" });
  const choice = el("select", {}, el("option", { value: "", textContent: t("和舊版比較…") }),
    ...m.versions.map((v, i) => el("option", { value: i, textContent: t("{time} 的版本", { time: when(v.mtime) }) + (v.note ? t("（{note}）", { note: said(v.note) }) : "") })));
  choice.setAttribute("aria-label", t("和舊版比較"));
  choice.onchange = () => (choice.value === "" ? open(m) : compare(m, m.versions[choice.value], out));
  return [choice, out];
}

let openSize = null;
function showInfo(m) {
  const s = openSize || { x: 0, y: 0, z: 0 }, wide = innerWidth >= 1100;
  const gap = (textContent) => el("s", { textContent });
  const side = (name, mm) => el("span", {}, name + " ", el("b", { textContent: len(mm, 2) }));
  const skip = (textContent) => el("i", { hidden: true, textContent }); // read as text, not shown
  const dims = el("div", { className: "dims", hidden: m.picture === "png" || m.picture === "none" }, side(t("長"), s.x), skip(" × "), side(t("寬"), s.y), skip(" × "), side(t("高"), s.z), skip(` ${unit}`));
  for (const b of dims.querySelectorAll("b")) b.dataset.unit = unit;
  const box = el("details", { open: (store.get("infoOpen") ?? (wide ? "1" : "0")) === "1" },
    el("summary", {}, el("strong", {}, el("small", { textContent: [said(m.title), m.series].filter(Boolean).join("｜") }), gap("｜"), said(m.label), ...(m.kind === "main" ? [] : [gap("｜"), el("span", { textContent: KINDS[m.kind] })]), el("i"))),
    el("div", { className: "body" }, dims,
      ...(m.parts ? partInfo(m) : [
        ...(m.picture ? pictureInfo(m) : [...printInfo(m), actions(m), ...tuneInfo(m), ...versionInfo(m)]),
        el("small", { className: "path", textContent: `${said(m.source)} · ${m.file}` })]), removeButton(m)));
  const place = () => document.body.classList.toggle("details", box.open);
  box.ontoggle = () => { store.set("infoOpen", box.open ? "1" : "0"); place(); };
  place();
  info.replaceChildren(box);
  showHold();
  info.classList.remove("busy");
  info.scrollTop = 0;
}
// A task can say that a model should not be printed yet, and why.
const holdOf = (m) => m?.stem && m.kind !== "old" && tasks.find((x) => x.project === m.title && Object.hasOwn(x.hold, m.stem))?.hold[m.stem];
function showHold() {
  const why = holdOf(openModel), acts = info.querySelector(".acts");
  info.querySelector(".hold")?.remove();
  acts?.classList.toggle("held", Boolean(why));
  if (!why) return;
  // The size it waits for, if a task asks for one.
  const task = tasks.find((x) => x.status !== "done" && x.ask.some((a) => a.model === openModel.stem)), a = task?.ask.find((a) => a.model === openModel.stem), got = task?.answers[a.id];
  acts?.before(el("div", { className: "hold" }, el("strong", { textContent: t("還不能印") }), el("p", { textContent: why }), ...(!task ? [] : got === undefined
    ? [el("button", { textContent: t("填尺寸"), onclick: () => showTask(task.id) })]
    : [el("p", { textContent: t("已填 {size}，等 AI 改模型", { size: `${got} ${a.unit || ""}`.trim() }) })])));
}
async function open(m) {
  const mine = ++token;
  current = m.id;
  openModel = m;
  nameRemove(m);
  notice.hidden = true;
  setScope(m.parts ? { title: m.title } : m);
  history.replaceState(null, "", "#" + m.id);
  mark();
  const title = info.querySelector("summary strong"); // the card keeps its size while the next model loads
  (title || info).textContent = t("載入 {name}…", { name: said(m.label) });
  info.classList.toggle("busy", Boolean(title));
  apartBtn.hidden = poseBtn.hidden = twistBtn.hidden = true;
  // A picture alone has no real size, so there is nothing to measure or cut.
  const none = m.picture === "none", flat = none || m.picture === "png";
  $("#measure").hidden = $("#section").hidden = flat;
  $("#mark").hidden = none;
  main.classList.toggle("fixed", Boolean(m.picture)); // pictures and figures have their own colours
  if (flat) { setMeasuring(false); cut.on = false; }
  apartBtn.setAttribute("aria-pressed", false);
  namePose("");
  if (none) { // a file that cannot be drawn, or not yet: what is known about it
    openSize = null;
    stopSeeing();
    put(null);
    paint();
    showInfo(m);
    if (!m.busy) markSeen(m);
    return;
  }
  try {
    const group = await build(m); // the previous model stays on screen until this one is ready
    if (mine !== token) return dispose(group);
    openSize = group.userData.size;
    Object.assign(group.userData, { assembly: Boolean(m.parts), model: m });
    stopSeeing();
    put(group);
    color = shownColor(m);
    paint();
    apartBtn.hidden = !m.parts && !group.children[0].userData.part;
    poseBtn.hidden = twistBtn.hidden = !group.userData.rig;
    showInfo(m);
    markSeen(m);
    view(firstView(m));
  } catch (e) {
    if (mine !== token) return;
    put(null);
    color = shownColor(m);
    paint();
    info.classList.remove("busy");
    info.replaceChildren(el("div", { className: "body" }, el("span", { textContent: t("打不開 {name}：{why}", { name: said(m.label), why: e.message }) }), removeButton(m)));
  }
}
// What is shown of a file that somebody put in the drop folder, and what is not, in plain words.
function limits(m) {
  const line = (textContent, className = "") => el("small", { textContent, className }), why = said(m.why);
  return [...(m.busy ? [line(t("正在準備 3D 畫面，好了會自己出現"))] : m.picture === "png" ? [line(t("{why}，所以這裡顯示檔案裡的圖片，不是 3D", { why }), "warn")]
    : m.picture === "none" ? [line(m.type === "3MF" ? t("{why}，檔案裡也沒有圖片可以顯示", { why }) : t("{why}，畫不出來", { why }), "warn")] : []),
    ...(m.misses || []).map((x) => line(t("{what}，這裡的 3D 沒有畫出來", { what: said(x) }), "warn")),
    ...(m.sheets > 1 ? [line(m.picture === "png" ? t("檔案裡有 {n} 盤，圖片是第一盤", { n: m.sheets }) : t("檔案裡有 {n} 盤", { n: m.sheets }))] : [])];
}
function pictureInfo(m) {
  const colors = el("div", { className: "inks" }, ...m.colors.map((c) => { const i = el("i", { title: c }); i.style.background = c; return i; }));
  const facts = [!m.figure && m.colors.length && t("{n} 種耗材", { n: m.colors.length }), m.layer && t("層高 {n} mm", { n: [m.layer].flat().join("／") }), m.swaps && t("換色 {n} 次", { n: m.swaps })].filter(Boolean);
  const [s] = m.slices, line = (textContent) => el("small", { textContent });
  const print = !s ? [] : m.type ? [s.seconds && t("列印約 {time}", { time: time(s) }), s.grams && `${s.grams.toFixed(s.grams < 10 ? 1 : 0)} g ${s.filament || ""}`.trim(), s.printer, s.plate] // a file from anywhere may leave something out
    : [t("列印約 {time}", { time: time(s) }), `${s.grams.toFixed(0)} g ${s.filament}`, s.printer, s.plate];
  const stacked = m.stacked && m.picture !== "none" ? [line(m.stacked === "picture" ? t("這是疊色，畫面是預測的成品顏色") : t("這是疊色，但檔案裡沒有圖片，所以畫面是線材原色，不是成品顏色"))] : [];
  const lines = [...stacked, ...(s ? [line(print.filter(Boolean).join(" · "))] : []), ...(facts.length ? [line(facts.join(" · "))] : []), ...(m.type ? limits(m) : m.picture === "png" ? [line(t("這件作品沒有 3D 預覽，只顯示圖片"))] : [])];
  return [...(m.colors.length ? [colors] : []), ...(lines.length ? [el("div", { className: "facts" }, ...lines)] : []),
    ...(m.note ? [line(m.note)] : []), ...(apartBtn.hidden ? [] : [line(t("按「拆開」看零件怎麼接，點零件看名稱和在第幾盤"))]), ...(twistBtn.hidden ? [] : [line(t("按「扭動」再拖零件，關節會跟著轉；按「姿勢」換成擺好的姿勢"))]), actions(m), ...platesInfo(m),
    ...(m.steps?.length ? [el("details", { className: "steps", open: true, ontoggle: (e) => e.stopPropagation() }, el("summary", { textContent: t("列印步驟") }), el("ol", {}, ...m.steps.map((step) => el("li", { textContent: step }))))] : [])];
}
// Plates of a big print, ticked off one by one. Kept on the server, so phone and computer agree.
const platesLeft = (m) => m.plates.filter((p) => !p.done).reduce((n, p) => n + p.seconds, 0);
const platesText = (m) => t("{n}／{all} 盤", { n: m.plates.filter((p) => p.done).length, all: m.plates.length });
function platesInfo(m) {
  if (!m.plates?.length) return [];
  const sum = el("em"), out = el("output");
  const say = () => { sum.textContent = platesLeft(m) ? t("已印 {plates}，還剩約 {time}", { plates: platesText(m), time: time({ seconds: platesLeft(m) }) }) : t("全部印好了"); };
  say();
  const rows = m.plates.map((p, i) => {
    const box = el("input", { type: "checkbox", checked: Boolean(p.done) });
    box.onchange = async () => {
      box.disabled = true;
      out.textContent = "";
      try {
        const { plates } = await post(`/api/prints/${m.id}/plate`, { plate: i + 1, done: box.checked });
        m.plates = plates;
        const kept = models.find((x) => x.id === m.id);
        if (kept) kept.plates = plates;
        const top = list.scrollTop;
        render();
        list.scrollTop = top;
        say();
      } catch (err) { box.checked = !box.checked; out.textContent = t("沒有儲存：{why}", { why: err.message }); }
      box.disabled = false;
    };
    return el("label", {}, box, el("span", {}, el("strong", { textContent: t("第 {n} 盤", { n: i + 1 }) }), p.name), el("small", { textContent: time(p) }));
  });
  return [el("details", { className: "steps plates", open: true, ontoggle: (e) => e.stopPropagation() }, el("summary", {}, el("span", { textContent: t("列印進度") })), sum, ...rows, out)];
}
function partInfo(m) {
  const buttons = m.parts.map((p) => {
    const b = el("button", { textContent: `${said(p.model.label)} ×${p.places.length}`, title: t("打開這個零件"), onclick: () => open(p.model) });
    b.dataset.id = p.model.id;
    return b;
  });
  return [el("small", { textContent: t("點畫面上的零件看名稱，點下面的按鈕打開零件") }),
    ...(m.problem ? [el("small", { className: "warn", textContent: said(m.problem) })] : []),
    ...(m.deleted?.length ? [el("small", { textContent: t("已刪除的零件沒有顯示：{names}", { names: m.deleted.join(t("、")) }) })] : []),
    ...(m.missing.length ? [el("small", { className: "warn", textContent: t("缺少 {n} 種零件：{names}", { n: m.missing.length, names: m.missing.join(t("、")) }) })] : []), el("div", { className: "parts" }, ...buttons)];
}

const KINDS = { main: "", test: t("試印件"), old: t("舊版") };
let saved = {};
try { saved = JSON.parse(localStorage.getItem("folders")) || {}; } catch { /* storage may be blocked; use defaults */ }

// Changes when the same file is shown in another way: a new version of the page may make another picture of it.
const stampOf = (m) => (m.made ? `${m.mtime}.${m.made}` : String(m.mtime));
// Thumbnails are drawn here once, in white, and kept in this browser until the file changes.
// CSS adds the chosen colour, so changing it needs no redraw.
const thumbKey = (m) => "thumb:" + m.id, waiting = new Map();
let studio = null, drawing = false, ready = false; // ready: the first model is up, so thumbnails may take their turn
const watcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const id = e.target.parentElement.dataset.id;
    if (!e.isIntersecting) { waiting.delete(id); continue; }
    const m = models.find((x) => x.id === id);
    if (m && !e.target.firstChild.style.backgroundImage) waiting.set(id, m);
  }
  drawThumbs();
});
function setThumb(tile, url) {
  if (tile.parentElement.classList.contains("own")) { tile.style.backgroundImage = `url(${url})`; return; }
  tile.style.backgroundImage = tile.style.maskImage = `url(${url})`;
}
function thumb(m) {
  const tile = el("i"), box = el("span", { className: m.picture ? "thumb own" : "thumb" }, tile);
  const [version, url] = (store.get(thumbKey(m)) || "").split("|");
  if (url && version === stampOf(m)) setThumb(tile, url); else watcher.observe(box);
  return box;
}
async function drawThumbs() {
  if (drawing || !ready) return;
  drawing = true;
  while (waiting.size) {
    const [id, m] = waiting.entries().next().value;
    waiting.delete(id);
    try {
      const group = await build(m);
      if (!studio) {
        const r = new THREE.WebGLRenderer({ antialias: true, alpha: true }), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 1e5), set = new THREE.Scene();
        const light = new THREE.DirectionalLight(0xffffff, 1.7);
        r.setSize(112, 112);
        cam.up.set(0, 0, 1);
        light.position.set(-1, 1, 1);
        cam.add(light);
        set.add(new THREE.HemisphereLight(0xffffff, 0x59626c, 1.5), cam);
        studio = { r, cam, set };
      }
      const { r, cam, set } = studio;
      tint(group, "#ffffff", true);
      set.add(group);
      cam.position.set(...VIEWS[firstView(m)]).setLength((group.userData.radius / Math.sin(Math.PI / 12)) * 0.95);
      cam.lookAt(0, 0, 0);
      r.render(set, cam);
      const url = r.domElement.toDataURL("image/webp", 0.85);
      set.remove(group);
      dispose(group);
      store.set(thumbKey(m), `${stampOf(m)}|${url}`);
      for (const b of list.querySelectorAll("button")) if (b.dataset.id === id) setThumb(b.querySelector(".thumb i"), url);
    } catch { /* no thumbnail; opening the model shows the reason */ }
  }
  studio?.r.dispose();
  studio?.r.forceContextLoss();
  studio = null;
  drawing = false;
}

// Which version of each model was last opened in this browser, for the 新 and 有新版 labels.
let seen = {};
function markSeen(m) {
  if (m.parts || seen[m.id] === m.v) return;
  seen[m.id] = m.v;
  store.set("seen", JSON.stringify(seen));
  for (const b of list.querySelectorAll("button")) if (b.dataset.id === m.id) b.querySelector(".fresh")?.remove();
}
function item(m) {
  const last = m.log?.at(-1), tag = (textContent, className) => el("b", { textContent, className });
  const tags = [
    holdOf(m) && tag(t("還不能印"), "warn"),
    !m.parts && m.kind !== "old" && seen[m.id] !== m.v && tag(seen[m.id] ? t("有新版") : t("新"), "fresh"),
    m.plates?.some((p) => p.done) && tag(platesText(m), "good"),
    m.slices?.some((x) => x.stale) && tag(t("切片過期"), "warn"),
    last && tag(RESULTS[last.result], last.result === "good" ? "good" : "warn"),
  ].filter(Boolean);
  const b = el("button", { onclick: () => open(models.find((x) => x.id === m.id) || m), title: m.parts ? "" : `${said(m.source)} · ${m.file}` }, thumb(m),
    el("span", {}, said(m.label), ...tags, el("small", { textContent: m.parts ? t("{n} 件", { n: m.parts.reduce((n, p) => n + p.places.length, 0) }) : when(m.mtime) })));
  b.dataset.id = m.id;
  b.onpointerenter = () => { if (!m.picture) for (const p of m.parts || [{ model: m }]) loadGeometry(p.model.v).catch(() => {}); }; // likely the next one
  b.setAttribute("aria-current", m.id === current);
  return b;
}
let wasOpen = new Set(), wasForced = false; // drawing the list again does not close what is open
function folder(key, title, count, byDefault, forced, kids, scope) {
  const d = el("details", { open: forced || (saved[key] ?? (wasOpen.has(key) || byDefault)) }, // key: the folder's own title, then maybe /test, /old or /series/name
    el("summary", {}, el("span", { textContent: title }), el("em", { textContent: count })), ...kids);
  d.dataset.key = key;
  d.firstChild.onclick = () => { // runs before the toggle, and only on a real click
    if (scope) setScope(scope);
    if (forced) return;
    saved[key] = !d.open;
    try { localStorage.setItem("folders", JSON.stringify(saved)); } catch { /* storage may be blocked; use defaults */ }
  };
  return d;
}
function render() {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = models.filter((m) => {
    const text = `${m.title} ${said(m.title)} ${m.series || ""} ${m.label} ${said(m.label)} ${KINDS[m.kind]} ${m.file || ""} ${m.source || ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  watcher.disconnect();
  const forced = words.length > 0;
  if (!wasForced) wasOpen = new Set([...list.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  wasForced = forced;
  const titles = [...new Set(hits.map((m) => m.title))].sort((a, b) => a.localeCompare(b, "zh-TW"));
  list.replaceChildren(...titles.map((title) => {
    const mine = hits.filter((m) => m.title === title);
    const of = (k) => mine.filter((m) => m.kind === k);
    const count = (ms) => ms.filter((m) => !m.parts).length, here = (ms) => ms.some((m) => m.id === current);
    const kids = of("main").filter((m) => !m.series).map(item);
    for (const series of [...new Set(of("main").map((m) => m.series).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-TW"))) {
      const ms = of("main").filter((m) => m.series === series);
      kids.push(folder(`${title}/series/${series}`, series, count(ms), here(ms), forced, ms.map(item), { title, series, label: series }));
    }
    for (const k of ["test", "old"]) {
      const ms = of(k);
      if (ms.length) kids.push(folder(`${title}/${k}`, KINDS[k], ms.length, false, forced, ms.map(item)));
    }
    return folder(title, said(title), count(mine), here(mine), forced, kids, { title });
  }));
  if (!hits.length) list.textContent = models.length ? t("找不到符合的模型") : t("沒有 STL 模型");
  else paintThumbs();
}
function mark() {
  for (const b of list.querySelectorAll("button")) b.setAttribute("aria-current", b.dataset.id === current);
}
// Task list, shared with the AIs, who use the model-tasks command.
const taskBtn = $("#taskbtn"), taskPanel = $("#taskpanel");
const STATUS = { doing: t("進行中"), review: t("待 review"), todo: t("待辦"), done: t("完成") };
const TYPES = { add: t("新增"), change: t("修改"), review: "Review", note: t("備註") };
const opened = new Set();
let lastTasks = "", tasks = [], scope = null, showAll = false;
// scope is the model being viewed, or { title } after clicking a whole folder.
function setScope(s) { scope = s; showAll = false; renderTasks(); }
const nameOf = (m) => m.stem || m.series; // what a task calls a model; all prints of a figure share its series
const inScope = (x) => showAll || !scope || !x.project || // one without a folder concerns everything
  (x.project === scope.title && (!nameOf(scope) || !x.models.length || x.models.includes(nameOf(scope))));
function fold(key, title, right, kids, under) {
  const d = el("details", { open: opened.has(key) }, el("summary", {}, el("span", {}, title, ...(under ? [el("small", { textContent: under })] : [])), el("em", { textContent: right })), ...kids);
  d.ontoggle = () => { d.open ? opened.add(key) : opened.delete(key); };
  return d;
}
const drafts = new Map(); // unsent text survives redraws
const typing = () => taskPanel.contains(document.activeElement) && /^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement.tagName);
function draftField(tag, key, props) {
  const f = el(tag, { ...props, value: drafts.get(key) || "" });
  f.oninput = () => drafts.set(key, f.value);
  return f;
}
function taskForm(url, fields, buttonText, keys, body) {
  const out = el("output"), button = el("button", { textContent: buttonText });
  const form = el("form", {}, ...fields(button), out);
  form.onsubmit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    out.textContent = "";
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body()) });
      if (!r.ok) throw new Error(r.status < 500 ? said(await r.text()) : t("伺服器錯誤"));
      for (const k of keys) drafts.delete(k);
      document.activeElement.blur();
      await loadTasks(true);
    } catch (err) {
      out.textContent = t("沒有儲存：{why}", { why: err instanceof TypeError ? t("連線失敗，登入可能已過期，請重新整理") : err.message });
      button.disabled = false;
    }
  };
  return form;
}
function replyForm(task) {
  const key = `reply${task.id}`;
  const text = draftField("textarea", key, { placeholder: t("寫意見（可留空，只改狀態）") });
  text.setAttribute("aria-label", t("意見"));
  const status = el("select", {}, el("option", { value: "", textContent: t("維持「{status}」", { status: STATUS[task.status] }) }),
    ...Object.entries(STATUS).filter(([s]) => s !== task.status).map(([value, name]) => el("option", { value, textContent: t("改成「{status}」", { status: name }) })));
  status.setAttribute("aria-label", t("狀態"));
  return taskForm(`/api/tasks/${task.id}`, (b) => [text, el("div", {}, status, b)], t("儲存"), [key], () => ({ text: text.value, status: status.value }));
}

// Sizes a task asks the owner to measure. Any number of them may be filled in at a time.
const missing = (x) => x.ask.filter((a) => x.answers[a.id] === undefined).length;
function askForm(task) {
  const key = (a) => `ask${task.id}/${a.id}`, fields = new Map();
  const rows = task.ask.map((a) => {
    const now = String(task.answers[a.id] ?? "");
    const f = a.options ? el("select", {}, el("option", { value: "", textContent: t("選一個") }), ...a.options.map((x) => el("option", { value: x, textContent: x })))
      : el("input", { type: "text", inputMode: "decimal", autocomplete: "off", maxLength: 7 });
    f.value = drafts.get(key(a)) ?? now;
    f.oninput = () => { if (f.value === now) drafts.delete(key(a)); else drafts.set(key(a), f.value); };
    fields.set(a.id, f);
    return el("label", { className: now ? "done" : "" }, el("span", {}, a.label, ...(a.hint ? [el("small", { textContent: a.hint })] : [])), f, el("em", { textContent: a.unit || "" }));
  });
  const form = taskForm(`/api/tasks/${task.id}`, (b) => [...rows, el("div", {}, b)], t("儲存尺寸"), task.ask.map(key),
    () => ({ answers: Object.fromEntries([...fields].filter(([id]) => drafts.has(key({ id }))).map(([id, f]) => [id, f.value])) }));
  form.className = "ask";
  return form;
}
function showTask(id) {
  opened.add(id);
  if (!tasks.filter(inScope).some((x) => x.id === id)) showAll = true;
  makeRoom(); // on a phone the details lie over the tasks
  openTasks(true);
  renderTasks();
  taskPanel.querySelector(`[data-task="${id}"]`)?.scrollIntoView({ block: "start" });
}

// Print records: how each real print came out.
const RESULTS = { good: t("合用"), adjust: t("要調整"), failed: t("失敗") };
const printsBox = $("#prints");
let printsOf = null;
function printsButton(m) {
  const last = m.log.at(-1);
  return [el("button", { textContent: m.log.length ? t("列印紀錄（{n}）", { n: m.log.length }) : t("列印紀錄"), onclick: () => openPrints(m) }),
    ...(last ? [el("small", { className: last.result === "good" ? "" : "warn", textContent: t("最近一次：{result}", { result: RESULTS[last.result] }) + (last.v === m.v ? "" : t("（印的是舊版）")) })] : [])];
}
// Shrinking also drops the camera's location data.
async function shrink(file) {
  const image = await createImageBitmap(file).catch(() => { throw new Error(t("「{name}」打不開，請用 JPG 或 PNG", { name: file.name })); });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const c = el("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) }), pen = c.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, c.width, c.height);
  pen.drawImage(image, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82).split(",")[1];
}
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error(t("連線失敗，登入可能已過期，請重新整理")); });
  if (!r.ok) throw new Error(r.status < 500 ? said(await r.text()) : t("伺服器錯誤"));
  return r.json();
}
async function get(url) {
  const r = await fetch(url).catch(() => { throw new Error(t("連線失敗，登入可能已過期，請重新整理")); });
  if (!r.ok) throw new Error(r.status < 500 ? said(await r.text()) : t("伺服器錯誤"));
  return r.json();
}
async function sendPrint(url, body) { await post(url, body); await refresh(); }
function openPrints(m) {
  printsOf = m.id;
  const out = el("output"), button = el("button", { textContent: t("儲存") });
  const result = el("select", { required: true }, el("option", { value: "", textContent: t("結果如何？") }), ...Object.entries(RESULTS).map(([value, textContent]) => el("option", { value, textContent })));
  result.setAttribute("aria-label", t("結果"));
  const text = el("textarea", { placeholder: t("備註，例如用了什麼材料、哪裡太緊（可留空）"), maxLength: 4000 });
  text.setAttribute("aria-label", t("備註"));
  const photos = el("input", { type: "file", accept: "image/*", multiple: true });
  photos.setAttribute("aria-label", t("照片，最多 4 張"));
  const form = el("form", {}, result, text, el("label", {}, el("small", { textContent: t("照片（最多 4 張）") }), photos), el("div", {}, button), out);
  form.onsubmit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    out.textContent = "";
    try {
      if (photos.files.length > 4) throw new Error(t("一次最多 4 張照片"));
      const shots = [];
      for (const f of photos.files) shots.push(await shrink(f));
      await sendPrint(`/api/prints/${m.id}`, { result: result.value, text: text.value, photos: shots });
      form.reset();
    } catch (err) { out.textContent = t("沒有儲存：{why}", { why: err.message }); }
    button.disabled = false;
  };
  printsBox.replaceChildren(el("header", {}, el("strong", { textContent: t("列印紀錄｜{name}", { name: said(m.label) }) }), el("button", { textContent: t("關閉"), onclick: () => printsBox.close() })), form, el("div", { className: "records" }));
  showRecords(m);
  if (!printsBox.open) printsBox.showModal();
}
function showRecords(m) {
  const rows = [...m.log].reverse().map((e) => {
    const remove = el("button", { textContent: t("刪除"), onclick: async () => {
      if (!confirm(t("刪除這筆紀錄和照片？"))) return;
      remove.disabled = true;
      try { await sendPrint(`/api/prints/${m.id}/${e.id}/delete`, {}); } catch (err) { remove.disabled = false; alert(t("沒有刪除：{why}", { why: err.message })); }
    } });
    return el("article", { className: e.result }, el("div", {}, el("strong", { textContent: RESULTS[e.result] }), el("small", { textContent: `${when(e.at)}${e.v === m.v ? "" : t(" · 舊版模型")}` }), remove),
      ...(e.text ? [el("p", { textContent: e.text })] : []),
      ...e.photos.map((p) => el("a", { href: `/api/photo/${p}.jpg`, target: "_blank" }, el("img", { src: `/api/photo/${p}.jpg`, alt: t("列印照片"), loading: "lazy" }))));
  });
  printsBox.querySelector(".records").replaceChildren(...(rows.length ? rows : [el("p", { textContent: t("還沒有紀錄") })]));
}
printsBox.onclose = () => { printsOf = null; };

// Deleting. The model goes into the recycle bin; with `trashDays` on the server its files are deleted some days later, and then the
// server makes the list of what goes. The owner sees that list first.
const removeBox = $("#remove"), binBox = $("#bin"), binBtn = $("#binbtn"), removeBtn = $("#removebtn");
const sizeOf = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const fullName = (x) => [said(x.title), x.series, x.kind === "assembly" ? t("組裝圖") : said(x.label)].filter(Boolean).join("｜");
const removeWords = (m) => (m.parts ? t("刪除這張組裝圖") : t("刪除這個模型"));
// Two ways to the same question: in the details, and in the tools under the model, which are there when the details are closed or there are none.
removeBtn.onclick = () => { if (openModel) askRemove(openModel, removeBtn); };
function nameRemove(m) { removeBtn.hidden = !m; if (m) { removeBtn.title = removeWords(m); removeBtn.setAttribute("aria-label", removeWords(m)); } }
const removeButton = (m) => el("button", { type: "button", className: "remove", textContent: removeWords(m), onclick: (e) => askRemove(m, e.target) });
function askText(m) {
  const name = `${said(m.title)}｜${[m.series, said(m.label)].filter(Boolean).join(" ")}${m.kind === "old" ? `（${KINDS.old}）` : ""}`;
  return [t("把「{name}」移到回收區？", { name }), m.copies ? t("{n} 個舊版會一起移過去。", { n: m.copies }) : ""].filter(Boolean);
}
async function askRemove(m, button) {
  button.disabled = true;
  try {
    const plan = !trashDays || m.parts ? null : await get(`/api/deleted/plan?id=${encodeURIComponent(m.id)}`);
    if (plan?.days) showRemove(m, plan);
    else if (confirm([...askText(m), m.parts ? t("零件會留著，隨時可以放回。") : t("檔案不會刪除，隨時可以放回。")].join("\n"))) await remove(m);
  } catch (err) { alert(t("沒有刪除：{why}", { why: err.message })); }
  button.disabled = false;
}
const GIT = { saved: t("git 裡有"), unsaved: t("git 裡沒有這個內容"), only: t("唯一一份") };
function showRemove(m, plan) {
  const out = el("output"), yes = el("button", { type: "button", className: "yes", textContent: t("移到回收區") });
  const row = (x) => el("li", {}, el("strong", { textContent: x.name || "—" }), el("small", { textContent: [said(x.why), x.folder && t("整個資料夾，{n} 個檔案", { n: x.files }), x.bytes !== undefined && sizeOf(x.bytes), x.by && t("還有在用的：{names}", { names: x.by.slice(0, 3).map(said).join(t("、")) }) + (x.by.length > 3 ? t("（還有 {n} 個）", { n: x.by.length - 3 }) : "")].filter(Boolean).join(" · ") }),
    ...(x.git ? [el("small", { className: x.git === "saved" ? "" : "warn", textContent: GIT[x.git] })] : []));
  const old = (list) => { // the page's own copies of older versions in one line
    const own = list.filter((x) => x.version), rest = list.filter((x) => !x.version).map(row);
    return own.length ? [...rest, el("li", {}, el("strong", { textContent: said(own[0].why) }), el("small", { textContent: `${t("{n} 個檔案", { n: own.length })} · ${sizeOf(own.reduce((n, x) => n + x.bytes, 0))}` }))] : rest;
  };
  const part = (title, rows, open = true) => (rows.length ? [el("details", { open }, el("summary", {}, el("span", { textContent: title }), el("em", { textContent: rows.length })), el("ul", {}, ...rows))] : []);
  const days = plan.days;
  yes.onclick = async () => {
    yes.disabled = true;
    out.textContent = "";
    try { await remove(m, plan.code); removeBox.close(); } catch (err) { out.textContent = t("沒有刪除：{why}", { why: err.message }); yes.disabled = false; }
  };
  removeBox.replaceChildren(el("header", {}, el("strong", { textContent: askText(m)[0] }), el("button", { type: "button", textContent: t("取消"), onclick: () => removeBox.close() })),
    ...askText(m).slice(1).map((textContent) => el("p", { textContent })),
    plan.note ? el("p", { textContent: said(plan.note) }) : el("p", { className: "warn", textContent: t("{n} 天後，下面列的檔案會從電腦永久刪除。在那之前可以放回。", { n: days }) }),
    ...(plan.note ? [] : [...part(t("會刪除"), [...old(plan.going), ...plan.empty.map((name) => el("li", {}, el("strong", { textContent: name }), el("small", { textContent: t("變空的資料夾") })))]),
      ...part(t("先留著，別的模型還在用"), old(plan.shared)), ...part(t("沒有關聯，會留著"), plan.loose.map(row), false)]),
    el("footer", {}, out, yes));
  removeBox.showModal();
}
async function remove(m, code) {
  const ids = [...list.querySelectorAll("button")].map((b) => b.dataset.id), at = ids.indexOf(m.id), near = [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()];
  await post("/api/deleted", { id: m.id, deleted: true, code });
  const shownNow = openModel?.id === m.id;
  if (shownNow) openModel = null; // refresh() would say that its file is gone
  await refreshing?.catch(() => {});
  await refresh().catch(() => {});
  if (shownNow && (!openModel || openModel.id === m.id)) {
    const next = near.map((id) => models.find((x) => x.id === id)).find(Boolean) || models.find((x) => !x.parts);
    if (next) open(next); else clearPage();
  }
  say(t("已移到回收區：{name}", { name: said(m.label) }), t("放回"), () => putBack(m.id, true).catch((err) => alert(t("沒有放回：{why}", { why: err.message }))));
}
function clearPage() { // nothing is left to show
  token++;
  current = openModel = null;
  nameRemove(null);
  if (marking) setMarking(false);
  if (measuring) setMeasuring(false);
  put(null);
  info.replaceChildren();
  info.classList.remove("busy");
  document.body.classList.remove("details");
  apartBtn.hidden = poseBtn.hidden = twistBtn.hidden = true;
  history.replaceState(null, "", location.pathname + location.search);
  setScope(null);
}
async function putBack(id, show) {
  await post("/api/deleted", { id, deleted: false });
  await refreshing?.catch(() => {});
  await refresh();
  const m = models.find((x) => x.id === id);
  if (show && m) open(m); else if (!openModel && models.length) open(m || models[0]);
}
const left = (until) => {
  const hours = Math.ceil((until - Date.now()) / 3600000), d = Math.floor(hours / 24), h = hours % 24;
  return hours <= 0 ? t("時間到了，檔案即將永久刪除") : d ? t("{d} 天 {h} 小時後永久刪除檔案", { d, h }) : t("{h} 小時後永久刪除檔案", { h });
};
function showBin() {
  binBtn.hidden = false; // also when it is empty, to show that there is one
  binBtn.textContent = t("回收區（{n}）", { n: binned.length });
  if (!binBox.open) return;
  const out = el("output", { textContent: said(binProblem) });
  const rows = [...binned].sort((a, b) => b.at - a.at).map((x) => {
    const back = el("button", { type: "button", textContent: t("放回") }), line = (textContent, className = "") => el("small", { textContent, className });
    back.onclick = async () => {
      back.disabled = true;
      try { await putBack(x.id); } catch (err) { back.disabled = false; out.textContent = t("沒有放回：{why}", { why: err.message }); }
    };
    return el("article", {}, el("div", {}, el("span", {}, el("strong", { textContent: fullName(x) + (x.kind === "copy" ? `（${KINDS.old}）` : "") }), ...(x.file ? [line(`${said(x.source)} · ${x.file}`)] : []), line(t("{time} 刪除", { time: when(x.at) })),
      ...(x.copies ? [line(t("連同 {n} 個舊版", { n: x.copies }))] : []), ...(x.until && !x.note ? [line(left(x.until), "warn")] : []), ...(x.note ? [line(said(x.note), "warn")] : []), ...(x.missing ? [line(t("檔案目前不在原來的地方"), "warn")] : [])), back));
  });
  binBox.replaceChildren(el("header", {}, el("strong", { textContent: t("回收區") }), el("button", { type: "button", textContent: t("關閉"), onclick: () => binBox.close() })), out, ...(rows.length ? rows : [el("p", { textContent: [t("回收區是空的。刪除的模型會先放在這裡，可以放回。"), trashDays ? t("放了 {n} 天後，檔案才會永久刪除。", { n: trashDays }) : ""].join("\n").trim() })]));
}
binBtn.onclick = () => { binBox.showModal(); showBin(); };
// A task about models that are all deleted: "bin" or "gone". The same name may still be on the page.
function awayOf(x) {
  const has = (list, name) => list.some((m) => m.title === x.project && m.kind !== "copy" && (m.stem || m.series) === name);
  if (!x.models.length || !x.models.every((name) => !models.some((m) => m.title === x.project && !m.parts && nameOf(m) === name) && (has(binned, name) || has(gone, name)))) return "";
  return x.models.some((name) => has(binned, name)) ? "bin" : "gone";
}

let adding = false;
function addForm() {
  const title = draftField("input", "title", { placeholder: t("要做什麼？"), required: true, maxLength: 200 });
  title.setAttribute("aria-label", t("任務標題"));
  const text = draftField("textarea", "text", { placeholder: t("說明（可留空）") });
  text.setAttribute("aria-label", t("說明"));
  const target = scope;
  const form = taskForm("/api/tasks", (b) => [el("small", { textContent: t("加到：{where}", { where: said(target.title) + (target.label ? "｜" + said(target.label) : t("（整個資料夾）")) }) }), title, text, el("div", {}, b)],
    t("新增任務"), ["title", "text"], () => ({ title: title.value, text: text.value, project: target.title, model: nameOf(target) }));
  const submit = form.onsubmit;
  form.onsubmit = async (e) => { adding = false; await submit(e); if (form.isConnected) adding = true; };
  return form;
}
function renderTasks() {
  const last = (x) => x.log.at(-1);
  // What the owner wrote stays in sight; the AIs' notes are full of detail and stay folded.
  const own = (e) => e.marks || (e.own && e.text);
  const notes = (x) => { const es = [...x.log].reverse().filter((e) => !own(e)); return es.length ? [fold(`log${x.id}`, t("詳細紀錄（給 AI 看）"), es.length, es.map((e) => entry(e, awayOf(x))))] : []; };
  const row = (x, status, kids) => { const d = fold(x.id, x.title, x.status !== "done" && missing(x) ? t("還差 {n} 個", { n: missing(x) }) : status, kids, x.next); d.dataset.task = x.id; return d; };
  const entry = (e, away) =>
    el("p", {}, el("small", { textContent: `${said(e.by)} · ${TYPES[e.type] || e.type} · ${when(e.at)}${e.status ? " · → " + (STATUS[e.status] || e.status) : ""}` }), e.text || "", ...(e.marks ? [markLinks(e.marks, away)] : []));
  const seen = tasks.filter(inScope), mine = seen.filter((x) => !awayOf(x)), lost = seen.filter(awayOf);
  const rows = (s, from = mine) => from.filter((x) => x.status === s).sort((a, b) => Date.parse(last(b).at) - Date.parse(last(a).at)).map((x) =>
    row(x, STATUS[x.status], [...(x.ask.length ? [askForm(x)] : []), replyForm(x), ...[...x.log].reverse().filter(own).map((e) => entry(e, awayOf(x))), ...notes(x)]));
  const open = ["doing", "review", "todo"].flatMap((s) => rows(s)), done = rows("done");
  taskBtn.textContent = t("任務 {n}", { n: open.length });
  const where = showAll || !scope ? t("全部任務") : said(scope.label || scope.title);
  const head = el("div", { id: "taskhead" }, el("strong", { textContent: where }));
  if (scope && !showAll) head.append(el("button", { textContent: adding ? t("取消") : t("新增"), onclick: () => { adding = !adding; renderTasks(); if (adding) taskPanel.querySelector("form input")?.focus(); } }));
  if (scope) head.append(el("button", { textContent: showAll ? t("只看選取的") : t("看全部"), onclick: () => { showAll = !showAll; renderTasks(); } }));
  taskPanel.replaceChildren(head, ...(adding && scope && !showAll ? [addForm()] : []), ...(open.length ? open : [el("p", { textContent: t("沒有未完成的任務") })]),
    ...(done.length ? [fold("done", t("已完成"), done.length, done)] : []),
    ...(lost.length ? [fold("away", t("已刪除的模型的任務"), lost.length, ["doing", "review", "todo", "done"].flatMap((s) => rows(s, lost)))] : []));
}
async function loadTasks(force) {
  if (!force && typing()) return; // never redraw under someone's cursor
  try {
    const r = await fetch("/api/tasks");
    if (!r.ok) throw new Error(r.status);
    const text = await r.text();
    if (!force && (text === lastTasks || typing())) return;
    const holds = () => JSON.stringify(tasks.map((x) => [x.project, x.hold, x.ask, x.answers, x.status])), before = holds();
    tasks = JSON.parse(text);
    lastTasks = text;
    renderTasks();
    if (holds() === before || !models.length) return;
    const top = list.scrollTop;
    render();
    list.scrollTop = top;
    showHold();
  } catch {
    taskBtn.textContent = t("任務（讀取失敗）");
    lastTasks = "";
  }
}
function openTasks(on) {
  taskPanel.hidden = !on;
  taskBtn.setAttribute("aria-expanded", on);
  if (on) loadTasks();
}
taskBtn.onclick = () => openTasks(taskPanel.hidden);

// Marks: numbered points and lines on the model, saved as a task so the AIs see where to look.
// Places are in the model file's own coordinates (mm), so they stay put when it is cut or taken apart.
const MOST_MARKS = 12, INK = "#e6197f";
let marking = false, tracing = false, stroke = null, seeing = null;
const markDrafts = new Map(); // unsaved marks survive a look at another model
const overlay = el("canvas", { id: "overlay" }), ink = overlay.getContext("2d");
renderer.domElement.after(overlay);
const marker = $("#marker"), markText = $("#marktext"), markBtn = $("#mark");
function draft() {
  const m = shown.userData.model, had = markDrafts.get(m.id);
  if (had?.v === m.v) return had;
  const fresh = { v: m.v, marks: [], text: had?.text || "" };
  markDrafts.set(m.id, fresh);
  return fresh;
}
const hundredths = (v) => v.toArray().map((n) => Math.round(n * 100) / 100);
const onFile = (u) => hundredths(u.mesh.worldToLocal(u.point.clone()));
const viewNow = () => ({ eye: hundredths(camera.position), target: hundredths(controls.target), aspect: Math.round(camera.aspect * 100) / 100, apart: isApart(), pose: poseBtn.value === OWN ? "" : poseBtn.value, ...(poseBtn.value === OWN && { own: { turned: shown.userData.rig.turned, body: shown.userData.rig.body } }),
  cut: cut.on ? { axis: cut.axis, at: cut.at, flip: cut.flip } : null });
function addMark(u, line) {
  if (!u) return;
  const d = draft();
  if (d.marks.length >= MOST_MARKS) { $("#markhint").textContent = t("最多 {n} 個標記，請先存成任務", { n: MOST_MARKS }); return draw(); }
  const { id, v } = u.mesh.userData.model;
  const mark = { id, v, piece: shown.children.indexOf(u.mesh), at: onFile(u), normal: hundredths(u.normal.clone().transformDirection(u.mesh.matrixWorld.clone().invert())),
    thick: Math.round(thickness(u) * 100) / 100, inside: u.onCut, line: line || null, view: viewNow() };
  d.marks.push(mark);
  mark.shot = shoot(d.marks);
  showMarks();
}
function startStroke(e) {
  const u = under(e);
  return u && { u, at: [e.clientX, e.clientY], gap: 6, line: [onFile(u)] };
}
function growStroke(e) {
  if (Math.hypot(e.clientX - stroke.at[0], e.clientY - stroke.at[1]) < stroke.gap) return;
  const u = under(e);
  if (u?.mesh !== stroke.u.mesh) return;
  stroke.at = [e.clientX, e.clientY];
  stroke.line.push(onFile(u));
  if (stroke.line.length > 100) { stroke.line = stroke.line.filter((_, i) => i % 2 === 0); stroke.gap *= 2; }
  draw();
}
function endStroke() {
  const { u, line } = stroke;
  stroke = null;
  addMark(u, line.length > 2 ? line : null); // a tap is a point
}
const pieceOf = (m) => {
  const own = (x) => x?.userData.model?.id === m.id;
  return own(shown.children[m.piece]) ? shown.children[m.piece] : shown.children.find(own);
};
function inkMarks(pen, marks, w, h, scale) {
  const on = (mesh, p) => { const s = mesh.localToWorld(new THREE.Vector3(...p)).project(camera); return [((s.x + 1) / 2) * w, ((1 - s.y) / 2) * h]; };
  marks.forEach((m, i) => {
    const mesh = pieceOf(m);
    if (!mesh) return;
    const [x, y] = on(mesh, m.at), toEye = camera.position.clone().sub(mesh.localToWorld(new THREE.Vector3(...m.at)));
    pen.globalAlpha = !m.normal || new THREE.Vector3(...m.normal).transformDirection(mesh.matrixWorld).dot(toEye) > 0 ? 1 : 0.35; // faint on the far side
    pen.lineCap = pen.lineJoin = "round";
    // The number sits beside the spot, so it does not cover it.
    const bx = x + (x > w - 40 * scale ? -20 : 20) * scale, by = y + (y < 40 * scale ? 20 : -20) * scale;
    for (const [style, wide] of [["#fff", 6], [INK, 3]]) {
      pen.strokeStyle = style;
      pen.lineWidth = wide * scale;
      pen.beginPath();
      if (m.line) m.line.forEach((p, k) => pen[k ? "lineTo" : "moveTo"](...on(mesh, p)));
      pen.moveTo(x, y);
      pen.lineTo(bx, by);
      pen.stroke();
    }
    const dot = (cx, cy, r) => { pen.beginPath(); pen.arc(cx, cy, r * scale, 0, 7); pen.fillStyle = INK; pen.fill(); pen.lineWidth = 1.5 * scale; pen.strokeStyle = "#fff"; pen.stroke(); };
    dot(x, y, 4);
    dot(bx, by, 11);
    pen.fillStyle = "#fff";
    pen.font = `600 ${13 * scale}px -apple-system, sans-serif`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(i + 1, bx, by + scale / 2);
  });
  pen.globalAlpha = 1;
}
function paintMarks() {
  const { width, height } = renderer.domElement;
  if (overlay.width !== width || overlay.height !== height) Object.assign(overlay, { width, height }); else ink.clearRect(0, 0, width, height);
  if (!shown) return;
  const marks = seeing ? seeing.marks : marking ? draft().marks : [];
  const now = stroke ? [{ ...stroke.u.mesh.userData.model, piece: shown.children.indexOf(stroke.u.mesh), at: stroke.line[0], line: stroke.line }] : [];
  inkMarks(ink, [...marks, ...now], width, height, renderer.getPixelRatio());
}
// What the owner sees, with the marks, as a small picture for the AIs.
function shoot(marks) {
  drawNow();
  const from = renderer.domElement, scale = Math.min(1, 1400 / Math.max(from.width, from.height));
  const c = el("canvas", { width: Math.round(from.width * scale), height: Math.round(from.height * scale) }), pen = c.getContext("2d");
  pen.drawImage(from, 0, 0, c.width, c.height);
  inkMarks(pen, marks, c.width, c.height, renderer.getPixelRatio() * scale);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}
function showMarks() {
  const n = (shown && markDrafts.get(shown.userData.model.id)?.marks.length) || 0;
  markBtn.textContent = n && !marking ? t("標記（{n}）", { n }) : t("標記");
  markBtn.setAttribute("aria-pressed", marking);
  marker.hidden = !marking;
  main.classList.toggle("marking", marking);
  controls.enableRotate = !(marking && tracing);
  $("#markpoint").setAttribute("aria-pressed", !tracing);
  $("#markline").setAttribute("aria-pressed", tracing);
  if (marking) {
    const d = draft();
    if (markText.value !== d.text) markText.value = d.text;
    $("#markundo").disabled = $("#marksave").disabled = !d.marks.length;
    $("#markhint").textContent = d.marks.length ? t("{n} 個標記", { n: d.marks.length }) : tracing ? t("拖曳圈出要改的地方") : t("點要改的地方");
    marker.querySelector("output").textContent = "";
  }
  draw();
}
function setMarking(on) {
  if (on && !shown) return;
  if (on && shown.userData.compared) return open(openModel).then(() => { if (shown && !shown.userData.compared) setMarking(true); }); // mark the real model, not a comparison
  if (on && measuring) setMeasuring(false);
  if (on && twisting) setTwisting(false);
  marking = on;
  stroke = null;
  if (on) {
    if (picked) choose(null);
    marker.querySelector("output").textContent = "";
    stopSeeing();
    makeRoom();
    if (innerWidth <= 700) openTasks(false);
  }
  showMarks();
}
markBtn.onclick = () => setMarking(!marking);
$("#markpoint").onclick = () => { tracing = false; showMarks(); };
$("#markline").onclick = () => { tracing = true; showMarks(); };
$("#markundo").onclick = () => { draft().marks.pop(); showMarks(); };
markText.oninput = () => { draft().text = markText.value; };
addEventListener("keydown", (e) => { if (e.key === "Escape" && marking) setMarking(false); });
marker.onsubmit = async (e) => {
  e.preventDefault();
  const m = shown.userData.model, d = draft(), views = d.marks.map((x) => JSON.stringify(x.view)), shots = [], used = new Map();
  // One picture for each view: the last one taken there, which has all its marks.
  const marks = d.marks.map(({ shot, ...x }, i) => {
    const last = views.lastIndexOf(views[i]);
    if (!used.has(last)) used.set(last, shots.push(d.marks[last].shot) - 1);
    return { ...x, shot: used.get(last) };
  });
  const save = $("#marksave"), out = marker.querySelector("output");
  if (!marks.length || save.disabled) return;
  save.disabled = true;
  save.textContent = t("儲存中…");
  out.textContent = "";
  try {
    const { task } = await post("/api/marks", { open: m.id, text: d.text, marks, shots });
    if (markDrafts.get(m.id) === d) markDrafts.delete(m.id);
    if (shown?.userData.model.id === m.id) setMarking(false);
    await loadTasks(true);
    notice.replaceChildren(t("已存成任務，AI 看得到標記和圖片"), el("button", { textContent: t("看任務"), onclick: () => { notice.hidden = true; showTask(task); } }));
    notice.hidden = false;
  } catch (err) {
    save.disabled = false;
    out.textContent = t("沒有儲存：{why}", { why: err.message });
  }
  save.textContent = t("存成任務");
};
// Saved marks, from the task list.
function markLinks(id, away) {
  const src = `/api/marks/${id}-1.jpg`;
  return el("span", { className: "marked" }, el("a", { href: src, target: "_blank" }, el("img", { src, alt: t("標記的圖片"), loading: "lazy" })),
    away ? el("small", { textContent: away === "bin" ? t("模型在回收區，放回後才能在模型上看") : t("模型已經永久刪除") }) : el("button", { type: "button", textContent: t("在模型上看"), onclick: (e) => seeMarks(id).catch((err) => { e.target.textContent = err instanceof TypeError ? t("連線失敗，請重新整理") : err.message; }) }));
}
const whereIs = (id) => (binned.some((x) => x.id === id || x.ids.includes(id)) ? t("這個模型在回收區") : gone.some((x) => x.ids?.includes(id)) ? t("模型已經永久刪除") : "");
async function seeMarks(id) {
  const r = await fetch(`/api/marks/${id}.json`);
  if (!r.ok) throw new Error(t("找不到這份標記"));
  const doc = await r.json(), m = models.find((x) => x.id === doc.open);
  if (!m) throw new Error(whereIs(doc.open) || t("這個模型已移除或搬走"));
  const now = shown?.userData;
  if (now?.model.id !== m.id || now.model.v !== m.v || now.compared || current !== m.id) await open(m);
  if (current !== m.id || shown?.userData.model.id !== m.id) return; // something else was opened meanwhile
  if (marking) setMarking(false);
  if (measuring) setMeasuring(false);
  if (picked) choose(null);
  seeing = doc;
  makeRoom();
  if (innerWidth <= 700) openTasks(false);
  const old = doc.marks.some((x) => models.find((y) => y.id === x.id)?.v !== x.v);
  $("#seeing").replaceChildren(el("span", { textContent: doc.text }), ...(old ? [el("small", { className: "warn", textContent: t("模型已更新，位置可能不準") })] : []),
    el("div", {}, ...doc.marks.map((x, i) => el("button", { textContent: i + 1, title: t("看標記 {n}", { n: i + 1 }), onclick: () => lookAt(x.view) })), el("button", { textContent: t("關閉"), onclick: stopSeeing })));
  $("#seeing").hidden = false;
  lookAt(doc.marks[0].view);
}
function stopSeeing() { seeing = null; $("#seeing").hidden = true; draw(); }
function lookAt(v) {
  if (!apartBtn.hidden && (v.apart !== isApart() || v.own || (v.pose || "") !== poseBtn.value)) setApart(v.apart, v.pose, v.own);
  changeCut({ on: Boolean(v.cut), ...v.cut });
  $("#cutat").value = cut.at * 1000;
  // A narrower window than the one it was marked in stands further back.
  const fov = THREE.MathUtils.degToRad(camera.fov) / 2, half = (aspect) => Math.min(fov, Math.atan(Math.tan(fov) * aspect));
  controls.target.set(...v.target);
  camera.position.set(...v.eye).sub(controls.target).multiplyScalar(Math.max(1, Math.sin(half(v.aspect)) / Math.sin(half(camera.aspect)))).add(controls.target);
  controls.update();
  camera.updateMatrixWorld();
  draw();
}
loadTasks();
clearPoints();

q.oninput = render;

const notice = $("#notice");
// On a phone the tools may need a second row, and the details then leave room for it.
new ResizeObserver(() => document.body.style.setProperty("--bar", `${$("#bar").offsetHeight}px`)).observe($("#bar"));
function say(text, label, act) { notice.replaceChildren(text, ...(label ? [el("button", { textContent: label, onclick: act })] : [])); notice.hidden = false; }
let lastModels = "";
async function loadModels(now = "") {
  const r = await fetch("/api/models" + now);
  if (!r.ok) throw new Error(r.status);
  const text = await r.text();
  if (text === lastModels) return false;
  const { models: found, layouts, english, drop: folders = null, absent: without = {}, deleted = [], gone: ended = [], binProblem: problem = "", trashDays: days = 0 } = JSON.parse(text);
  learn(english);
  const before = JSON.stringify([absent, binned, gone]);
  // An assembly is a list of places for models we already have.
  const assemblies = layouts.map((a) => {
    const parts = [], missing = [];
    for (const [stem, places] of Object.entries(a.parts)) {
      const mine = found.filter((m) => m.title === a.title && m.stem === stem && m.kind !== "old");
      const model = mine.find((m) => m.source === "專案") || mine[0];
      if (model) parts.push({ model, places }); else missing.push(stem);
    }
    return { ...a, parts, missing, label: t("組裝圖"), kind: "main", v: JSON.stringify(parts.map((p) => [p.model.v, p.places])), mtime: Math.max(...parts.map((p) => p.model.mtime)) };
  }).filter((a) => a.parts.length);
  models = [...assemblies, ...found];
  lastModels = text;
  [absent, binned, gone, binProblem, trashDays, drop] = [without, deleted, ended, problem, days, folders];
  if (JSON.stringify([absent, binned, gone]) !== before) renderTasks();
  showBin();
  showDrop();
  return true;
}
// Pick up changes without a reload. This alone never swaps the model on screen; it only says there is a newer one.
let refreshing = null;
function refresh(query) {
  return (refreshing ||= (async () => {
    if (!(await loadModels(query))) return;
    const top = list.scrollTop;
    render();
    list.scrollTop = top;
    const now = models.find((m) => m.id === current), was = openModel;
    if (now && was?.busy && !now.busy) open(now); // its 3D view is ready
    else if (!now) { if (was) say(whereIs(was.id) || t("這個模型的檔案已移除或搬走")); }
    else if (was && now.v !== was.v) say(t("這個模型有新版"), t("載入"), () => open(models.find((x) => x.id === now.id) || now));
    else if (was && shown && !now.parts && JSON.stringify(now) !== JSON.stringify(was)) {
      openModel = now;
      if (![...info.querySelectorAll(".compare")].some((x) => x.childNodes.length)) showInfo(now); // not while comparing versions
    }
    const m = printsOf && models.find((x) => x.id === printsOf);
    if (m && printsBox.open) showRecords(m);
  })().finally(() => { refreshing = null; }));
}
const refreshBtn = $("#refresh");
refreshBtn.onclick = async () => {
  refreshBtn.disabled = true;
  refreshBtn.textContent = t("更新中…");
  let done = t("已更新");
  try {
    await Promise.all([refresh(drop ? "?now" : ""), loadTasks(!typing())]);
    // Pressing the button asks for the latest, so the model on screen may change too.
    const now = models.find((m) => m.id === current);
    if (now && now.v !== openModel?.v) open(now);
  } catch { done = t("更新失敗"); }
  refreshBtn.textContent = done;
  refreshBtn.title = done === t("已更新") ? t("快速鍵 {key}", { key: "R" }) : t("連線失敗，登入可能已過期，請重新載入頁面");
  setTimeout(() => { refreshBtn.disabled = false; refreshBtn.textContent = t("更新"); }, 1500);
};

// The folders in which the owner puts files: where they are, and a look every few seconds for something new, as long as somebody sees the page.
const dropBox = $("#drop");
function showDrop() {
  dropBox.hidden = !drop;
  if (!drop) return;
  const rows = drop.folders.map(({ path, missing, unread }) => {
    const where = el("code", { textContent: path, title: path }), copy = el("button", { type: "button", textContent: t("複製") });
    copy.setAttribute("aria-label", t("複製資料夾位置"));
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(path); copy.textContent = t("已複製"); } catch { getSelection().selectAllChildren(where); copy.textContent = t("已選取"); } // not allowed here: ready for the owner to copy
      setTimeout(() => { copy.textContent = t("複製"); }, 1500);
    };
    return el("div", {}, where, copy, ...(missing ? [el("small", { className: "warn", textContent: t("找不到這個資料夾") })] : unread ? [el("small", { className: "warn", textContent: t("讀不到這個資料夾") })] : []));
  });
  dropBox.replaceChildren(el("small", { textContent: t("把 STL 或 3MF 放進這個資料夾，就會出現在上面：") }), ...rows, ...(drop.unreadable ? [el("small", { className: "warn", textContent: t("有 {n} 個檔案讀不到", { n: drop.unreadable }) })] : []));
}
async function watchDrop(wait = 3000) {
  await new Promise((r) => setTimeout(r, wait));
  let next = 3000;
  if (!document.hidden) try {
    const r = await fetch("/api/drops");
    if (!r.ok) throw new Error(r.status);
    const { code, busy } = await r.json();
    if (code !== drop?.code) {
      await refreshing?.catch(() => {});
      await Promise.all([refresh("?now=seen"), loadTasks()]);
      if (!openModel && models.length) await open(models.find((m) => !m.parts) || models[0]); // the first one in an empty list
    }
    if (busy) next = 1000;
  } catch { next = 30000; } // offline, or the login is over
  watchDrop(next);
}

const unsaved = () => [...drafts.values()].some((x) => x.trim()) || [...markDrafts.values()].some((d) => d.marks.length || d.text.trim());
$("#settingsbtn").onclick = () => openSettings(unsaved);
reopenSettings(unsaved);

// Keys, for a computer. They stay out of the way while typing.
function step(by) {
  const all = [...list.querySelectorAll("button")].filter((b) => !b.closest("details:not([open])")), at = all.findIndex((b) => b.dataset.id === current);
  const next = all[at < 0 ? 0 : at + by];
  if (next) { next.click(); next.scrollIntoView({ block: "nearest" }); }
}
const press = (id) => () => { const b = $(id); if (!b.hidden) b.click(); };
const KEYS = { ArrowDown: () => step(1), ArrowUp: () => step(-1), "/": () => q.focus(), 0: resetView, m: press("#measure"), n: press("#mark"), s: press("#section"), a: press("#apart"), p: press("#pose"), t: press("#twist"), r: press("#refresh"),
  ...Object.fromEntries(["iso", "top", "bottom", "front", "side"].map((v, i) => [i + 1, () => { if (shown) view(v); }])) };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || $("dialog[open]")) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { if (e.key === "Escape" && e.target === q) { q.value = ""; render(); q.blur(); } return; }
  const act = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (act) { e.preventDefault(); act(); }
});

// `model-tasks shot` opens the page as /?shot and takes its pictures through this (shot.mjs). Nothing opens by itself then.
if (new URLSearchParams(location.search).has("shot")) {
  await loadModels();
  window.viewer = { THREE, renderer, scene, lamp, plane, cutLines, info, store, models, open, setApart, compare, changeCut, get shown() { return shown; } };
} else try {
  await loadModels();
  const real = models.filter((m) => !m.parts), wanted = location.hash.slice(1);
  const first = models.find((m) => "#" + m.id === location.hash) || real.filter((m) => m.kind === "main").sort((a, b) => b.mtime - a.mtime)[0] || real[0];
  const ids = new Set(models.map(thumbKey));
  try { for (const k of Object.keys(localStorage)) if (k.startsWith("thumb:") && !ids.has(k)) localStorage.removeItem(k); } catch { /* storage may be blocked */ }
  try { seen = JSON.parse(store.get("seen")); } catch { /* start over */ }
  if (!seen || typeof seen !== "object") { // first visit: nothing is new
    seen = Object.fromEntries(real.map((m) => [m.id, m.v]));
    store.set("seen", JSON.stringify(seen));
  }
  current = first?.id;
  render();
  if (first) await open(first);
  if (wanted && wanted !== first?.id && whereIs(wanted)) say(whereIs(wanted), ...(binned.length ? [t("看回收區"), () => binBtn.click()] : []));
  ready = true;
  drawThumbs();
  if (drop) watchDrop();
} catch (e) {
  list.textContent = t("無法載入清單，請重新整理（登入可能已過期）");
}
