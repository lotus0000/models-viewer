// Models whose sizes can be tried out on the page. tune.json lists which numbers may change and how far.
// The project's own OpenSCAD design makes the shape in a temporary folder; the project is only read.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pack, wholeStl } from "./mesh.mjs";

const run = promisify(execFile);
const LARGEST = 180; // mm, the printer's build volume

// The numbers the design uses now come from the design itself, so they can't drift apart.
export async function readTune(plan, stem, root) {
  const model = plan.models[stem], controls = [];
  for (const id of model.controls) {
    const { variable, from, value, ...shown } = plan.controls[id];
    let now = value;
    if (from) now = Number((await readFile(path.join(root, plan.project, from), "utf8")).match(new RegExp(`^${variable}\\s*=\\s*([\\d.]+)\\s*;`, "m"))?.[1]);
    if (!Number.isFinite(now)) throw new Error(`${variable} not found in ${from}`);
    controls.push({ id, ...shown, value: now });
  }
  return { controls, note: model.note };
}
// Only listed numbers, inside their range and on a step. Returns null for anything else.
export function readValues(tune, query) {
  const values = {};
  for (const { id, min, max, step } of tune.controls) {
    const text = query.get(id) ?? "", v = Number(text), steps = (v - min) / step;
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(text) || v < min || v > max || Math.abs(steps - Math.round(steps)) > 1e-6) return null;
    values[id] = v;
  }
  return tune.controls.length ? values : null;
}
export function volume(mesh) {
  const { p, t } = open(mesh);
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.subarray(t[i + k] * 3, t[i + k] * 3 + 3));
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return sum / 6;
}
function open(mesh) {
  const b = new Uint8Array(mesh).buffer, [points, triangles] = new Uint32Array(b, 0, 2);
  return { p: new Float32Array(b, 8, points * 3), t: new (points > 65535 ? Uint32Array : Uint16Array)(b, 8 + points * 12, triangles * 3) };
}
// Why a mesh should not be printed, or null: closed, in one piece, on the bed and small enough.
export function meshProblem(mesh) {
  const { p, t } = open(mesh), n = p.length / 3, edges = new Map(), group = Array.from({ length: n }, (_, i) => i);
  const top = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = t[i + k], b = t[i + ((k + 1) % 3)], key = Math.min(a, b) * n + Math.max(a, b);
    edges.set(key, (edges.get(key) || 0) + (a < b ? 1 : -1));
    group[top(a)] = top(b);
  }
  for (const v of edges.values()) if (v) return "表面沒有封閉";
  if (group.some((_, i) => top(i) !== top(0))) return "零件斷成幾塊";
  if (!(volume(mesh) > 0)) return "體積不正確";
  for (let k = 0; k < 3; k++) {
    let low = Infinity, high = -Infinity;
    for (let i = k; i < p.length; i += 3) { low = Math.min(low, p[i]); high = Math.max(high, p[i]); }
    if (high - low > LARGEST) return "超出印表機範圍";
    if (k === 2 && Math.abs(low) > 0.01) return "底部沒有貼平";
  }
  return null;
}

export class Refused extends Error {}
export async function makeTuned(plan, stem, values, { openscad, root }) {
  const model = plan.models[stem], dir = await mkdtemp(path.join(tmpdir(), "models-viewer-tune-"));
  const numbers = Object.fromEntries(Object.entries(values).map(([id, v]) => [plan.controls[id].variable, v]));
  const render = async (name, scad, set) => {
    const file = path.join(dir, name), args = ["--hardwarnings", "-o", file];
    for (const [k, v] of Object.entries({ ...set, ...numbers })) args.push("-D", `${k}=${JSON.stringify(v)}`);
    await run(openscad, [...args, path.join(root, plan.project, scad)], { timeout: 30000, maxBuffer: 3e7 });
    const stl = await readFile(file);
    if (!wholeStl(stl)) throw new Error("unfinished STL");
    return stl;
  };
  const refuse = (why) => { throw new Refused(`這個尺寸做不出可以印的零件：${why}`); };
  // This shape must have no volume, for example where a socket would cut into the pocket.
  const clash = async ({ scad, set }) => {
    try { return Math.abs(volume(pack(await render("empty.stl", scad, set)))) > 0.01; } catch (e) {
      if (/top level object is empty/.test(e.stderr)) return false;
      throw e;
    }
  };
  try {
    const [stl, clashes] = await Promise.all([render("part.stl", model.scad || plan.scad, model.set), model.empty ? clash(model.empty) : false]);
    if (clashes) refuse("壁太薄");
    const mesh = pack(stl), problem = meshProblem(mesh);
    if (problem) refuse(problem);
    return { stl, mesh };
  } catch (e) {
    if (/Assertion/.test(e.stderr)) refuse("超出設計檔的限制");
    throw e;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
