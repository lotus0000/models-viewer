// A private copy of the site on its own port, with made-up models in a temporary folder.
import { execFileSync } from "node:child_process";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve } from "../serve.mjs";

// A box as an ASCII STL, like OpenSCAD writes.
export function box(w, d, h, place = (p) => p) {
  const c = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]].map(place);
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]];
  return `solid box\n${f.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${c[i].join(" ")}\n`).join("")}endloop\nendfacet\n`).join("")}endsolid box\n`;
}
// `more`: settings to add, or a function that makes them from the folder.
export async function site(more = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "models-viewer-test-"));
  const put = async (rel, body, age = 60) => {
    const f = path.join(dir, rel), t = Date.now() / 1000 - age;
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body);
    await utimes(f, t, t);
  };
  await put("config.json", JSON.stringify({ roots: [{ label: "專案", dir: path.join(dir, "projects"), depth: 1 }], hosts: [], skip: ["left out"], openscad: process.env.MODELS_OPENSCAD || "/opt/homebrew/bin/openscad", ...(typeof more === "function" ? more(dir) : more) }));
  await put("projects/demo/base.stl", box(40, 30, 5));
  await put("projects/demo/lid.stl", box(40, 30, 3, ([x, y, z]) => [x + 1, 2 - z, y + 3]), 90);
  await put("projects/demo/design.scad", design(5));
  await put("layouts/marker.scad", "module viewer_marker(i) { cube([is_num(i) ? 900001 + i : 900000, 7, 7]); }");
  await put("layouts/demo.scad", "include <demo/design.scad>\ninclude <marker.scad>\nmodule base() { viewer_marker(0); }\nmodule lid() { viewer_marker(1); }");
  await put("layouts/layouts.json", JSON.stringify([{ id: "asm-demo", title: "demo", scad: "demo.scad", source: "demo", parts: { base: "base", lid: "lid" } }]));
  // "block" is a box with a post, whose height and hole may be changed on the page.
  await put("projects/demo/block.scad", block);
  await put("projects/demo/block.stl", box(20, 20, 10), 120);
  await put("tune.json", JSON.stringify([{ project: "demo", scad: "block.scad",
    controls: { tall: { label: "高度", variable: "tall", from: "block.scad", min: 5, max: 200, step: 0.5, hint: "提示" }, hole: { label: "孔", variable: "hole", from: "block.scad", min: 0, max: 30, step: 0.05, hint: "提示" } },
    models: { block: { controls: ["tall", "hole"], set: { part: "block" }, empty: { scad: "block.scad", set: { part: "thin" } } } } }]));
  const { url, stop, log } = await serve(dir);
  return { dir, url, put, stop, log,
    // The command the AIs use.
    tasks: (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "model-tasks.mjs"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, MODEL_TASKS_FILE: path.join(dir, "tasks.jsonl"), MODELS_PRINTLOG: path.join(dir, "printlog"), MODELS_MARKS: path.join(dir, "marks") } }),
    // From the files as they are at this moment. The page gets the same for the next 3 seconds. Without ?now the answer may come from
    // a scan that began before the last file was written, such as the first one, which waits for OpenSCAD.
    models: async () => (await fetch(url + "/api/models?now")).json(),
    async close() { await stop(); await rm(dir, { recursive: true, force: true }); } };
}
export const block = `tall = 10; // the height
hole = 0;
part = "block";
assert(tall <= 190, "too tall");
if (part == "thin") { if (hole > 8 && hole < 12) cube(1); }
else difference() { cube([20, 20, tall]); if (hole > 0) translate([10 - hole / 2, -1, 2]) cube([hole, 22, hole > 14 ? 1 : 400]); if (hole > 12 && hole < 14) translate([-1, -1, 2]) cube([22, 22, 1]); }
`;
// The lid is modelled standing up for printing, and lies flat on the base when assembled.
export const design = (height, more = "") => `part = "assembly";
module base() { cube([40, 30, 5]); }
module lid() { cube([40, 30, 3]); }
module lid_print() { translate([1, 2, 3]) rotate([90, 0, 0]) lid(); }
if (part == "lid") lid_print();
else if (part == "base") base();
else { base(); translate([0, 0, ${height} + (part == "exploded" ? 20 : 0)]) lid(); ${more} }
`;
// A .3mf (a zip with nothing compressed, unless `pack`). `claim` changes the sizes it says it has.
export function zip(files, claim = {}, pack = false) {
  const bodies = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = pack ? deflateRawSync(Buffer.from(text)) : Buffer.from(text), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(pack ? 8 : 0, 10); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt32LE(claim.part ?? body.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(claim.at ?? at, 42);
    bodies.push(head, Buffer.from(name), body); list.push(entry, Buffer.from(name));
    at += 30 + name.length + body.length;
  }
  const names = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(claim.list ?? names.length, 12); end.writeUInt32LE(claim.listAt ?? at, 16);
  return Buffer.concat([...bodies, names, end]);
}
// `plates`: the inside of each <plate> of the sliced file.
export const sliced = (claim, plates = ['<metadata key="prediction" value="3600"/><metadata key="weight" value="12.5"/><object identify_id="1"/>']) => zip({
  "Metadata/slice_info.config": `<config>${plates.map((p) => `<plate>${p}</plate>`).join("")}</config>`,
  "Metadata/project_settings.config": JSON.stringify({ wall_loops: "3", bottom_shell_layers: "4", layer_height: "0.2", enable_support: "0", filament_type: ["PLA"], curr_bed_type: "Textured PEI Plate", printer_model: "Printer" }),
}, claim);
// A picture from `pixel(x, y)`, which gives the bytes of a pixel. `filter(y)`: the PNG filter of a row, of which 0, 1 and 2 are written here.
// `more`: chunks before the pixels.
export function drawn(w, h, pixel, { type = 2, bits = 8, interlaced = 0, filter = () => 0, more = {} } = {}) {
  const part = (name, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(name, 4, "latin1"); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = bits; head[9] = type; head[12] = interlaced;
  const rows = Array.from({ length: h }, (_, y) => Buffer.from(Array.from({ length: w }, (_, x) => pixel(x, y)).flat())), n = rows[0].length / w;
  const lines = rows.map((row, y) => Buffer.from([filter(y), ...row.map((v, i) => v - (filter(y) === 1 ? row[i - n] || 0 : filter(y) === 2 ? rows[y - 1]?.[i] || 0 : 0))]));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), ...Object.entries(more).map(([name, data]) => part(name, Buffer.from(data))), part("IDAT", deflateSync(Buffer.concat(lines))), part("IEND", Buffer.alloc(0))]);
}
// A picture of one colour.
export const png = (w = 64, h = 48, rgb = [200, 60, 60]) => drawn(w, h, () => rgb);
// The <mesh> of a box, like `box`. `triangle(i)`: more attributes for a triangle.
export function boxMesh(w, d, h, triangle = () => "") {
  const c = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]];
  return `<mesh><vertices>${c.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("\n")}</vertices><triangles>${f.map(([a, b, e], i) => `<triangle v1="${a}" v2="${b}" v3="${e}"${triangle(i)}/>`).join("\n")}</triangles></mesh>`;
}
const MODEL = (body, more = "") => `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"${more}>\n <metadata name="Application">BambuStudio-02.09.02.65</metadata>\n${body}\n</model>`;
export const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
export const COLOURS = ["#FF0000", "#00AE42", "#0000FF"];
// A file the way Bambu Studio saves it, on two plates. First: a body (10 x 20 x 5, filament 1) with a button on it (4 x 4 x 2, filament 3) that
// stands 5 mm in and 5 mm up, turned a quarter and put at (100, 50, 0). Second: a box of 6 mm on the other plate, in filament 2.
export function bambu({ paint = "", kind, sliced = false, picture = true, files = {} } = {}) {
  const part = (id, name, mesh, type = "model") => `<object id="${id}" p:UUID="0001000${id}-81cb-4c03-9d28-80fed5dfa1dc" type="${type}">${mesh}</object>`;
  const extra = kind ? [part(3, "extra", boxMesh(3, 3, 30), "other")] : [], at = (id, x, y, z) => `<component p:path="/3D/Objects/object_1.model" objectid="${id}" p:UUID="x" transform="1 0 0 0 1 0 0 0 1 ${x} ${y} ${z}"/>`;
  const setting = (key, value) => `<metadata key="${key}" value="${value}"/>`, plate = (n, id) => `<plate>${setting("plater_id", n)}${setting("thumbnail_file", `Metadata/plate_${n}.png`)}<model_instance>${setting("object_id", id)}</model_instance></plate>`;
  return zip({
    "[Content_Types].xml": "<Types/>", "_rels/.rels": RELS,
    "3D/3dmodel.model": MODEL(`<resources><object id="8" p:UUID="a" type="model"><components>${at(1, 0, 0, 0)}${at(2, 5, 5, 5)}${kind ? at(3, 0, 0, 0) : ""}</components></object>
      <object id="9" p:UUID="b" type="model"><components><component p:path="/3D/Objects/object_2.model" objectid="4" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources>
      <build p:UUID="c"><item objectid="8" p:UUID="d" transform="0 1 0 -1 0 0 0 0 1 100 50 0" printable="1"/><item objectid="9" transform="1 0 0 0 1 0 0 0 1 300 50 0" printable="0"/></build>`),
    "3D/Objects/object_1.model": MODEL(`<resources>${part(1, "body", boxMesh(10, 20, 5, (i) => (paint && i === 2 ? ` paint_color="${paint}"` : ' paint_supports="4"')))}${part(2, "button", boxMesh(4, 4, 2))}${extra.join("")}</resources><build/>`),
    "3D/Objects/object_2.model": MODEL(`<resources>${part(4, "cube", boxMesh(6, 6, 6))}</resources><build/>`),
    "Metadata/model_settings.config": `<?xml version="1.0" encoding="UTF-8"?>\n<config><object id="8">${setting("name", "a &amp; b")}${setting("extruder", 1)}<metadata face_count="24"/>
      <part id="1" subtype="normal_part">${setting("name", "body")}<mesh_stat face_count="12"/></part><part id="2" subtype="normal_part">${setting("name", "button")}${setting("extruder", 3)}</part>${kind ? `<part id="3" subtype="${kind}">${setting("extruder", 2)}</part>` : ""}</object>
      <object id="9">${setting("extruder", 2)}<part id="4" subtype="normal_part">${setting("name", "cube")}</part></object>${plate(1, 8)}${plate(2, 9)}</config>`,
    "Metadata/project_settings.config": JSON.stringify({ filament_colour: COLOURS, filament_type: ["PLA", "PLA", "PETG"], layer_height: "0.2", wall_loops: "2", bottom_shell_layers: "3", enable_support: "0", curr_bed_type: "Textured PEI Plate", printer_model: "Printer" }),
    "Metadata/slice_info.config": `<?xml version="1.0"?><config><header><header_item key="X-BBL-Client-Type" value="slicer"/></header>${sliced ? `<plate>${setting("index", 1)}${setting("prediction", 5400)}${setting("weight", "12.5")}<object identify_id="1"/><filament id="1" type="PLA" color="#FF0000" used_m="3" used_g="10"/><filament id="3" type="PETG" color="#0000FF" used_m="1" used_g="2.5"/></plate>` : ""}</config>`,
    ...(picture && { "Metadata/plate_1.png": png(), "Metadata/plate_2.png": png(32, 32) }), ...files,
  }, {}, true);
}
// A file the way Lumina saves it: a print of 40 x 60 x 2, a thick body in filament 1 and two thin layers of 2 and 3 on it, whose colours add up to
// what `picture` shows. `turn`: how it lies on the plate. `many`: how often the triangles of the body are there.
export function layered({ picture = drawn(128, 128, (x, y) => (x < 24 || x >= 104 || y < 4 || y >= 124 ? [255, 255, 255] : y < 64 ? [250, 60, 140] : [40, 40, 90])), turn = "1 0 0 0 1 0 0 0 1", many = 1, plates = 1 } = {}) {
  const setting = (key, value) => `<metadata key="${key}" value="${value}"/>`, mesh = (w, d, h) => boxMesh(w, d, h), body = mesh(40, 60, 1.6);
  const parts = [many > 1 ? body.replace(/<triangles>([^]*)<\/triangles>/, (_, t) => `<triangles>${t.repeat(many)}</triangles>`) : body, mesh(40, 60, 0.4), mesh(30, 50, 0.4)];
  return zip({
    "_rels/.rels": RELS, "Metadata/lumina_materials.json": "{}", ...(picture && { "Metadata/plate_1.png": picture }),
    "3D/3dmodel.model": MODEL(`<resources><object id="9" type="model"><components>${parts.map((_, i) => `<component p:path="/3D/Objects/object_1.model" objectid="${i + 1}" transform="1 0 0 0 1 0 0 0 1 ${i === 2 ? "5 5" : "0 0"} ${i ? 1.6 : 0}"/>`).join("")}</components></object></resources><build><item objectid="9" transform="${turn} 100 50 0"/></build>`),
    "3D/Objects/object_1.model": MODEL(`<resources>${parts.map((m, i) => `<object id="${i + 1}" type="model">${m}</object>`).join("")}</resources><build/>`),
    "Metadata/model_settings.config": `<config><object id="9">${setting("extruder", 1)}${parts.map((_, i) => `<part id="${i + 1}" subtype="normal_part">${setting("extruder", i + 1)}</part>`).join("")}</object>${`<plate>${setting("plater_id", 1)}</plate>`.repeat(plates)}</config>`,
    "Metadata/project_settings.config": JSON.stringify({ filament_colour: COLOURS }),
  }, {}, true);
}
// A 3MF from any other program: one part with everything in it.
export const plain3mf = (resources, build, unit = "millimeter", more = {}) => zip({ "_rels/.rels": RELS, "3D/3dmodel.model": `<?xml version="1.0"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"><resources>${resources}</resources><build>${build}</build></model>`, ...more }, {}, true);
