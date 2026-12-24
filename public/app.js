import * as THREE from "/three.js";

const $ = (s) => document.querySelector(s);
const main = $("main"), info = $("#info"), list = $("#list"), q = $("#q");
let models = [], current = null, shown = null, radius = 100, token = 0;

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
const reach = () => { const half = THREE.MathUtils.degToRad(camera.fov) / 2; return Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect))); };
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

// Models are in mm; the page shows cm.
const cm = (mm, digits = 3) => (mm / 10).toFixed(digits);
const VIEWS = { iso: [1, -1.3, 0.9], top: [0, -0.001, 1], front: [0, -1, 0], side: [1, 0, 0], bottom: [0, -0.001, -1], figure: [1, -0.6, 0.35] };
const firstView = (m) => (m?.figure ? "figure" : m?.picture ? "top" : "iso");
function fit(direction) {
  controls.target.set(0, 0, 0);
  camera.position.copy(direction).setLength((radius / reach()) * 1.1);
  camera.near = radius / 100;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.update();
  camera.updateMatrixWorld(); // a click may come before the next drawing
  draw();
}
function view(name) {
  const own = name === "front" && models.find((m) => m.id === current)?.front;
  fit(new THREE.Vector3(...(own || VIEWS[name])));
}
for (const b of document.querySelectorAll("#views [data-v]")) b.onclick = () => view(b.dataset.v);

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
function pick(value) {
  color = value;
  store.set("color", value);
  paint();
}
// In an assembly each kind of part gets its own shade of the chosen colour.
const SHADES = [1, 0.7, 0.85, 0.55];
function tint(group, value) {
  for (const x of group.children) {
    const c = new THREE.Color(x.userData.fixed || value);
    if (!x.userData.fixed) c.multiplyScalar(SHADES[x.userData.kind % SHADES.length]);
    x.material.color.copy(c);
    x.children[0]?.material.color.copy(x.userData.fixed ? new THREE.Color(value) : c).lerp(new THREE.Color("#ffb454"), 0.65);
  }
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
  if (shown) tint(shown, value);
  document.body.style.setProperty("--model", value);
  document.body.style.setProperty("--back", "#" + scene.background.getHexString());
  draw();
}

paint();

