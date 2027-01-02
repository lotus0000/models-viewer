// Makes one file that somebody put in the drop folder ready for the page: a .3mf becomes a GLB in the file's own colours, or else the
// picture that is in it, and an .stl becomes a mesh file. It runs as a program of its own (see drops.mjs), so that a big or broken
// file costs the page nothing: the page's server stops it when it takes too long. What it writes has names made by the server only.
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { brotliCompressSync, constants } from "node:zlib";
import { pack, wholeStl } from "./mesh.mjs";
import { onColour, trimPng } from "./png.mjs";
import { sliceFacts } from "./slices.mjs";
import { openZip } from "./zip.mjs";

/** Goes up when the same file would give something else than before. */
export const MADE = 2;
// file: bytes on the disk. unpacked: bytes of all model parts together. triangles, points: after every copy is placed. copies: parts that are placed.
export const LIMITS = { file: 5e8, unpacked: 8e8, triangles: 3e6, points: 9e6, copies: 20000, colours: 64 };
/** It cannot be drawn. The message says why, in the words of the page. */
export class Unfit extends Error {}
const TOO_MUCH = "檔案太大或太複雜", DAMAGED = "檔案壞了或不完整";

// ---- the XML in a 3MF ----

// Calls `on(name, attributes, closing, empty)` for every tag, without the prefix of the name. `attributes` is a function: most tags do not need them.
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const plain = (s) => (s.includes("&") ? s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, d, h, n) => { const code = d ? Number(d) : h ? parseInt(h, 16) : 0; return n ? { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[n.toLowerCase()] : code < 0x110000 ? String.fromCodePoint(code) : all; }) : s);
const bare = (name) => name.slice(name.indexOf(":") + 1);
async function readTags(chunks, on) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of chunks) {
    rest = tagsOf(rest + decoder.decode(chunk, { stream: true }), on);
    if (rest.length > 1e6) throw new Unfit(DAMAGED);
  }
}
function tagsOf(text, on) { // returns the beginning of a tag that is not finished yet
  for (let i = 0; ;) {
    const from = text.indexOf("<", i);
    if (from < 0) return "";
    const skip = text.startsWith("<!--", from) ? "-->" : text.startsWith("<![CDATA[", from) ? "]]>" : null;
    if (skip) {
      const end = text.indexOf(skip, from + 4);
      if (end < 0) return text.slice(from);
      i = end + 3;
      continue;
    }
    let to = from + 1;
    for (let quote = 0; to < text.length; to++) {
      const c = text.charCodeAt(to);
      if (quote) { if (c === quote) quote = 0; } else if (c === 34 || c === 39) quote = c; else if (c === 62) break;
    }
    if (to >= text.length) return text.slice(from);
    i = to + 1;
    const first = text.charCodeAt(from + 1);
    if (first === 63) continue; // <?xml
    if (first === 33) throw new Unfit(DAMAGED); // <!DOCTYPE, which a 3MF may not have
    const closing = first === 47, empty = text.charCodeAt(to - 1) === 47, start = from + (closing ? 2 : 1);
    let end = start;
    while (end < to && text.charCodeAt(end) > 32 && text.charCodeAt(end) !== 47) end++;
    on(bare(text.slice(start, end)), () => {
      const all = Object.create(null);
      for (const m of text.slice(end, to).matchAll(ATTRIBUTE)) all[bare(m[1])] = plain(m[2] ?? m[3]);
      return all;
    }, closing, empty);
  }
}

// ---- what is in the file ----

const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const AS_IT_IS = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i, colourOf = (x) => (HEX.test(x) ? x.slice(0, 7).toUpperCase() : null);
function matrixOf(text, scale) {
  if (text === undefined) return AS_IT_IS;
  const m = text.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || !m.every(Number.isFinite)) throw new Unfit(DAMAGED);
  return m.map((n, i) => (i > 8 ? n * scale : n));
}
// First `a`, then `b`. Points are rows, as in the 3MF specification.
const then = (a, b) => [0, 3, 6, 9].flatMap((r) => [0, 1, 2].map((c) => a[r] * b[c] + a[r + 1] * b[3 + c] + a[r + 2] * b[6 + c] + (r === 9 ? b[9 + c] : 0)));
const partName = (target) => { try { return decodeURIComponent(target).replace(/^\/+/, ""); } catch { return target.replace(/^\/+/, ""); } };

