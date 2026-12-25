// A private copy of the site on its own port, with made-up models in a temporary folder.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

// A box as an ASCII STL, like OpenSCAD writes.
export function box(w, d, h, place = (p) => p) {
  const c = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]].map(place);
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]];
  return `solid box\n${f.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${c[i].join(" ")}\n`).join("")}endloop\nendfacet\n`).join("")}endsolid box\n`;
}
export async function site() {
  const dir = await mkdtemp(path.join(tmpdir(), "models-viewer-test-"));
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  const put = async (rel, body, age = 60) => {
    const f = path.join(dir, rel), t = Date.now() / 1000 - age;
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body);
    await utimes(f, t, t);
  };
  await put("config.json", JSON.stringify({ roots: [{ label: "專案", dir: path.join(dir, "projects"), depth: 1 }], hosts: [], python: process.env.MODELS_PYTHON || "python3.14", openscad: process.env.MODELS_OPENSCAD || "/opt/homebrew/bin/openscad" }));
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
  let log = "";
  const start = async () => {
    const p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "server.mjs")], { env: { ...process.env, MODELS_PORT: port, MODELS_CONFIG: path.join(dir, "config.json"),
      MODELS_LAYOUTS: path.join(dir, "layouts"), MODELS_TUNE: path.join(dir, "tune.json"), MODELS_VERSIONS: path.join(dir, "versions"), MODELS_PRINTLOG: path.join(dir, "printlog"), MODELS_MARKS: path.join(dir, "marks"), MODEL_TASKS_FILE: path.join(dir, "tasks.jsonl") } });
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { log += d; });
    for (let i = 0; !log.includes("listening"); i++) { if (i > 100) throw new Error("server did not start: " + log); await new Promise((r) => setTimeout(r, 100)); }
    return p;
  };
  let server = await start();
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => { if (server.exitCode === null && !server.killed) { server.kill(); await new Promise((r) => server.once("exit", r)); } };
  return { dir, url, put, stop, log: () => log,
    // The command the AIs use.
    tasks: (...args) => execFileSync(process.env.MODELS_PYTHON || "python3.14", [path.join(import.meta.dirname, "..", "model-tasks.py"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, MODEL_TASKS_FILE: path.join(dir, "tasks.jsonl"), MODELS_PRINTLOG: path.join(dir, "printlog"), MODELS_MARKS: path.join(dir, "marks") } }),
    models: async () => (await fetch(url + "/api/models")).json(),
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
// The server looks at the folders at most once every 3 seconds.
export const nextScan = () => new Promise((r) => setTimeout(r, 3100));
// A .3mf (a zip with nothing compressed). `claim` changes the sizes it says it has.
export function zip(files, claim = {}) {
  const bodies = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(claim.part ?? body.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(claim.at ?? at, 42);
    bodies.push(head, Buffer.from(name), body); list.push(entry, Buffer.from(name));
    at += 30 + name.length + body.length;
  }
  const names = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(claim.list ?? names.length, 12); end.writeUInt32LE(claim.listAt ?? at, 16);
  return Buffer.concat([...bodies, names, end]);
}
export const sliced = (claim) => zip({
  "Metadata/slice_info.config": '<config><plate><metadata key="prediction" value="3600"/><metadata key="weight" value="12.5"/><object identify_id="1"/></plate></config>',
  "Metadata/project_settings.config": JSON.stringify({ wall_loops: "3", bottom_shell_layers: "4", layer_height: "0.2", enable_support: "0", filament_type: ["PLA"], curr_bed_type: "Textured PEI Plate", printer_model: "Printer" }),
}, claim);