const time = (s) => { const min = Math.round(s.seconds / 60), h = Math.floor(min / 60); return `${h ? h + " 小時 " : ""}${min % 60} 分`; };
function printInfo(m) {
  const line = (textContent, warn) => el("small", { textContent, className: warn ? "warn" : "" });
  const [s] = m.slices, many = m.slices.length > 1;
  if (!s) return [line("還沒有切片檔，無法估計列印時間")];
  return [el("div", { className: "facts" },
    ...m.slices.map((x) => line(`${x.copies > 1 || many ? x.copies + " 件：" : ""}列印約 ${time(x)} · ${x.grams < 10 ? x.grams.toFixed(1) : x.grams.toFixed(0)} g ${x.filament}`)),
    line(`${s.walls} 層壁 · ${s.bottoms} 層底 · 層高 ${s.layer} mm · ${s.support ? "要支撐" : "免支撐"} · ${s.printer} · ${s.plate}`),
    ...(m.slices.some((x) => x.stale) ? [line("切片檔比模型舊，請重新切片再印", true)] : []))];
}
// Every button of a model in one block; the file you print from comes first.
function actions(m) {
  const many = m.slices.length > 1;
  const links = m.picture
    ? [m.print && [`/api/picture/${m.id}.print`, "下載列印檔"], m.slices[0] && [`/api/picture/${m.id}.gcode`, "下載切片檔"]].filter(Boolean)
    : [...m.slices.map((x) => [`/api/slice/${x.id}`, `下載${x.stale ? "舊" : ""}切片檔${x.copies > 1 || many ? `（${x.copies} 件）` : ""}`, x.stale]), [`/api/model/${m.id}?download`, "下載 STL"]];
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
  if (!r.ok) throw new Error(v.startsWith("tune/") && r.status < 500 ? await r.text() : r.status === 404 ? "檔案已更新或不存在，請按「更新」" : "伺服器錯誤 " + r.status);
  const buffer = await r.arrayBuffer(), [count, triangles] = new Uint32Array(buffer, 0, 2), end = 8 + count * 12;
  const points = new Float32Array(buffer, 8, count * 3), order = new (count > 65535 ? Uint32Array : Uint16Array)(buffer, end, triangles * 3);
  const p = new Float32Array(triangles * 9);
  for (let i = 0; i < order.length; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = points[order[i] * 3 + k];
  const geo = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  if (!(geo.boundingBox.getSize(new THREE.Vector3()).length() > 0)) throw new Error("模型是空的");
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
  const r = await fetch(`/api/picture/${m.id}.${m.picture}?v=${m.v}`);
  if (!r.ok) throw new Error(r.status === 404 ? "檔案已不存在，請重新整理" : "伺服器錯誤 " + r.status);
  const texture = async (blob) => {
    const t = new THREE.Texture(await createImageBitmap(blob));
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  if (m.picture === "png") { // no 3D preview: show the picture as a flat card
    const map = await texture(await r.blob()), w = m.size?.width || 60, g = new THREE.PlaneGeometry(w, (w * map.image.height) / map.image.width);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    return [{ geometry: g.toNonIndexed(), map }];
  }
  const buffer = await r.arrayBuffer(), view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("預覽檔格式不對");
  const jsonSize = view.getUint32(12, true), doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const bytes = (v) => new Uint8Array(buffer, 28 + jsonSize + (v.byteOffset || 0), v.byteLength);
  const read = (i) => {
    const a = doc.accessors[i], b = bytes(doc.bufferViews[a.bufferView]), n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    return new { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType](b.slice(a.byteOffset || 0).buffer, 0, n);
  };
  return Promise.all(doc.meshes[0].primitives.map(async (p) => {
    const g = new THREE.BufferGeometry(), pbr = doc.materials[p.material].pbrMetallicRoughness;
    const turned = (i, scale) => { const s = read(i), o = new Float32Array(s.length); for (let k = 0; k < s.length; k += 3) { o[k] = s[k] * scale; o[k + 1] = -s[k + 2] * scale; o[k + 2] = s[k + 1] * scale; } return new THREE.BufferAttribute(o, 3); };
    g.setAttribute("position", turned(p.attributes.POSITION, 1000));
    if (p.attributes.NORMAL !== undefined) g.setAttribute("normal", turned(p.attributes.NORMAL, 1));
    if (p.attributes.TEXCOORD_0 !== undefined) g.setAttribute("uv", new THREE.BufferAttribute(read(p.attributes.TEXCOORD_0), 2));
    g.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
    const image = pbr.baseColorTexture && doc.images[doc.textures[pbr.baseColorTexture.index].source];
    const geometry = g.toNonIndexed();
    if (!geometry.attributes.normal) geometry.computeVertexNormals(); // flat faces
    return { geometry, map: image && await texture(new Blob([bytes(doc.bufferViews[image.bufferView])], { type: image.mimeType })),
      color: pbr.baseColorFactor && "#" + new THREE.Color(...pbr.baseColorFactor.slice(0, 3)).getHexString() };
  }));
}
// One group for a single model or a whole assembly.
const ALONE = [{ at: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], apart: [0, 0, 0] }];
async function build(m) {
  if (m.picture) {
    const group = new THREE.Group();
    for (const { geometry, map, color: own } of await loadPicture(m)) {
      const x = solid(geometry, { kind: 0, place: ALONE[0], model: m, fixed: own || "#ffffff" });
      if (map) x.material.map = map;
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
// Put the parts together or apart, centre the result, and return its size.
function arrange(group, apart) {
  group.position.set(0, 0, 0);
  for (const x of group.children) x.position.set(...x.userData.place.at.map((v, i) => v + (apart ? x.userData.place.apart[i] : 0)));
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group), size = box.getSize(new THREE.Vector3());
  box.getCenter(group.position).negate();
  group.updateMatrixWorld(true);
  group.userData.radius = size.length() / 2;
  group.userData.size = size;
  return size;
}
function dispose(group) {
  group.traverse((x) => { x.geometry?.dispose(); x.material?.map?.dispose(); x.material?.dispose(); });
}

const apartBtn = $("#apart");
const isApart = () => apartBtn.getAttribute("aria-pressed") === "true";
apartBtn.onclick = () => { if (shown) setApart(!isApart()); };
function setApart(apart) {
  apartBtn.setAttribute("aria-pressed", apart);
  arrange(shown, apart);
  radius = shown.userData.radius;
  clearPoints();
  applyCut();
  fit(camera.position.clone());
}

// Clicking (not dragging) a part of an assembly shows which one it is.
let picked = null, pressed = null;
function choose(x) {
  if (picked) picked.material.emissive.set(0);
  picked = x;
  if (x) x.material.emissive.set(0x7a5200);
  const name = info.querySelector("summary i");
  if (name) name.textContent = x ? "｜" + x.userData.model.label : "";
  for (const b of info.querySelectorAll("[data-id]")) b.setAttribute("aria-current", b.dataset.id === x?.userData.model.id);
  draw();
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
  if (!pressed || !shown || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
  if (measuring) return addPoint(probe(e));
  if (marking) return e.button === 0 && !tracing ? addMark(under(e)) : undefined;
  if (shown.userData.assembly) choose(probe(e)?.mesh || null);
});

// Double click: a part of an assembly opens, anything else puts the view back.
const resetView = () => { if (shown) view(firstView(openModel)); };
renderer.domElement.addEventListener("dblclick", (e) => {
  if (measuring || marking || !shown) return;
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
  $("#cutpos").textContent = `${cm(cut.at * size, 2)} cm`;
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
  if (!a) readout.textContent = "點模型上的第一點";
  else if (!b) readout.textContent = `${a.thick ? `這裡厚 ${cm(a.thick)} cm。` : ""}再點第二點量距離`;
  else {
    const d = b.point.clone().sub(a.point);
    readout.textContent = `距離 ${cm(d.length())} cm（左右 ${cm(Math.abs(d.x))}、前後 ${cm(Math.abs(d.y))}、上下 ${cm(Math.abs(d.z))}）`;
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
  if (on && picked) choose(null);
  if (on) makeRoom();
  clearPoints();
}
$("#measure").onclick = () => setMeasuring(!measuring);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || printsBox.open) return;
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
  shown = group;
  if (group) {
    radius = group.userData.radius;
    tint(group, color);
    scene.add(group);
  }
  clearPoints();
  applyCut();
  stroke = null;
  if (marking && (!group || group.userData.compared)) setMarking(false); else showMarks();
}

// Compare with an earlier version: green is surface only the current one has, red is surface it lost.
const WORDS = { names: ["差異", "只看新版", "只看舊版"], same: "形狀沒有差異", differ: "綠色：新版才有的表面，紅色：已移除的表面" };
async function compare(m, v, out, words = WORDS) {
  const mine = ++token;
  for (const x of info.querySelectorAll(".compare")) x.replaceChildren();
  out.replaceChildren(el("small", { textContent: words === WORDS ? "比較中…" : "產生中…" }));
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
      tint(group, color);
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
    const dims = (s) => `${cm(s.x)} × ${cm(s.y)} × ${cm(s.z)}`;
    out.replaceChildren(...[
      change < 0.01 ? words.same : words.differ,
      dims(sa) === dims(sb) ? "外框尺寸沒變" : `外框 ${dims(sb)} → ${dims(sa)} cm`,
      `體積 ${vb.toFixed(2)} → ${va.toFixed(2)} cm³（${va >= vb ? "+" : ""}${((va / vb - 1) * 100).toFixed(1)}%）`,
    ].map((textContent) => el("small", { textContent })), ...buttons);
    return true;
  } catch (e) {
    if (mine === token) out.replaceChildren(el("small", { className: "warn", textContent: words === WORDS ? `無法比較：${e.message}` : e instanceof TypeError ? "連線失敗，登入可能已過期，請重新整理" : e.message }));
  }
}
// Try other sizes: letting go of a slider makes the shape on the Mac and shows it against the current one.
// The project is never changed. The last numbers stay in this browser.
const TRIED = { names: ["差異", "只看調整後", "只看原本"], same: "和原本一樣", differ: "綠色：調整後才有的表面，紅色：已移除的表面" };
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
    at.setAttribute("aria-label", c.label);
    at.oninput = () => { value.textContent = show(c, at.value); };
    at.oninput();
    at.onchange = apply;
    return { c, at, box: el("label", {}, el("span", { textContent: c.label }), value, at, el("small", { textContent: `原本 ${show(c, c.value)}。${c.hint}` })) };
  });
  async function apply() {
    const values = Object.fromEntries(rows.map(({ c, at }) => [c.id, String(Number(at.value))])), query = new URLSearchParams(values);
    store.set(key, JSON.stringify(values));
    save.replaceChildren();
    if (rows.every(({ c, at }) => Number(at.value) === c.value)) { out.replaceChildren(); return reset(); }
    if (await compare({ ...m, v: `tune/${m.id}.mesh?${query}&design=${design}` }, { id: m.v }, out, TRIED)) {
      save.replaceChildren(el("a", { href: `/api/tune/${m.id}.stl?${query}`, textContent: "下載調整後的 STL", download: "" }), el("button", { type: "button", textContent: "回到原本", onclick: reset }));
    }
  }
  function reset() { store.set(key, "{}"); open(m); }
  const box = el("details", { className: "tune", open: tuneOpen }, el("summary", { textContent: "調整尺寸" }),
    ...(note ? [el("small", { textContent: note })] : []), ...rows.map((r) => r.box),
    ...(rows.some(({ c, at }) => Number(at.value) !== c.value) ? [el("button", { type: "button", textContent: "套用上次的數字", onclick: (e) => { e.target.remove(); apply(); } })] : []), out, save);
  box.ontoggle = (e) => { e.stopPropagation(); tuneOpen = box.open; };
  return [box];
}
function versionInfo(m) {
  if (!m.versions?.length) return [el("small", { textContent: "還沒有舊版可比較，之後有更新會自動保留" })];
  const out = el("div", { className: "compare" });
  const choice = el("select", {}, el("option", { value: "", textContent: "和舊版比較…" }),
    ...m.versions.map((v, i) => el("option", { value: i, textContent: `${when(v.mtime)} 的版本${v.note ? `（${v.note}）` : ""}` })));
  choice.setAttribute("aria-label", "和舊版比較");
  choice.onchange = () => (choice.value === "" ? open(m) : compare(m, m.versions[choice.value], out));
  return [choice, out];
}