// Bambu Studio's and OrcaSlicer's own settings: which filament each part has, and the filaments' colours.
async function readSettings(zip) {
  const found = { objects: new Map(), filaments: [], misses: new Set(), plates: 0, pictures: [] };
  if (!zip.has("Metadata/model_settings.config")) return null;
  let object = null, part = null, plate = false;
  await readTags(zip.parts("Metadata/model_settings.config", 1e8), (name, attributes, closing, empty) => {
    if (name === "object") object = closing || empty ? null : (found.objects.set(attributes().id, (object = { parts: new Map() })), object);
    else if (name === "part") { const a = closing ? {} : attributes(); part = closing || empty || !object ? null : (object.parts.set(a.id, (part = { kind: a.subtype || "normal_part" })), part); }
    else if (name === "plate") { plate = !closing; if (!closing) found.plates++; }
    else if (name === "metadata" && !closing) {
      const { key, value } = attributes();
      if (key === "extruder" && (part || object)) (part || object).extruder = Number(value) || 0;
      if (key === "thumbnail_file" && plate) found.pictures.push(value);
    }
  });
  const settings = await zip.read("Metadata/project_settings.config").then(JSON.parse).catch(() => ({}));
  found.filaments = [settings?.filament_colour ?? []].flat().map(colourOf);
  // Colours that change with the height are not in any shape.
  const text = (name) => (zip.has(name) ? zip.read(name).then(String) : "");
  const layers = await text("Metadata/custom_gcode_per_layer.xml");
  if (/<layer\s[^>]*\btype="[02]"/.test(layers)) found.misses.add("顏色會隨高度改變");
  if (/opt_key="extruder">\s*[1-9]/.test(await text("Metadata/layer_config_ranges.xml"))) found.misses.add("顏色會隨高度改變");
  return found;
}

