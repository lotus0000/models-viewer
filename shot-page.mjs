// The part of shot.mjs that runs inside the page (opened as /?shot), with the page's own models, sections and poses.
// It is sent there as text, so it can use nothing from outside this function.
// Pictures have no perspective, so one scale is right everywhere in them.
export async function drawInPage({ id, name, views, cuts, at, radius, apart, pose, compare, words }) {
  const v = window.viewer, { THREE, renderer, scene } = v, { Vector3 } = THREE;
  const PAPER = "#eef1f4", DARK = "#1d2733", INK = "#e6197f", FONT = "-apple-system, 'PingFang TC', sans-serif", FINE = 2; // drawn twice as large, then shrunk
  const t = (zh, values = {}) => (words[zh] ?? zh).replace(/\{(\w+)\}/g, (_, k) => values[k]); // words: the English, or nothing
  const fail = (problem) => ({ problem });
  let lost = false; // the graphics card or its driver gave up; what is drawn after that is empty
  renderer.domElement.addEventListener("webglcontextlost", () => { lost = true; });
  const round = (n, digits = 2) => String(Number(n.toFixed(digits)) || 0);

  const m = v.models.find((x) => x.id === id);
  if (!m) return fail("the model is no longer on the page");
  // Parts of an assembly get colours of their own. The colours live in this throwaway browser only.
  m.parts?.forEach((p, i) => v.store.set("color:" + p.model.id, ["#5f9fd4", "#ee8434", "#4ba56a", "#efc73c", "#8662b8", "#cf3f3a", "#8d949b", "#eb9ab6"][i % 8]));
  await v.open(m);
  if (!v.shown) return fail(v.info.textContent);

  // Closed: every edge is used as often in one direction as in the other. Returns how many are not.
  function openEdges(arrays) {
    const total = arrays.reduce((n, a) => n + a.length / 3, 0), bits = 32 - Math.ceil(Math.log2(total * 2)), slots = new Int32Array(2 ** (32 - bits)).fill(-1);
    const points = new Float32Array(total * 3), numbers = new Uint32Array(points.buffer), number = new Uint32Array(total);
    let known = 0, n = 0;
    for (const a of arrays) for (let i = 0; i < a.length; i += 3) {
      const o = known * 3;
      for (let k = 0; k < 3; k++) points[o + k] = a[i + k] + 0; // -0 is 0
      let slot = Math.imul(Math.imul(Math.imul(numbers[o], 0x9e3779b1) ^ numbers[o + 1], 0x85ebca6b) ^ numbers[o + 2] ^ (numbers[o] >>> 15), 0xc2b2ae35) >>> bits;
      for (; slots[slot] >= 0; slot = (slot + 1) % slots.length) {
        const s = slots[slot] * 3;
        if (points[s] === points[o] && points[s + 1] === points[o + 1] && points[s + 2] === points[o + 2]) break;
      }
      if (slots[slot] < 0) slots[slot] = known++;
      number[n++] = slots[slot];
    }
    const edges = new Float64Array(total);
    for (let i = 0; i < total; i++) {
      const a = number[i], b = number[i % 3 === 2 ? i - 2 : i + 1];
      edges[i] = a === b ? -1 : (Math.min(a, b) * known + Math.max(a, b)) * 2 + (a < b ? 1 : 0);
    }
    edges.sort();
    let open = 0;
    for (let i = 0; i < total;) {
      const edge = Math.floor(edges[i] / 2);
      let sum = 0;
      for (; i < total && Math.floor(edges[i] / 2) === edge; i++) sum += edges[i] % 2 ? 1 : -1;
      if (edge >= 0) open += Math.abs(sum);
    }
    return open;
  }
  function volume(p) {
    let sum = 0;
    for (let i = 0; i < p.length; i += 9) sum += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
    return sum / 6;
  }
  // How far a point is from the nearest surface, and whether it is inside the material (the surface is then all around it).
  function offSurface(point) {
    let least = Infinity, around = 0;
    const p = [new Vector3(), new Vector3(), new Vector3()], [ab, ac, n, q] = [0, 0, 0, 0].map(() => new Vector3());
    for (const x of v.shown.children) {
      const a = x.geometry.attributes.position.array;
      x.updateWorldMatrix(true, false);
      for (let i = 0; i < a.length; i += 9) {
        p.forEach((c, k) => c.fromArray(a, i + k * 3).applyMatrix4(x.matrixWorld).sub(point)); // the point is now 0, 0, 0
        const [la, lb, lc] = p.map((c) => c.length());
        around += 2 * Math.atan2(p[0].dot(q.crossVectors(p[1], p[2])), la * lb * lc + p[0].dot(p[1]) * lc + p[1].dot(p[2]) * la + p[2].dot(p[0]) * lb);
        n.crossVectors(ab.subVectors(p[1], p[0]), ac.subVectors(p[2], p[0]));
        if (n.lengthSq()) { // straight above the triangle
          n.normalize();
          const h = n.dot(p[0]);
          if (Math.abs(h) < least && p.every((c, k) => q.subVectors(p[(k + 1) % 3], c).cross(ab.copy(n).multiplyScalar(h).sub(c)).dot(n) >= 0)) least = Math.abs(h);
        }
        p.forEach((c, k) => { // or nearest to one of its edges
          ab.subVectors(p[(k + 1) % 3], c);
          least = Math.min(least, q.copy(c).addScaledVector(ab, Math.min(1, Math.max(0, -c.dot(ab) / (ab.lengthSq() || 1)))).length());
        });
      }
    }
    return { mm: least, inside: Math.abs(around) > 2 * Math.PI };
  }
  // One entry a part: a figure's part may have a shape for each colour, and an assembly may use a part several times.
  const pieces = new Map();
  for (const x of v.shown.children) {
    const key = x.userData.part || x.userData.model.id, had = pieces.get(key), p = x.geometry.attributes.position.array;
    if (had && !x.userData.part && !m.type) had.times++; // a 3MF has one shape for each colour
    else if (had) had.shapes.push(p);
    else pieces.set(key, { name: name || x.userData.part?.name || x.userData.model.stem || x.userData.model.label, times: 1, shapes: [p], color: "#" + x.material.color.getHexString() });
  }
  const parts = [];
  for (const { shapes, ...one } of pieces.values()) {
    const part = { ...one, volume: Math.abs(shapes.reduce((n, p) => n + volume(p), 0)) * one.times, openEdges: m.picture === "png" ? 0 : openEdges(shapes) };
    const same = parts.find((p) => p.name === part.name);
    if (same) for (const k of ["times", "volume", "openEdges"]) same[k] += part[k]; else parts.push(part);
  }
  // World = the file's own coordinates + shift.
  const place = () => { const { position: shift, userData: { size } } = v.shown, half = size.clone().multiplyScalar(0.5); return { shift, size, half, low: half.clone().add(shift).negate(), high: half.clone().sub(shift) }; };
  const own = place(), sum = (key) => parts.reduce((n, p) => n + p[key], 0);
  const facts = { size: own.size.toArray(), low: own.low.toArray(), high: own.high.toArray(), volume: sum("volume"), openEdges: sum("openEdges"), parts };

  const notes = [];
  if (at && m.picture !== "png") {
    const away = offSurface(new Vector3(...at).add(own.shift));
    if (away.mm > 0.05 && !(away.inside && cuts.some((c) => Math.abs(at["xyz".indexOf(c.axis)] - c.at) < 0.05))) notes.push(t("--at 這一點不在表面上，在模型{side}，離最近的表面 {n} mm", { side: t(away.inside ? "裡面" : "外面"), n: round(away.mm) }));
  }
  if (apart || pose) {
    const { rig } = v.shown.userData;
    if (apart && !m.parts && !v.shown.children[0].userData.part) return fail("--apart: this model is one part, so it can't be taken apart");
    if (pose && !Object.hasOwn(rig?.poses || {}, pose)) return fail(rig && Object.keys(rig.poses).length ? `--pose: no pose "${pose}". Poses: ${Object.keys(rig.poses).join(", ")}` : "--pose: this model has no poses");
    v.setApart(Boolean(apart), pose || "");
  }
  if (compare) {
    if (!m.versions?.length) return fail("--compare: no earlier version of this model is kept");
    const out = document.createElement("div");
    if (!(await v.compare(m, m.versions[0], out))) return fail("--compare: " + out.textContent);
    notes.push(...[...out.querySelectorAll("small")].map((x) => x.textContent));
  }

  const group = v.shown, { shift, size, half, low, high } = place(), far = group.userData.radius * 3; // apart, posed or compared, it may be larger
  const spot = at && new Vector3(...at).add(shift);
  if (spot) {
    const away = new THREE.Box3(half.clone().negate(), half.clone()).distanceToPoint(spot);
    if (away > radius) return fail(`--at ${at.join(",")} is ${round(away)} mm away from the model, which spans ${["X", "Y", "Z"].map((n, k) => `${n} ${round(low.getComponent(k))} to ${round(high.getComponent(k))}`).join(", ")}`);
  }

  // An assembly may have its own front; the other sides follow it.
  const Z = new Vector3(0, 0, 1), front = new Vector3(...((m.parts && m.front) || [0, -1, 0])).setZ(0).normalize(), right = new Vector3(-front.y, front.x, 0);
  const corner = (r, f, z) => new Vector3().addScaledVector(right, r).addScaledVector(front, 1.3 * f).addScaledVector(Z, 0.9 * z).normalize();
  const VIEWS = {
    front: { word: t("前"), d: front, up: Z }, right: { word: t("右"), d: right, up: Z }, back: { word: t("後"), d: front.clone().negate(), up: Z }, left: { word: t("左"), d: right.clone().negate(), up: Z },
    top: { word: t("上"), d: Z, up: front.clone().negate() }, bottom: { word: t("下"), d: Z.clone().negate(), up: front }, iso: { word: t("斜"), d: corner(1, 1, 1), up: Z },
  };
  const across = (n, side) => Math.abs(n.x) * side.x + Math.abs(n.y) * side.y + Math.abs(n.z) * side.z;
  function look({ d, up }) {
    const x = new Vector3().crossVectors(up, d).normalize(), y = new Vector3().crossVectors(d, x);
    if (axis(x)) return { d, x, y, w: across(x, size), h: across(y, size), middle: new Vector3() };
    // Seen at an angle, the model fills less than its box would.
    const least = [Infinity, Infinity], most = [-Infinity, -Infinity], corner = new Vector3();
    for (const c of group.children) {
      const p = c.geometry.attributes.position.array, e = c.matrixWorld.elements;
      const row = [x, y].map((n) => [0, 4, 8, 12].map((o) => n.x * e[o] + n.y * e[o + 1] + n.z * e[o + 2]));
      for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 2; k++) {
        const at = p[i] * row[k][0] + p[i + 1] * row[k][1] + p[i + 2] * row[k][2] + row[k][3];
        if (at < least[k]) least[k] = at;
        if (at > most[k]) most[k] = at;
      }
    }
    return { d, x, y, w: most[0] - least[0], h: most[1] - least[1], middle: corner.addScaledVector(x, (least[0] + most[0]) / 2).addScaledVector(y, (least[1] + most[1]) / 2) };
  }
  const axis = (n) => { const k = [0, 1, 2].find((i) => Math.abs(n.getComponent(i)) > 0.999); return k === undefined ? "" : (n.getComponent(k) > 0 ? "+" : "−") + "XYZ"[k]; };

  const camera = new THREE.OrthographicCamera(), bare = new THREE.Color(PAPER);
  scene.add(camera);
  camera.add(v.lamp); // from the upper left, so that flat steps and slopes differ in brightness
  scene.children.find((x) => x.isHemisphereLight).position.set(0, 0, 1); // the sky is above, so no side is darker than another
  v.lamp.position.set(-0.45, 0.6, 0).multiplyScalar(far);
  renderer.setPixelRatio(1);
  // What is where: the direction of the surface and how far it is; -1 for the cut face, 0 for nothing.
  const feel = new THREE.ShaderMaterial({ side: THREE.DoubleSide, clipping: true, blending: THREE.NoBlending, uniforms: { cut: { value: false } },
    vertexShader: "#include <clipping_planes_pars_vertex>\nvarying vec3 n;\nvarying float away;\nvoid main() {\n#include <begin_vertex>\n#include <project_vertex>\n#include <clipping_planes_vertex>\nn = normalMatrix * normal; away = -mvPosition.z; }",
    fragmentShader: "#include <clipping_planes_pars_fragment>\nuniform bool cut;\nvarying vec3 n;\nvarying float away;\nvoid main() {\n#include <clipping_planes_fragment>\ngl_FragColor = cut && !gl_FrontFacing ? vec4(0., 0., 0., -1.) : vec4(normalize(n) * (gl_FrontFacing ? 1. : -1.), away); }" });

  // Draw what `see` looks at, `w` by `h` pixels around `target`, on `pen` at x, y.
  function draw(pen, see, x, y, w, h, scale, target, cut) {
    w = Math.round(w); h = Math.round(h);
    const W = w * FINE, H = h * FINE;
    Object.assign(camera, { left: -w / scale / 2, right: w / scale / 2, top: h / scale / 2, bottom: -h / scale / 2, near: 0.01, far: far * 2 });
    camera.updateProjectionMatrix();
    // The camera stands outside the model, also when it looks at one spot of it.
    camera.position.copy(target).addScaledVector(see.d, far - target.dot(see.d));
    camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(see.x, see.y, see.d));
    renderer.setSize(W, H, false);
    scene.background = bare;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    pen.imageSmoothingQuality = "high";
    pen.drawImage(renderer.domElement, x, y, w, h);

    // Lines around shapes, at steps and along sharp edges, so flat faces of one colour can be told apart.
    const map = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType }), hidden = [v.cutLines, ...group.children.flatMap((c) => (c.userData.ghost ? [c] : c.children))].filter((c) => c.visible);
    for (const c of hidden) c.visible = false;
    feel.uniforms.cut.value = Boolean(cut);
    feel.clippingPlanes = cut ? [v.plane] : null;
    scene.background = null;
    scene.overrideMaterial = feel;
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(map);
    renderer.render(scene, camera);
    const f = new Float32Array(W * H * 4);
    renderer.readRenderTargetPixels(map, 0, 0, W, H, f);
    renderer.setRenderTarget(null);
    lost ||= renderer.getContext().isContextLost(); // reading waited for the card, so this is up to date
    map.dispose();
    scene.overrideMaterial = null;
    for (const c of hidden) c.visible = true;
    const lines = new ImageData(W, H), pixel = 1 / scale / FINE;
    const mark = (i, strength) => { const o = ((H - 1 - Math.floor(i / W)) * W + (i % W)) * 4; if (lines.data[o + 3] < strength) lines.data.set([29, 39, 51, strength], o); };
    const slope = (i) => Math.sqrt(Math.max(0, 1 - f[i * 4 + 2] ** 2)) / Math.max(0.02, Math.abs(f[i * 4 + 2]));
    const between = (i, j) => {
      const a = f[i * 4 + 3], b = f[j * 4 + 3];
      if (a <= 0 || b <= 0) return a === b ? 0 : 230;
      if (Math.abs(a - b) > pixel * (1.5 + 2 * Math.max(slope(i), slope(j)))) return 200;
      return f[i * 4] * f[j * 4] + f[i * 4 + 1] * f[j * 4 + 1] + f[i * 4 + 2] * f[j * 4 + 2] < 0.88 ? 150 : 0;
    };
    let seen = 0;
    for (let i = 0; i < W * H; i++) {
      const col = i % W, row = Math.floor(i / W);
      if (f[i * 4 + 3]) seen++;
      if (f[i * 4 + 3] < 0 && (col + row) % 28 < 2) mark(i, 90); // hatching, as on a drawing
      for (const j of [col + 1 < W ? i + 1 : i, row + 1 < H ? i + W : i]) {
        const strength = j === i ? 0 : between(i, j);
        if (strength) { mark(i, strength); mark(j, strength); }
      }
    }
    const over = new OffscreenCanvas(W, H);
    over.getContext("2d").putImageData(lines, 0, 0);
    pen.drawImage(over, x, y, w, h);
    return seen;
  }
  function sheet(w, h) {
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(w), height: Math.round(h) }), pen = canvas.getContext("2d");
    pen.fillStyle = PAPER;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, pen, png: () => canvas.toDataURL("image/png").split(",")[1] };
  }
  function write(pen, text, x, y, { bold, px = 17, most = 1e4, color = DARK } = {}) {
    pen.font = `${bold ? 650 : 400} ${px}px ${FONT}`;
    pen.fillStyle = color;
    pen.textBaseline = "alphabetic";
    while (pen.measureText(text).width > most && text.length > 2) text = text.replace(/.…?$/u, "…");
    pen.fillText(text, x, y);
    return x + pen.measureText(text).width;
  }
  function ruler(pen, x, y, scale) {
    const most = 220 / scale, ten = 10 ** Math.floor(Math.log10(most)), long = [5, 2, 1].map((n) => n * ten).find((n) => n <= most), w = long * scale;
    pen.strokeStyle = DARK;
    pen.lineWidth = 2;
    pen.beginPath();
    pen.moveTo(x, y - 6); pen.lineTo(x, y + 6); pen.moveTo(x, y); pen.lineTo(x + w, y); pen.moveTo(x + w, y - 6); pen.lineTo(x + w, y + 6);
    pen.stroke();
    return write(pen, `${round(long, 4)} mm`, x + w + 10, y + 6, { bold: true });
  }
  const title = name || `${m.series ? m.series + " " : ""}${m.stem || (m.parts ? t(m.title) + " " : "") + t(m.label)}`;
  const state = [apart && t("拆開"), pose && t("姿勢：{pose}", { pose }), compare && t("和上一版比較（綠：新增，紅：移除）")].filter(Boolean).join(" · ");
  const about = [`${facts.size.map((n) => round(n)).join(" × ")} mm`, ...(m.picture === "png" ? [] : [`${round(facts.volume / 1000)} cm³`, t(facts.openEdges ? "沒有封閉" : "封閉")]), state].filter(Boolean).join("  ·  ");
  const head = (pen, w, more) => write(pen, [more, about].filter(Boolean).join("  ·  "), write(pen, title, 24, 36, { bold: true, px: 22, most: w * 0.5 }) + 18, 36, { most: w - pen.measureText(title).width - 66 });
  // Which way the axes run, with the size along them.
  function caption(pen, name, see, x, y, most) {
    const from = write(pen, `${name} ${VIEWS[name].word}`.trim(), x, y, { bold: true }) + 12;
    if (axis(see.x)) write(pen, `→${axis(see.x)} ${round(see.w, 1)}  ↑${axis(see.y)} ${round(see.h, 1)}`, from, y, { px: 15, most: x + most - from });
  }

  // Which part has which colour, in an assembly.
  // Returns the height it takes; without `paint` it only measures.
  function colours(pen, w, paint) {
    if (!m.parts) return 0;
    let x = 24, y = 68;
    pen.font = `400 15px ${FONT}`;
    for (const p of parts) {
      const text = `${p.name}${p.times > 1 ? ` ×${p.times}` : ""}`, wide = 22 + pen.measureText(text).width;
      if (x > 24 && x + wide > w - 24) { x = 24; y += 25; }
      if (paint) {
        pen.fillStyle = p.color;
        pen.fillRect(x, y - 14, 16, 16);
        write(pen, text, x + 22, y, { px: 15 });
      }
      x += wide + 22;
    }
    return y - 34;
  }
  const scratch = document.createElement("canvas").getContext("2d");

  // Everything on one sheet: the four sides in a row, below them top, bottom and the diagonal view.
  function whole() {
    const wide = 1600, edge = 24, gap = 28, space = wide - edge * 2, line = 34, see = Object.fromEntries(Object.entries(VIEWS).map(([name, x]) => [name, look(x)]));
    const a = see.front.w, b = see.right.w, c = see.front.h, cell = (mm, s) => Math.max(215, mm * s);
    const low = (s) => Math.max(b * s, 380), fits = (s) => cell(a, s) * 2 + cell(b, s) * 2 + gap * 3 <= space && cell(a, s) * 2 + gap * 2 + 420 <= space && c * s + low(s) <= 1250;
    let s = 0, top = 1e4 / Math.max(a, b, c);
    for (let i = 0; i < 40; i++) { const mid = (s + top) / 2; if (fits(mid)) s = mid; else top = mid; }
    const legend = colours(scratch, wide), first = 62 + legend, tall = Math.max(30, c * s) + 6, second = first + line + tall + 26, deep = low(s) + 6;
    const { pen, canvas, png } = sheet(wide, second + line + deep + 62);
    head(pen, wide);
    colours(pen, wide, true);
    let x = edge;
    const slack = (space - cell(a, s) * 2 - cell(b, s) * 2) / 3;
    for (const name of ["front", "right", "back", "left"]) {
      const w = cell(see[name].w, s);
      caption(pen, name, see[name], x, first + 18, w + slack);
      draw(pen, see[name], x - 3, first + line, w + 6, tall, s, see[name].middle);
      x += w + slack;
    }
    x = edge;
    for (const name of ["top", "bottom"]) {
      const w = cell(a, s);
      caption(pen, name, see[name], x, second + 18, w + gap);
      draw(pen, see[name], x - 3, second + line, w + 6, Math.max(30, b * s) + 6, s, see[name].middle);
      x += w + gap;
    }
    write(pen, t("放大到填滿，不照比例尺"), write(pen, `iso ${VIEWS.iso.word}`.trim(), x, second + 18, { bold: true }) + 12, second + 18, { px: 15 });
    draw(pen, see.iso, x, second + line, wide - edge - x, deep, Math.min((wide - edge - x - 8) / see.iso.w, (deep - 8) / see.iso.h), see.iso.middle);
    ruler(pen, edge, canvas.height - 26, s);
    return { name: "", what: t("全部角度"), png: png() };
  }
  // Is anything between the spot and the eye? What a section took away does not count.
  function blocked(d) {
    const ray = new THREE.Raycaster(spot.clone().addScaledVector(d, Math.max(0.02, far / 1e4)), d);
    return ray.intersectObjects(group.children, false).length > 0;
  }
  // The diagonal view that shows the spot best, or a straight one if it is hidden from them.
  function bestView() {
    const all = [...[1, -1].flatMap((z) => [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([r, f]) => ({ d: corner(r, f, z), up: Z }))), ...["front", "right", "back", "left", "top", "bottom"].map((n) => VIEWS[n])];
    const open = all.filter(({ d }) => !blocked(d));
    const facing = ({ d }) => { // how squarely the surface at the spot is seen
      const [hit] = new THREE.Raycaster(spot.clone().addScaledVector(d, far), d.clone().negate(), 0, far * 1.01).intersectObjects(group.children, false);
      return hit && Math.abs(hit.distance - far) < 0.1 ? Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).dot(d)) : 1;
    };
    return open.find((x) => facing(x) > 0.3) || open[0] || all[0];
  }
  function single(name, view, cut) {
    const see = look(view), target = spot || see.middle, box = spot ? { w: radius * 2, h: radius * 2 } : see;
    const scale = Math.min((spot ? 1000 : 1400) / box.w, 1000 / box.h), w = Math.max(900, box.w * scale + 48), h = Math.max(160, box.h * scale + 16);
    const legend = colours(scratch, w), { canvas, pen, png } = sheet(w, h + 142 + legend), y0 = 90 + legend, section = cut ? t("剖面 {cut}", { cut: `${cut.axis}=${round(cut.at, 3)}` }) : "";
    head(pen, w, section);
    colours(pen, w, true);
    if (VIEWS[name]) caption(pen, name, see, 24, 74 + legend, w - 48);
    else write(pen, t("看得到這一點的斜角"), 24, 74 + legend, { bold: true });
    const seen = draw(pen, see, 0, y0, w, h, scale, target, cut);
    ruler(pen, 24, canvas.height - 24, scale);
    if (spot) {
      const x = w / 2, y = y0 + h / 2, hidden = !cut && blocked(see.d);
      for (const [style, thick] of [["#fff", 5], [INK, 2.5]]) {
        Object.assign(pen, { strokeStyle: style, lineWidth: thick });
        pen.setLineDash(hidden ? [6, 5] : []);
        pen.beginPath();
        pen.arc(x, y, 20, 0, 7);
        for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { pen.moveTo(x + i * 20, y + j * 20); pen.lineTo(x + i * 34, y + j * 34); }
        pen.stroke();
      }
      pen.setLineDash([]);
      write(pen, `(${at.map((n) => round(n)).join(", ")})${hidden ? t(" 被擋住") : ""}`, x + 30, y - 26, { bold: true, color: INK });
      if (hidden) notes.push(t("{view}看不到 --at 這一點，前面有東西擋住；可以加 --cut 剖開", { view: VIEWS[name] ? name : t("每個方向") }));
    }
    if (!seen) notes.push(t("{what}：這個範圍裡沒有東西", { what: section || name }));
    return { png: png() };
  }

  const pictures = [], extra = [apart && "apart", pose && "pose-" + pose, compare && "compare"].filter(Boolean), tag = at ? [`at_${at.map((n) => round(n)).join("_")}`] : [];
  const add = (names, what, made) => pictures.push({ ...made, name: [...extra, ...names].join("_"), what });
  if (!views.length && !cuts.length && !at) add([], t("全部角度"), whole());
  for (const cut of cuts) {
    const k = "xyz".indexOf(cut.axis), from = low.getComponent(k), to = high.getComponent(k);
    if (!(cut.at > from && cut.at < to)) return fail(`--cut ${cut.axis}=${cut.at} misses the model, which spans ${cut.axis.toUpperCase()} ${round(from)} to ${round(to)}`);
    // Straight at the cut face, from the side the page takes away: right, front or top.
    const usual = new Vector3().setComponent(k, k === 1 ? -1 : 1), straight = Object.keys(VIEWS).find((n) => VIEWS[n].d.dot(usual) > 0.999) || "iso";
    for (const name of views.length ? views : [straight]) {
      const toward = VIEWS[name].d.getComponent(k), keep = toward > 0.001 ? -1 : toward < -0.001 ? 1 : k === 1 ? 1 : -1; // take away the side nearer to the eye
      v.changeCut({ on: true, axis: k, at: (cut.at - from) / (to - from), flip: keep !== (k === 1 ? 1 : -1) });
      add([`${cut.axis}${cut.at}`, ...(views.length ? [name] : []), ...tag], t("剖面 {cut}，從 {view} 看", { cut: `${cut.axis}=${cut.at}`, view: name }), single(name, VIEWS[name], { ...cut }));
    }
  }
  if (!cuts.length) for (const name of views) add([name, ...tag], at ? t("{view}，以標記點為中心", { view: name }) : name, single(name, VIEWS[name]));
  if (!cuts.length && !views.length && at) add(tag, t("以標記點為中心"), single("", bestView()));
  if (lost) return fail("Chrome lost its connection to the graphics card while it drew, so the picture would be empty; try again");
  return { facts, notes, pictures };
}