let openSize = null, openModel = null;
function showInfo(m) {
  const s = openSize, wide = innerWidth >= 1100;
  const gap = (textContent) => el("s", { textContent });
  const side = (name, mm) => el("span", {}, name + " ", el("b", { textContent: cm(mm, 2) }));
  const skip = (textContent) => el("i", { hidden: true, textContent }); // read as text, not shown
  const dims = el("div", { className: "dims", hidden: m.picture === "png" }, side("長", s.x), skip(" × "), side("寬", s.y), skip(" × "), side("高", s.z), skip(" cm"));
  const box = el("details", { open: (store.get("infoOpen") ?? (wide ? "1" : "0")) === "1" },
    el("summary", {}, el("strong", {}, el("small", { textContent: m.title }), gap("｜"), m.label, ...(m.kind === "main" ? [] : [gap("｜"), el("span", { textContent: KINDS[m.kind] })]), el("i"))),
    el("div", { className: "body" }, dims,
      ...(m.parts ? partInfo(m) : [
        ...(m.picture ? pictureInfo(m) : [...printInfo(m), actions(m), ...tuneInfo(m), ...versionInfo(m)]),
        el("small", { className: "path", textContent: `${m.source} · ${m.file}` })])));
  const place = () => document.body.classList.toggle("details", box.open);
  box.ontoggle = () => { store.set("infoOpen", box.open ? "1" : "0"); place(); };
  place();
  info.replaceChildren(box);
  info.classList.remove("busy");
  info.scrollTop = 0;
}
async function open(m) {
  const mine = ++token;
  current = m.id;
  openModel = m;
  notice.hidden = true;
  setScope(m.parts ? { title: m.title } : m);
  history.replaceState(null, "", "#" + m.id);
  mark();
  const title = info.querySelector("summary strong"); // the card keeps its size while the next model loads
  (title || info).textContent = `載入 ${m.label}…`;
  info.classList.toggle("busy", Boolean(title));
  apartBtn.hidden = true;
  // A picture alone has no real size, so there is nothing to measure or cut.
  const flat = m.picture === "png";
  $("#measure").hidden = $("#section").hidden = flat;
  main.classList.toggle("fixed", Boolean(m.picture)); // pictures and figures have their own colours
  if (flat) { setMeasuring(false); cut.on = false; }
  apartBtn.setAttribute("aria-pressed", false);
  try {
    const group = await build(m); // the previous model stays on screen until this one is ready
    if (mine !== token) return dispose(group);
    openSize = group.userData.size;
    Object.assign(group.userData, { assembly: Boolean(m.parts), model: m });
    stopSeeing();
    put(group);
    apartBtn.hidden = !m.parts;
    showInfo(m);
    markSeen(m);
    view(firstView(m));
  } catch (e) {
    if (mine !== token) return;
    put(null);
    info.classList.remove("busy");
    info.textContent = `打不開 ${m.label}：${e.message}`;
  }
}
function pictureInfo(m) {
  const colors = el("div", { className: "inks" }, ...m.colors.map((c) => { const i = el("i", { title: c }); i.style.background = c; return i; }));
  const facts = [!m.figure && m.colors.length && `${m.colors.length} 種耗材`, m.layer && `層高 ${[m.layer].flat().join("／")} mm`, m.swaps && `換色 ${m.swaps} 次`].filter(Boolean);
  const [s] = m.slices, line = (textContent) => el("small", { textContent });
  const lines = [...(s ? [line(`列印約 ${time(s)} · ${s.grams.toFixed(0)} g ${s.filament} · ${s.printer} · ${s.plate}`)] : []), ...(facts.length ? [line(facts.join(" · "))] : []),
    ...(m.picture === "png" ? [line("這件作品沒有 3D 預覽，只顯示圖片")] : [])];
  return [...(m.colors.length ? [colors] : []), ...(lines.length ? [el("div", { className: "facts" }, ...lines)] : []),
    ...(m.note ? [line(m.note)] : []), actions(m),
    ...(m.steps?.length ? [el("details", { className: "steps", open: true, ontoggle: (e) => e.stopPropagation() }, el("summary", { textContent: "列印步驟" }), el("ol", {}, ...m.steps.map((t) => el("li", { textContent: t }))))] : [])];
}
function partInfo(m) {
  const buttons = m.parts.map((p) => {
    const b = el("button", { textContent: `${p.model.label} ×${p.places.length}`, title: "打開這個零件", onclick: () => open(p.model) });
    b.dataset.id = p.model.id;
    return b;
  });
  return [el("small", { textContent: "點畫面上的零件看名稱，點下面的按鈕打開零件" }),
    ...(m.problem ? [el("small", { className: "warn", textContent: m.problem })] : []),
    ...(m.missing.length ? [el("small", { className: "warn", textContent: `缺少 ${m.missing.length} 種零件：${m.missing.join("、")}` })] : []), el("div", { className: "parts" }, ...buttons)];
}