// Every shape of the file, where it is placed, one list of triangles for each colour. With `boxes`, no shape is kept and `out` is a list with the
// colour and the two corners of each part instead: that needs no memory, so the number of points and triangles does not matter.
async function readShapes(zip, settings, limits, misses, boxes = false) {
  const objects = new Map(), colours = new Map(), items = [], read = new Set();
  let unpacked = 0, triangles = 0, points = 0;
  const main = await mainPart(zip);
  async function readPart(name) {
    if (read.has(name)) return;
    read.add(name);
    if (!zip.has(name)) throw new Unfit(DAMAGED);
    let scale = 1, object = null, group = null, mesh = null, root = false;
    const counted = async function* () { for await (const b of zip.parts(name, limits.unpacked)) { if ((unpacked += b.length) > limits.unpacked) throw new Unfit(TOO_MUCH); yield b; } };
    await readTags(counted(), (tag, attributes, closing, empty) => {
      if (tag === "vertex") {
        if (closing || !mesh) return;
        const a = attributes(), p = [Number(a.x), Number(a.y), Number(a.z)];
        if (!p.every((n) => Math.abs(n * scale) < 1e6)) throw new Unfit(DAMAGED); // also when it is no number
        if (boxes) { for (let k = 0; k < 3; k++) { const n = p[k] * scale; if (n < mesh.low[k]) mesh.low[k] = n; if (n > mesh.high[k]) mesh.high[k] = n; } return; }
        if (++points > limits.points) throw new Unfit(TOO_MUCH);
        mesh.points.push(p[0] * scale, p[1] * scale, p[2] * scale);
      } else if (tag === "triangle") {
        if (closing || !mesh) return;
        if (boxes) { mesh.solid = true; return; }
        const a = attributes(), t = [Number(a.v1), Number(a.v2), Number(a.v3)], count = mesh.points.length / 3;
        if (!t.every((n) => Number.isInteger(n) && n >= 0 && n < count)) throw new Unfit(DAMAGED);
        if (++triangles > limits.triangles) throw new Unfit(TOO_MUCH);
        mesh.order.push(...t);
        if (a.paint_color || a.mmu_segmentation) mesh.painted = true;
        if (a.pid !== undefined || a.p1 !== undefined) {
          if ((a.p2 !== undefined && a.p2 !== a.p1) || (a.p3 !== undefined && a.p3 !== a.p1)) mesh.blends = true;
          const look = `${a.pid ?? object.pid} ${a.p1 ?? object.pindex ?? 0}`;
          if (!mesh.looks.has(look)) mesh.looks.set(look, mesh.looks.size + 1);
          (mesh.look ||= [])[mesh.order.length / 3 - 1] = mesh.looks.get(look);
        }
      } else if (tag === "model" && !closing) { root = true; scale = UNITS[attributes().unit ?? "millimeter"]; if (!scale) throw new Unfit(DAMAGED); }
      else if (tag === "object") {
        if (closing) { object = null; return; }
        const { id, type, pid, pindex } = attributes();
        objects.set(`${name} ${id}`, (object = { type, pid, pindex, components: [] }));
        if (empty) object = null;
      } else if (tag === "mesh") { mesh = closing || empty || !object ? null : (object.mesh = { points: [], order: [], looks: new Map(), low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] }); }
      else if (tag === "component" && !closing && object) {
        const a = attributes();
        object.components.push({ part: a.path ? partName(a.path) : name, id: a.objectid, move: matrixOf(a.transform, scale) });
        if (object.components.length > limits.copies) throw new Unfit(TOO_MUCH);
      } else if (tag === "item" && !closing && name === main) {
        const a = attributes();
        items.push({ part: a.path ? partName(a.path) : name, id: a.objectid, move: matrixOf(a.transform, scale) });
        if (items.length > limits.copies) throw new Unfit(TOO_MUCH);
      } else if (tag === "basematerials" || tag === "colorgroup") { group = closing || empty ? null : []; if (group) colours.set(`${name} ${attributes().id}`, group); }
      else if ((tag === "base" || tag === "color") && !closing && group) { const a = attributes(); group.push(colourOf(tag === "base" ? a.displaycolor : a.color)); }
      else if (/^(texture2dgroup|compositematerials|multiproperties)$/.test(tag) && !closing) colours.set(`${name} ${attributes().id}`, null);
      else if (/^(beamlattice|displacementmesh|booleans|volumetricstack|implicitfunction|levelset)$/.test(tag) && !closing && object) object.odd = true;
    });
    if (!root) throw new Unfit(DAMAGED);
  }
  await readPart(main);

  const out = boxes ? [] : new Map(), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  let copies = 0, placedTriangles = 0, placedPoints = 0;
  function bucket(colour) {
    if (!out.has(colour)) { if (out.size >= limits.colours) throw new Unfit("顏色太多"); out.set(colour, { points: [], order: [] }); }
    return out.get(colour);
  }
  function add({ points: p, order, look, looks, painted, blends }, part, object, m, filament) {
    if (!order.length) return;
    if (painted) misses.add("模型上有手動塗的顏色");
    if (blends && filament === undefined) misses.add("模型用漸層或貼圖上色");
    if ((placedTriangles += order.length / 3) > limits.triangles || (placedPoints += p.length / 3) > limits.points) throw new Unfit(TOO_MUCH);
    const own = (pid, index) => {
      if (pid === undefined || pid === "undefined") return null;
      const group = colours.get(`${part} ${pid}`);
      if (group === null) misses.add("模型用漸層或貼圖上色");
      return group?.[index] ?? null;
    };
    // What a slicer says about its parts counts more than the materials in the file, which it does not use.
    const all = filament !== undefined ? [filament] : [own(object.pid, object.pindex ?? 0), ...[...looks.keys()].map((x) => own(...x.split(" ")))];
    const mirrored = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
    for (const colour of new Set(all)) {
      const b = bucket(colour), number = new Int32Array(p.length / 3).fill(-1);
      for (let t = 0; t < order.length; t += 3) {
        if ((filament !== undefined ? filament : all[look?.[t / 3] ?? 0]) !== colour) continue;
        for (const k of mirrored ? [0, 2, 1] : [0, 1, 2]) {
          const i = order[t + k];
          if (number[i] < 0) {
            number[i] = b.points.length / 3;
            const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
            for (let c = 0; c < 3; c++) {
              const n = x * m[c] + y * m[3 + c] + z * m[6 + c] + m[9 + c];
              if (!(Math.abs(n) < 1e6)) throw new Unfit(DAMAGED);
              b.points.push(n);
              if (n < low[c]) low[c] = n;
              if (n > high[c]) high[c] = n;
            }
          }
          b.order.push(number[i]);
        }
      }
    }
  }
  // The corners are turned and not the points, so a part that is turned by less than a quarter gets a somewhat bigger box.
  function addBox(mesh, m, filament) {
    if (!mesh.solid || !(mesh.low[0] <= mesh.high[0])) return;
    const from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) {
      const [x, y, z] = [0, 1, 2].map((k) => (i & (1 << k) ? mesh.high : mesh.low)[k]);
      for (let c = 0; c < 3; c++) {
        const n = x * m[c] + y * m[3 + c] + z * m[6 + c] + m[9 + c];
        if (!(Math.abs(n) < 1e6)) throw new Unfit(DAMAGED);
        from[c] = Math.min(from[c], n); to[c] = Math.max(to[c], n); low[c] = Math.min(low[c], n); high[c] = Math.max(high[c], n);
      }
    }
    out.push({ colour: filament ?? null, low: from, high: to });
  }
  async function place(part, id, move, config, depth) {
    if (++copies > limits.copies || depth > 30) throw new Unfit(TOO_MUCH);
    await readPart(part);
    const object = objects.get(`${part} ${id}`);
    if (!object) throw new Unfit(DAMAGED);
    if (object.odd) misses.add("有這裡畫不出來的形狀");
    const own = config?.parts.get(id), kind = own?.kind || "normal_part";
    if (kind === "negative_part") { misses.add("有用來挖空的零件"); return; }
    if (kind !== "normal_part") { // supports, and places with other settings, are not shapes; but such a place may have a filament of its own
      if (kind === "modifier_part" && own.extruder && own.extruder !== (config.extruder || 1)) misses.add("有只換部分顏色的範圍");
      return;
    }
    if (!own && /^(other|support)$/.test(object.type)) return;
    const filament = config ? settings.filaments[(own?.extruder || config.extruder || 1) - 1] ?? null : undefined;
    if (object.mesh) { if (boxes) addBox(object.mesh, move, filament); else add(object.mesh, part, object, move, filament); }
    for (const c of object.components) await place(c.part, c.id, then(c.move, move), config, depth + 1);
  }
  for (const { part, id, move } of items) await place(part, id, move, settings?.objects.get(id), 0);
  return { out, low, high, size: low.map((n, k) => high[k] - n) };
}
// Where the model is: the file's own list says so.
async function relations(zip) {
  const all = [];
  if (zip.has("_rels/.rels")) await readTags(zip.parts("_rels/.rels", 1e6), (name, attributes, closing) => { if (name === "Relationship" && !closing) { const a = attributes(); all.push([a.Type || "", partName(a.Target || "")]); } });
  return all;
}
async function mainPart(zip) {
  const said = (await relations(zip)).find(([type]) => type.endsWith("/3dmodel"))?.[1];
  return said && zip.has(said) ? said : "3D/3dmodel.model";
}

