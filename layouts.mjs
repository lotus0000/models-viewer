// Where each part sits in an assembly, read from the project's own OpenSCAD design.
// A small file in layouts/ includes the design and swaps every part for a marker cube. OpenSCAD then
// exports the tree (no geometry is computed), and the transforms above each marker are the place.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // row by row
const times = (a, b) => a.map((_, i) => [0, 1, 2, 3].reduce((n, k) => n + a[i - (i % 4) + k] * b[k * 4 + (i % 4)], 0));
// Parts are only turned and moved, so the inverse is the transpose.
function undo(m) {
  const r = [0, 1, 2].map((i) => [0, 1, 2].map((k) => m[k * 4 + i])), t = [m[3], m[7], m[11]];
  return [...r.flatMap((row) => [...row, -row.reduce((n, v, k) => n + v * t[k], 0)]), 0, 0, 0, 1];
}

// [{ part, m }] for every marker in an OpenSCAD tree; part is -1 for one we have no name for.
export function markers(csg) {
  const found = [], stack = [ONE];
  for (const line of csg.split("\n")) {
    const cube = line.match(/cube\(size = \[(90\d{4}), 7, 7\]/);
    if (cube) found.push({ part: Number(cube[1]) - 900001, m: stack.at(-1) });
    if (line.trimEnd().endsWith("{")) {
      const turn = line.match(/multmatrix\((\[.*\])\)/);
      stack.push(turn ? times(stack.at(-1), JSON.parse(turn[1]).flat()) : stack.at(-1));
    } else if (line.trim().startsWith("}")) stack.pop();
  }
  return found;
}
const tidy = (v) => Math.round(v * 1e4) / 1e4 + 0;

export async function readLayout(plan, { openscad, dir, root }) {
  const tree = async (part) => markers((await run(openscad, ["--export-format", "csg", "-o", "-", "-D", `part="${part}"`, `${dir}/${plan.scad}`],
    { env: { ...process.env, OPENSCADPATH: root }, timeout: 20000, maxBuffer: 3e7 })).stdout);
  const stems = Object.keys(plan.parts);
  const [together, apart, ...alone] = await Promise.all([tree("assembly"), tree("exploded"), ...Object.values(plan.parts).map((p) => (p ? tree(p) : []))]);
  if (!together.length) throw new Error("no parts in the design");
  if (together.map((x) => x.part).join() !== apart.map((x) => x.part).join()) throw new Error("assembled and exploded parts differ");
  const parts = {};
  together.forEach(({ part, m }, i) => {
    if (!stems[part]) return;
    // The STL may be turned for printing: take that turn off first.
    const place = times(m, undo(alone[part][0]?.m || ONE));
    (parts[stems[part]] ||= []).push({
      at: [3, 7, 11].map((k) => tidy(place[k])), rot: [0, 1, 2, 4, 5, 6, 8, 9, 10].map((k) => tidy(place[k])),
      apart: [3, 7, 11].map((k) => tidy(apart[i].m[k] - m[k])),
    });
  });
  return { parts, unknown: together.filter((x) => !stems[x.part]).length };
}