const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KINDS = { main: "", test: "試印件", old: "舊版" };
let saved = {};
try { saved = JSON.parse(localStorage.getItem("folders")) || {}; } catch { /* storage may be blocked; use defaults */ }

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
  if (url && version === String(m.mtime)) setThumb(tile, url); else watcher.observe(box);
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
      tint(group, "#ffffff");
      set.add(group);
      cam.position.set(...VIEWS[firstView(m)]).setLength((group.userData.radius / Math.sin(Math.PI / 12)) * 0.95);
      cam.lookAt(0, 0, 0);
      r.render(set, cam);
      const url = r.domElement.toDataURL("image/webp", 0.85);
      set.remove(group);
      dispose(group);
      store.set(thumbKey(m), `${m.mtime}|${url}`);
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
  const t = new Date(m.mtime).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const last = m.log?.at(-1), tag = (textContent, className) => el("b", { textContent, className });
  const tags = [
    !m.parts && m.kind !== "old" && seen[m.id] !== m.v && tag(seen[m.id] ? "有新版" : "新", "fresh"),
    m.slices?.some((x) => x.stale) && tag("切片過期", "warn"),
    last && tag(RESULTS[last.result], last.result === "good" ? "good" : "warn"),
  ].filter(Boolean);
  const b = el("button", { onclick: () => open(models.find((x) => x.id === m.id) || m), title: m.parts ? "" : `${m.source} · ${m.file}` }, thumb(m),
    el("span", {}, m.label, ...tags, el("small", { textContent: m.parts ? `${m.parts.reduce((n, p) => n + p.places.length, 0)} 件` : t })));
  b.dataset.id = m.id;
  b.onpointerenter = () => { if (!m.picture) for (const p of m.parts || [{ model: m }]) loadGeometry(p.model.v).catch(() => {}); }; // likely the next one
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
    const text = `${m.title} ${m.label} ${KINDS[m.kind]} ${m.file || ""} ${m.source || ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  watcher.disconnect();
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
    return folder(title, title, mine.filter((m) => !m.parts).length, mine.some((m) => m.id === current), forced, kids);
  }));
  if (!hits.length) list.textContent = models.length ? "找不到符合的模型" : "沒有 STL 模型";
}
function mark() {
  for (const b of list.querySelectorAll("button")) b.setAttribute("aria-current", b.dataset.id === current);
}
// Task list, shared with the AIs, who use the model-tasks command.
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
      if (!r.ok) throw new Error(r.status < 500 ? await r.text() : "伺服器錯誤");
      for (const k of keys) drafts.delete(k);
      document.activeElement.blur();
      await loadTasks(true);
    } catch (err) {
      out.textContent = `沒有儲存：${err instanceof TypeError ? "連線失敗，登入可能已過期，請重新整理" : err.message}`;
      button.disabled = false;
    }
  };
  return form;
}
function replyForm(t) {
  const key = `reply${t.id}`;
  const text = draftField("textarea", key, { placeholder: "寫意見（可留空，只改狀態）" });
  text.setAttribute("aria-label", "意見");
  const status = el("select", {}, el("option", { value: "", textContent: `維持「${STATUS[t.status]}」` }),
    ...Object.entries(STATUS).filter(([s]) => s !== t.status).map(([value, name]) => el("option", { value, textContent: `改成「${name}」` })));
  status.setAttribute("aria-label", "狀態");
  return taskForm(`/api/tasks/${t.id}`, (b) => [text, el("div", {}, status, b)], "儲存", [key], () => ({ text: text.value, status: status.value }));
}

// Print records: how each real print came out.
const RESULTS = { good: "合用", adjust: "要調整", failed: "失敗" };
const printsBox = $("#prints");
let printsOf = null;
function printsButton(m) {
  const last = m.log.at(-1);
  return [el("button", { textContent: `列印紀錄${m.log.length ? `（${m.log.length}）` : ""}`, onclick: () => openPrints(m) }),
    ...(last ? [el("small", { className: last.result === "good" ? "" : "warn", textContent: `最近一次：${RESULTS[last.result]}${last.v === m.v ? "" : "（印的是舊版）"}` })] : [])];
}
// Shrinking also drops the camera's location data.
async function shrink(file) {
  const image = await createImageBitmap(file).catch(() => { throw new Error(`「${file.name}」打不開，請用 JPG 或 PNG`); });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const c = el("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) }), pen = c.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, c.width, c.height);
  pen.drawImage(image, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82).split(",")[1];
}
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("連線失敗，登入可能已過期，請重新整理"); });
  if (!r.ok) throw new Error(r.status < 500 ? await r.text() : "伺服器錯誤");
  return r.json();
}
async function sendPrint(url, body) { await post(url, body); await refresh(); }
function openPrints(m) {
  printsOf = m.id;
  const out = el("output"), button = el("button", { textContent: "儲存" });
  const result = el("select", { required: true }, el("option", { value: "", textContent: "結果如何？" }), ...Object.entries(RESULTS).map(([value, textContent]) => el("option", { value, textContent })));
  result.setAttribute("aria-label", "結果");
  const text = el("textarea", { placeholder: "備註，例如用了什麼材料、哪裡太緊（可留空）", maxLength: 4000 });
  text.setAttribute("aria-label", "備註");
  const photos = el("input", { type: "file", accept: "image/*", multiple: true });
  photos.setAttribute("aria-label", "照片，最多 4 張");
  const form = el("form", {}, result, text, el("label", {}, el("small", { textContent: "照片（最多 4 張）" }), photos), el("div", {}, button), out);
  form.onsubmit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    out.textContent = "";
    try {
      if (photos.files.length > 4) throw new Error("一次最多 4 張照片");
      const shots = [];
      for (const f of photos.files) shots.push(await shrink(f));
      await sendPrint(`/api/prints/${m.id}`, { result: result.value, text: text.value, photos: shots });
      form.reset();
    } catch (err) { out.textContent = `沒有儲存：${err.message}`; }
    button.disabled = false;
  };
  printsBox.replaceChildren(el("header", {}, el("strong", { textContent: `列印紀錄｜${m.label}` }), el("button", { textContent: "關閉", onclick: () => printsBox.close() })), form, el("div", { className: "records" }));
  showRecords(m);
  if (!printsBox.open) printsBox.showModal();
}
function showRecords(m) {
  const rows = [...m.log].reverse().map((e) => {
    const remove = el("button", { textContent: "刪除", onclick: async () => {
      if (!confirm("刪除這筆紀錄和照片？")) return;
      remove.disabled = true;
      try { await sendPrint(`/api/prints/${m.id}/${e.id}/delete`, {}); } catch (err) { remove.disabled = false; alert(`沒有刪除：${err.message}`); }
    } });
    return el("article", { className: e.result }, el("div", {}, el("strong", { textContent: RESULTS[e.result] }), el("small", { textContent: `${when(e.at)}${e.v === m.v ? "" : " · 舊版模型"}` }), remove),
      ...(e.text ? [el("p", { textContent: e.text })] : []),
      ...e.photos.map((p) => el("a", { href: `/api/photo/${p}.jpg`, target: "_blank" }, el("img", { src: `/api/photo/${p}.jpg`, alt: "列印照片", loading: "lazy" }))));
  });
  printsBox.querySelector(".records").replaceChildren(...(rows.length ? rows : [el("p", { textContent: "還沒有紀錄" })]));
}
printsBox.onclose = () => { printsOf = null; };

let adding = false;
function addForm() {
  const title = draftField("input", "title", { placeholder: "要做什麼？", required: true, maxLength: 200 });
  title.setAttribute("aria-label", "任務標題");
  const text = draftField("textarea", "text", { placeholder: "說明（可留空）" });
  text.setAttribute("aria-label", "說明");
  const target = scope;
  const form = taskForm("/api/tasks", (b) => [el("small", { textContent: `加到：${target.title}${target.label ? "｜" + target.label : "（整個資料夾）"}` }), title, text, el("div", {}, b)],
    "新增任務", ["title", "text"], () => ({ title: title.value, text: text.value, project: target.title, model: target.stem }));
  const submit = form.onsubmit;
  form.onsubmit = async (e) => { adding = false; await submit(e); if (form.isConnected) adding = true; };
  return form;
}
function renderTasks() {
  const last = (t) => t.log.at(-1);
  const mine = tasks.filter(inScope);
  const rows = (s) => mine.filter((t) => t.status === s).sort((a, b) => Date.parse(last(b).at) - Date.parse(last(a).at)).map((t) =>
    fold(t.id, t.title, STATUS[t.status], [replyForm(t), ...[...t.log].reverse().map((e) =>
      el("p", {}, el("small", { textContent: `${e.by} · ${TYPES[e.type] || e.type} · ${when(e.at)}${e.status ? " · → " + (STATUS[e.status] || e.status) : ""}` }), e.text || "", ...(e.marks ? [markLinks(e.marks)] : [])))]));
  const open = ["doing", "review", "todo"].flatMap(rows), done = rows("done");
  taskBtn.textContent = `任務 ${open.length}`;
  const where = showAll || !scope ? "全部任務" : scope.label || scope.title;
  const head = el("div", { id: "taskhead" }, el("strong", { textContent: where }));
  if (scope && !showAll) head.append(el("button", { textContent: adding ? "取消" : "新增", onclick: () => { adding = !adding; renderTasks(); if (adding) taskPanel.querySelector("form input")?.focus(); } }));
  if (scope) head.append(el("button", { textContent: showAll ? "只看選取的" : "看全部", onclick: () => { showAll = !showAll; renderTasks(); } }));
  taskPanel.replaceChildren(head, ...(adding && scope && !showAll ? [addForm()] : []), ...(open.length ? open : [el("p", { textContent: "沒有未完成的任務" })]),
    ...(done.length ? [fold("done", "已完成", done.length, done)] : []));
}
async function loadTasks(force) {
  if (!force && typing()) return; // never redraw under someone's cursor
  try {
    const r = await fetch("/api/tasks");
    if (!r.ok) throw new Error(r.status);
    const text = await r.text();
    if (!force && (text === lastTasks || typing())) return;
    tasks = JSON.parse(text);
    lastTasks = text;
    renderTasks();
  } catch {
    taskBtn.textContent = "任務（讀取失敗）";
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
const viewNow = () => ({ eye: hundredths(camera.position), target: hundredths(controls.target), aspect: Math.round(camera.aspect * 100) / 100, apart: isApart(),
  cut: cut.on ? { axis: cut.axis, at: cut.at, flip: cut.flip } : null });
function addMark(u, line) {
  if (!u) return;
  const d = draft();
  if (d.marks.length >= MOST_MARKS) { $("#markhint").textContent = `最多 ${MOST_MARKS} 個標記，請先存成任務`; return draw(); }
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
  markBtn.textContent = n && !marking ? `標記（${n}）` : "標記";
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
    $("#markhint").textContent = d.marks.length ? `${d.marks.length} 個標記` : tracing ? "拖曳圈出要改的地方" : "點要改的地方";
    marker.querySelector("output").textContent = "";
  }
  draw();
}
function setMarking(on) {
  if (on && !shown) return;
  if (on && shown.userData.compared) return open(openModel).then(() => { if (shown && !shown.userData.compared) setMarking(true); }); // mark the real model, not a comparison
  if (on && measuring) setMeasuring(false);
  marking = on;
  stroke = null;
  if (on) {
    if (picked) choose(null);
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
  save.textContent = "儲存中…";
  out.textContent = "";
  try {
    const { task } = await post("/api/marks", { open: m.id, text: d.text, marks, shots });
    if (markDrafts.get(m.id) === d) markDrafts.delete(m.id);
    if (shown?.userData.model.id === m.id) setMarking(false);
    await loadTasks(true);
    notice.replaceChildren("已存成任務，AI 看得到標記和圖片", el("button", { textContent: "看任務", onclick: () => { notice.hidden = true; opened.add(task); openTasks(true); renderTasks(); } }));
    notice.hidden = false;
  } catch (err) {
    save.disabled = false;
    out.textContent = `沒有儲存：${err.message}`;
  }
  save.textContent = "存成任務";
};
// Saved marks, from the task list.
function markLinks(id) {
  const src = `/api/marks/${id}-1.jpg`;
  return el("span", { className: "marked" }, el("a", { href: src, target: "_blank" }, el("img", { src, alt: "標記的圖片", loading: "lazy" })),
    el("button", { type: "button", textContent: "在模型上看", onclick: (e) => seeMarks(id).catch((err) => { e.target.textContent = err instanceof TypeError ? "連線失敗，請重新整理" : err.message; }) }));
}
async function seeMarks(id) {
  const r = await fetch(`/api/marks/${id}.json`);
  if (!r.ok) throw new Error("找不到這份標記");
  const doc = await r.json(), m = models.find((x) => x.id === doc.open);
  if (!m) throw new Error("這個模型已移除或搬走");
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
  $("#seeing").replaceChildren(el("span", { textContent: doc.text }), ...(old ? [el("small", { className: "warn", textContent: "模型已更新，位置可能不準" })] : []),
    el("div", {}, ...doc.marks.map((x, i) => el("button", { textContent: i + 1, title: `看標記 ${i + 1}`, onclick: () => lookAt(x.view) })), el("button", { textContent: "關閉", onclick: stopSeeing })));
  $("#seeing").hidden = false;
  lookAt(doc.marks[0].view);
}
function stopSeeing() { seeing = null; $("#seeing").hidden = true; draw(); }
function lookAt(v) {
  if (!apartBtn.hidden && v.apart !== isApart()) setApart(v.apart);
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
let lastModels = "";
async function loadModels() {
  const r = await fetch("/api/models");
  if (!r.ok) throw new Error(r.status);
  const text = await r.text();
  if (text === lastModels) return false;
  const { models: found, layouts } = JSON.parse(text);
  // An assembly is a list of places for models we already have.
  const assemblies = layouts.map((a) => {
    const parts = [], missing = [];
    for (const [stem, places] of Object.entries(a.parts)) {
      const mine = found.filter((m) => m.title === a.title && m.stem === stem && m.kind !== "old");
      const model = mine.find((m) => m.source === "專案") || mine[0];
      if (model) parts.push({ model, places }); else missing.push(stem);
    }
    return { ...a, parts, missing, label: "組裝圖", kind: "main", v: JSON.stringify(parts.map((p) => [p.model.v, p.places])), mtime: Math.max(...parts.map((p) => p.model.mtime)) };
  }).filter((a) => a.parts.length);
  models = [...assemblies, ...found];
  lastModels = text;
  return true;
}
// Pick up changes without a reload. This alone never swaps the model on screen; it only says there is a newer one.
let refreshing = null;
function refresh() {
  return (refreshing ||= (async () => {
    if (!(await loadModels())) return;
    const top = list.scrollTop;
    render();
    list.scrollTop = top;
    const now = models.find((m) => m.id === current), was = openModel;
    const say = (text, m) => { notice.replaceChildren(text, ...(m ? [el("button", { textContent: "載入", onclick: () => open(models.find((x) => x.id === m.id) || m) })] : [])); notice.hidden = false; };
    if (!now) { if (was) say("這個模型的檔案已移除或搬走"); }
    else if (was && now.v !== was.v) say("這個模型有新版", now);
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
  refreshBtn.textContent = "更新中…";
  let done = "已更新";
  try {
    await Promise.all([refresh(), loadTasks(!typing())]);
    // Pressing the button asks for the latest, so the model on screen may change too.
    const now = models.find((m) => m.id === current);
    if (now && now.v !== openModel?.v) open(now);
  } catch { done = "更新失敗"; }
  refreshBtn.textContent = done;
  refreshBtn.title = done === "已更新" ? "快速鍵 R" : "連線失敗，登入可能已過期，請重新載入頁面";
  setTimeout(() => { refreshBtn.disabled = false; refreshBtn.textContent = "更新"; }, 1500);
};

// Keys, for a computer. They stay out of the way while typing.
function step(by) {
  const all = [...list.querySelectorAll("button")].filter((b) => !b.closest("details:not([open])")), at = all.findIndex((b) => b.dataset.id === current);
  const next = all[at < 0 ? 0 : at + by];
  if (next) { next.click(); next.scrollIntoView({ block: "nearest" }); }
}
const press = (id) => () => { const b = $(id); if (!b.hidden) b.click(); };
const KEYS = { ArrowDown: () => step(1), ArrowUp: () => step(-1), "/": () => q.focus(), 0: resetView, m: press("#measure"), n: press("#mark"), s: press("#section"), a: press("#apart"), r: press("#refresh"),
  ...Object.fromEntries(["iso", "top", "bottom", "front", "side"].map((v, i) => [i + 1, () => { if (shown) view(v); }])) };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || printsBox.open) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { if (e.key === "Escape" && e.target === q) { q.value = ""; render(); q.blur(); } return; }
  const act = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (act) { e.preventDefault(); act(); }
});

try {
  await loadModels();
  const real = models.filter((m) => !m.parts);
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
  ready = true;
  drawThumbs();
} catch (e) {
  list.textContent = "無法載入清單，請重新整理（登入可能已過期）";
}