// ---- what is made from it ----

const linear = (n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
const GREY = "#C4C9CF"; // for a file that says no colour
// A GLB is in metres with Y up. A shape with a `picture` (a PNG) has it on its points, which say with `uv` where on it they are.
function glbOf(shapes) {
  const bodies = [], doc = { asset: { version: "2.0", generator: "models-viewer" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }], materials: [], accessors: [], bufferViews: [], buffers: [] };
  let at = 0;
  const keep = (array, more) => {
    const b = Buffer.from(array.buffer);
    doc.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: b.length });
    doc.accessors.push({ bufferView: doc.bufferViews.length - 1, ...more });
    bodies.push(b); at += b.length;
    return doc.accessors.length - 1;
  };
  for (const [colour, { points, order, picture, uv }] of shapes) {
    const p = new Float32Array(points.length), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) {
      p[i] = points[i] / 1000; p[i + 1] = points[i + 2] / 1000; p[i + 2] = -points[i + 1] / 1000;
      for (let k = 0; k < 3; k++) { if (p[i + k] < min[k]) min[k] = p[i + k]; if (p[i + k] > max[k]) max[k] = p[i + k]; }
    }
    const rgb = [1, 3, 5].map((i) => linear(parseInt((colour || GREY).slice(i, i + 2), 16) / 255));
    doc.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0 } });
    doc.meshes[0].primitives.push({ attributes: { POSITION: keep(p, { componentType: 5126, count: p.length / 3, type: "VEC3", min, max }) }, indices: keep(Uint32Array.from(order), { componentType: 5125, count: order.length, type: "SCALAR" }), material: doc.materials.length - 1 });
    if (picture) {
      doc.meshes[0].primitives.at(-1).attributes.TEXCOORD_0 = keep(Float32Array.from(uv), { componentType: 5126, count: uv.length / 2, type: "VEC2" });
      const b = Buffer.concat([picture, Buffer.alloc((4 - (picture.length % 4)) % 4)]);
      doc.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: picture.length });
      bodies.push(b); at += b.length;
      doc.images = [{ bufferView: doc.bufferViews.length - 1, mimeType: "image/png" }]; doc.textures = [{ source: 0 }];
      doc.materials.at(-1).pbrMetallicRoughness = { baseColorTexture: { index: 0 }, metallicFactor: 0 };
    }
  }
  doc.buffers.push({ byteLength: at });
  const json = Buffer.from(JSON.stringify(doc)), text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]), head = Buffer.alloc(20), more = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  more.writeUInt32LE(at, 0); more.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, more, ...bodies]);
}
// A sheet as big as the model with the picture on it, for colours that come from thin layers on top of each other: the filaments' own
// colours would be wrong. Its sides have the colour of the part with the biggest box, which is what one sees of it from the side.
function sheetOf(parts, low, high, png) {
  const bulk = (p) => p.high.reduce((n, x, k) => n * (x - p.low[k]), 1), colour = parts.reduce((a, b) => (bulk(b) > bulk(a) ? b : a)).colour || GREY;
  const [x0, y0, z0] = low, [x1, y1, z1] = high, wide = (x1 - x0) / (y1 - y0), own = png.readUInt32BE(16) / png.readUInt32BE(20);
  // A picture of nearly the same form fills the sheet. Another one keeps its form and lies in the middle.
  const fits = Math.abs(Math.log(own / wide)) < 0.03, dx = fits || own > wide ? 0 : ((x1 - x0) * (1 - own / wide)) / 2, dy = fits || own < wide ? 0 : ((y1 - y0) * (1 - wide / own)) / 2;
  const inner = [[x0 + dx, y0 + dy], [x1 - dx, y0 + dy], [x1 - dx, y1 - dy], [x0 + dx, y1 - dy]].map(([x, y]) => [x, y, z1]);
  const outer = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], points = [...outer.map(([x, y]) => [x, y, z0]), ...outer.map(([x, y]) => [x, y, z1]), ...inner];
  const order = [0, 2, 1, 0, 3, 2], ring = (from, to) => { for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; order.push(from + i, from + j, to + j, from + i, to + j, to + i); } };
  ring(0, 4);
  if (!fits) ring(4, 8); // around the picture
  return glbOf([[colour, { points: points.flat(), order }], [null, { points: inner.flat(), order: [0, 1, 2, 0, 2, 3], uv: [0, 1, 1, 1, 1, 0, 0, 0], picture: onColour(png, colour) }]]);
}
// The picture of the first plate, or the one that the file has of itself. Only a PNG of a sensible size, and without its empty margins.
async function pictureIn(zip, settings) {
  const number = (name) => Number(name.match(/^Metadata\/plate_(\d{1,4})\.png$/i)?.[1] ?? NaN);
  const plates = zip.names.filter((n) => number(n) >= 0).sort((a, b) => number(a) - number(b));
  const own = (await relations(zip).catch(() => [])).filter(([type]) => type.endsWith("/thumbnail")).map(([, name]) => name);
  for (const name of [...(settings?.pictures || []).map(partName), ...plates, ...own, "Metadata/thumbnail.png"]) {
    const b = name && zip.has(name) && await zip.read(name).catch(() => null);
    if (b && b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(16) * b.readUInt32BE(20) <= 4e7 && b.readUInt32BE(16) && b.readUInt32BE(20)) return trimPng(b);
  }
  return null;
}
async function sliceOf(zip) {
  if (!zip.has("Metadata/slice_info.config")) return null;
  const info = String(await zip.read("Metadata/slice_info.config")), settings = await zip.read("Metadata/project_settings.config").then(JSON.parse).catch(() => null);
  const facts = sliceFacts(info, settings || {});
  return facts.seconds > 0 || facts.grams > 0 ? facts : null;
}

/** Look into a .3mf. Returns { facts, glb, png }. facts.picture: "glb", "png" or "none"; `why` it is not the first one, and `misses`: what the
 *  3D view leaves out. `early` gets the facts before the shapes are read, for when reading them ends badly. */
export async function read3mf(file, { limits = LIMITS, early = async () => {} } = {}) {
  const facts = { made: MADE, picture: "none", colors: [] };
  if ((await stat(file)).size > limits.file) return { facts: { ...facts, why: TOO_MUCH } };
  let zip;
  try { zip = await openZip(file); } catch { return { facts: { ...facts, why: DAMAGED } }; }
  try {
    const settings = await readSettings(zip).catch(() => null), png = await pictureIn(zip, settings), misses = new Set(settings?.misses);
    facts.slice = await sliceOf(zip).catch(() => null) || undefined;
    if (facts.slice?.filaments) facts.colors = [...new Set(facts.slice.filaments.map((f) => f.color))];
    if (settings?.plates > 1) facts.plates = settings.plates;
    if (png) facts.picture = "png";
    const stacked = zip.has("Metadata/lumina_materials.json"); // colours made of thin layers: see sheetOf
    if (stacked) facts.stacked = png ? "picture" : "filament";
    await early({ facts: { ...facts, why: "檔案讀到一半失敗" }, png });
    try {
      if (stacked && png) {
        if (settings?.plates > 1) throw new Unfit("檔案裡有好幾盤疊色"); // and a picture of only one
        const { out, low, high, size } = await readShapes(zip, settings, limits, misses, true);
        if (!out.length || !size.every((n) => n > 0)) throw new Unfit("檔案裡沒有 3D 形狀");
        const glb = sheetOf(out, low, high, png);
        Object.assign(facts, { picture: "glb", box: size.map((n) => Math.round(n * 1000) / 1000), colors: [...new Set(out.map((p) => p.colour).filter(Boolean))] });
        return { facts, glb };
      }
      const { out, size } = await readShapes(zip, settings, limits, misses);
      const shapes = [...out].filter(([, { order }]) => order.length);
      if (!shapes.length || !(Math.hypot(...size) > 0)) throw new Unfit("檔案裡沒有 3D 形狀");
      if (misses.size && png) throw new Unfit([...misses][0]); // the picture shows it better
      Object.assign(facts, { picture: "glb", box: size.map((n) => Math.round(n * 1000) / 1000), colors: shapes.map(([c]) => c).filter(Boolean), ...(misses.size && { misses: [...misses] }) });
      return { facts, glb: glbOf(shapes) };
    } catch (e) {
      facts.why = e instanceof Unfit ? e.message : e.large ? TOO_MUCH : DAMAGED;
      return { facts, png };
    }
  } finally { await zip.close(); }
}
/** The same for an .stl: { facts, mesh }. */
export async function readStl(file, { limits = LIMITS } = {}) {
  const bad = (why) => ({ facts: { made: MADE, picture: "none", colors: [], why } }), { size } = await stat(file);
  if (size > limits.file) return bad(TOO_MUCH);
  const body = await readFile(file);
  if (!wholeStl(body)) return bad(DAMAGED);
  if (size === 84 + 50 * body.readUInt32LE(80) && body.readUInt32LE(80) > limits.triangles) return bad(TOO_MUCH);
  let mesh;
  try { mesh = pack(body); } catch { return bad(DAMAGED); }
  if (mesh.readUInt32LE(4) > limits.triangles) return bad(TOO_MUCH);
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0, n = mesh.readUInt32LE(0) * 3; i < n; i++) { const x = mesh.readFloatLE(8 + i * 4), k = i % 3; if (x < low[k]) low[k] = x; if (x > high[k]) high[k] = x; }
  const box = low.map((n, k) => Math.round((high[k] - n) * 1000) / 1000);
  return Number.isFinite(Math.hypot(...box)) && Math.hypot(...box) > 0 ? { facts: { made: MADE, box }, mesh } : bad(DAMAGED);
}

// node convert.mjs <file> <where to write, without an ending> [<mesh file, for an .stl>]
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  process.stdin.on("end", () => process.exit(3)).on("error", () => process.exit(3)).resume(); // the server is gone
  const [, , file, base, meshFile] = process.argv;
  const whole = async (name, body) => { await writeFile(name + ".new", body); await rename(name + ".new", name); };
  const small = (body) => brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } });
  const save = async ({ facts, glb, png, mesh }) => {
    if (glb) await whole(base + ".glb.br", small(glb));
    if (png) await whole(base + ".png", png);
    if (mesh) await whole(meshFile, small(mesh));
    await whole(base + ".json", JSON.stringify(facts)); // last, because it says that the others are there
  };
  await save(meshFile ? await readStl(file) : await read3mf(file, { early: async ({ facts, png }) => save({ facts: { ...facts, made: 0 }, png }) }));
  process.exit(0);
}
