// A figure with joints: where its parts go when a joint turns, how far to turn it so a spot follows the pointer, and which parts run into each other.
// A joint: { on: the joint it hangs on (none: the body), at: [x, y, z] in mm, turns: [{ name, axis, min, max, step }] in degrees, outermost first, round, room }.
// `step`: it clicks from one angle to the next. `round`: a ball, whose first two turns share one round limit, or the measured `room`:
// a few times [the third turn, [the middle of the first two], [how far they go from there, in even steps all the way round]].
// A place is 12 numbers: a 3 x 4 matrix, row by row.
export const shift = ([x, y, z]) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const times = (a, b) => [0, 4, 8].flatMap((r) => [0, 1, 2, 3].map((c) => a[r] * b[c] + a[r + 1] * b[c + 4] + a[r + 2] * b[c + 8] + (c === 3 ? a[r + 3] : 0)));
export const put = (m, [x, y, z]) => [0, 4, 8].map((r) => m[r] * x + m[r + 1] * y + m[r + 2] * z + m[r + 3]);
function spin(axis, degrees) {
  const n = Math.hypot(...axis), [x, y, z] = axis.map((v) => v / n), a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, 0, y * x * k + z * s, c + y * y * k, y * z * k - x * s, 0, z * x * k - y * s, z * y * k + x * s, c + z * z * k, 0];
}
const turned = ({ at, turns }, angles = []) => times(turns.reduce((m, { axis }, i) => times(m, spin(axis, angles[i] || 0)), shift(at)), shift(at.map((v) => -v)));
// Where each joint puts the parts on it. "" is the body, which may stand lower or lean in a pose.
export function places(joints, angles, body = shift([0, 0, 0])) {
  const done = { "": body }, find = (name) => (done[name] ||= times(find(joints[name].on || ""), turned(joints[name], angles[name])));
  Object.keys(joints).forEach(find);
  return done;
}
// The closest angles a joint can really have.
export function within(joint, angles) {
  const a = joint.turns.map((t, i) => Math.min(t.max, Math.max(t.min, angles[i] || 0))), { from, far } = lean(joint, a);
  return far > 1 ? a.map((v, i) => (i < 2 ? from[i] + (v - from[i]) / far : v)) : a;
}
// Where it comes to rest: the same, and on a click if it has them.
export const settle = (joint, angles) => within(joint, angles).map((v, i) => { const { step } = joint.turns[i]; return step ? Math.round(v / step) * step : v; });
// How far a ball leans, and from which middle. 1 is as far as it goes.
function lean({ turns, round, room }, a) {
  if (!round) return {};
  if (!room) return { from: [0, 0], far: Math.hypot(...[0, 1].map((i) => a[i] / (a[i] < 0 ? -turns[i].min : turns[i].max))) };
  const i = Math.max(0, room.findLastIndex(([turn]) => turn <= a[2])), [low, ...one] = room[i], [high, ...other] = room[i + 1] || room[i], part = high > low ? (a[2] - low) / (high - low) : 0;
  const [from, out] = one.map((l, k) => l.map((v, n) => v + (other[k][n] - v) * part)), x = a[0] - from[0], y = a[1] - from[1];
  const step = (2 * Math.PI) / out.length, way = (Math.atan2(y, x) / step + out.length) % out.length, k = Math.floor(way), p = out[k], q = out[(k + 1) % out.length], turn = (way - k) * step;
  return { from, far: Math.hypot(x, y) / ((p * q * Math.sin(step)) / (p * Math.sin(turn) + q * Math.sin(step - turn)) || 0) }; // the end is on a straight line between two that were measured
}
// Which of its turns are at their end.
export function ends(joint, a) {
  const { from, far } = lean(joint, a);
  return joint.turns.map((t, i) => (from && i < 2 ? far > 0.99 && Math.abs(a[i] - from[i]) > 1 : a[i] <= t.min || a[i] >= t.max));
}
const minus = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0), cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x], unit = (a) => a.map((v) => v / Math.hypot(...a));
const frame = (x, y) => { const u = unit(x), v = unit(minus(y, u.map((c) => c * dot(u, y)))); return [u, v, cross(u, v)]; }; // along x, as near to y as it can be, and square to both
// A chain of stiff links between two parts: it bends as much at every hinge as it takes for its ends to meet the parts again, and its hollow side keeps facing the same way.
// { from, to: { on: a joint, at } for its ends, axis: all its hinges turn round this one, hinges: [[x, y, z], ...] from end to end, min, max: how far each bends, in degrees from how the file has it }.
// The answer is a place for each link, and whether it is pulled tight before it gets there.
export function bend({ from, to, axis, hinges, min, max }, at) {
  const links = (t) => hinges.reduce((all, h) => [...all, times(all.at(-1), turned({ at: h, turns: [{ axis }] }, [t]))], [shift([0, 0, 0])]), span = (all) => minus(put(all.at(-1), to.at), from.at);
  const start = put(at[from.on || ""], from.at), way = minus(put(at[to.on || ""], to.at), start), long = (t) => Math.hypot(...span(links(t))), want = Math.hypot(...way), tight = long(min) < want;
  let low = min, high = tight ? min : max; // the straighter, the longer
  for (let k = 0; k < 20 && low < high; k++) { const t = (low + high) / 2; if (long(t) > want) low = t; else high = t; }
  const bent = links(low), now = span(bent), own = frame(now, cross(axis, now)), there = frame(way, cross(axis, minus(to.at, from.at)));
  const turn = [0, 1, 2].flatMap((r) => [...[0, 1, 2].map((c) => dot(own.map((v) => v[c]), there.map((v) => v[r]))), 0]);
  return { links: bent.map((m) => times(times(shift(start), turn), times(shift(from.at.map((v) => -v)), m))), tight };
}
// How a spot moves on the screen, in pixels for each degree of each turn. `seen` gives where it is for some angles.
function moves(angles, seen, [sx, sy]) {
  return angles.map((_, i) => { const [x, y] = seen(angles.map((v, k) => (k === i ? v + 0.5 : v))); return [(x - sx) * 2, (y - sy) * 2]; });
}
// The turns that follow a drag that starts towards a point: a ball leans and turns freely, any other joint does the one turn that goes that way.
export function meant({ round }, angles, seen, [x, y]) {
  const [sx, sy] = seen(angles), way = moves(angles, seen, [sx, sy]);
  const gain = way.map(([u, v]) => (round ? Math.hypot(u, v) : Math.abs(u * (x - sx) + v * (y - sy)) / Math.sqrt(u * u + v * v + 0.1))), most = Math.max(...gain);
  return gain.flatMap((v, i) => (v >= most * (round ? 0.25 : 1) ? [i] : [])); // a turn that hardly shows from here stays as it is
}
// Turn a joint until a spot on it is under the pointer, or as near as it can get.
export function follow(joint, angles, seen, [x, y], turns = angles.map((_, i) => i)) {
  let a = within(joint, angles);
  for (let k = 0; k < 12; k++) {
    const [sx, sy] = seen(a), ex = x - sx, ey = y - sy;
    if (Math.hypot(ex, ey) < 0.5) break;
    const way = moves(a, seen, [sx, sy]), free = new Set(turns);
    let step;
    do { // least squares, with some damping so a turn that hardly shows does not run away; a turn at its end leaves the rest to the others
      let p = 0.1, q = 0, r = 0.1;
      way.forEach(([u, v], i) => { if (free.has(i)) { p += u * u; q += u * v; r += v * v; } });
      const d = p * r - q * q, fx = (r * ex - q * ey) / d, fy = (p * ey - q * ex) / d;
      step = way.map(([u, v], i) => (free.has(i) ? Math.min(12, Math.max(-12, u * fx + v * fy)) : 0));
    } while (step.some((s, i) => (s > 0 ? a[i] >= joint.turns[i].max : s < 0 && a[i] <= joint.turns[i].min) && free.delete(i)));
    const next = within(joint, a.map((v, i) => v + step[i]));
    if (next.every((v, i) => Math.abs(v - a[i]) < 0.02)) break;
    a = next;
  }
  return a.map((v) => Math.round(v * 10) / 10);
}

// The triangles on each joint, made ready to look for crossings: near ones together, in blocks with a box around each.
// Parts: { joint, points: nine numbers a triangle }. A triangle here has 15: the corners, then the box around them. A box is its low x, y, z and its high x, y, z.
const BLOCK = 32, SIZE = 15 * BLOCK;
export function gather(parts) {
  const all = {};
  for (const { joint, points } of parts) (all[joint] ||= []).push(points);
  return Object.fromEntries(Object.entries(all).map(([joint, lists]) => {
    const count = lists.reduce((n, p) => n + p.length / 9, 0), points = new Float32Array(count * 9), order = new Float64Array(count);
    lists.reduce((n, p) => { points.set(p, n); return n + p.length; }, 0);
    const [box] = boxes(placed(points, 9, shift([0, 0, 0])), count), wide = Math.max(...[0, 1, 2].map((r) => box[r + 3] - box[r])) || 1;
    for (let i = 0; i < count; i++) { // the bits of x, y and z in turn, so what is close in space comes close in the list
      let code = 0;
      for (let r = 0; r < 3; r++) for (let k = 0, v = Math.floor((((points[i * 9 + r] + points[i * 9 + r + 3] + points[i * 9 + r + 6]) / 3 - box[r]) / wide) * 1023); k < 10; k++) code += (v >> k & 1) * 2 ** (3 * k + r);
      order[i] = code * 2 ** 22 + i;
    }
    const near = new Float32Array(count * 9);
    order.sort().forEach((v, i) => { const from = (v % 2 ** 22) * 9; near.set(points.subarray(from, from + 9), i * 9); });
    const triangles = placed(near, 9, shift([0, 0, 0]));
    return [joint, { triangles, box, blocks: boxes(triangles, BLOCK) }];
  }));
}
// The boxes around every so many triangles.
function boxes(triangles, count) {
  const out = [];
  for (let o = 0; o < triangles.length; o += 15) {
    if (o % (15 * count) === 0) out.push([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (let r = 0, b = out.at(-1); r < 3; r++) { b[r] = Math.min(b[r], triangles[o + 9 + r]); b[r + 3] = Math.max(b[r + 3], triangles[o + 12 + r]); }
  }
  return out;
}
// Triangles put somewhere, from a list with so many numbers for each.
function placed(p, each, m) {
  const out = new Float32Array((p.length / each) * 15);
  for (let i = 0, o = 0; i < p.length; i += each, o += 15) for (let r = 0; r < 3; r++) {
    const x = m[r * 4], y = m[r * 4 + 1], z = m[r * 4 + 2], w = m[r * 4 + 3];
    const a = p[i] * x + p[i + 1] * y + p[i + 2] * z + w, b = p[i + 3] * x + p[i + 4] * y + p[i + 5] * z + w, c = p[i + 6] * x + p[i + 7] * y + p[i + 8] * z + w;
    out[o + r] = a; out[o + r + 3] = b; out[o + r + 6] = c; out[o + r + 9] = Math.min(a, b, c); out[o + r + 12] = Math.max(a, b, c);
  }
  return out;
}
// The box around a box that is put somewhere.
const boxed = (b, m) => { const [mid, half] = [1, -1].map((s) => [0, 1, 2].map((r) => (b[r + 3] + s * b[r]) / 2)), out = put(m, mid), wide = [0, 4, 8].map((r) => half.reduce((sum, h, k) => sum + Math.abs(m[r + k]) * h, 0)); return [...minus(out, wide), ...out.map((v, r) => v + wide[r])]; };
const over = (a, i, b, k) => a[i] <= b[k + 3] && a[i + 3] >= b[k] && a[i + 1] <= b[k + 4] && a[i + 4] >= b[k + 1] && a[i + 2] <= b[k + 5] && a[i + 5] >= b[k + 2]; // do two boxes overlap
const seenFrom = (a, b) => times(times([a[0], a[4], a[8], 0, a[1], a[5], a[9], 0, a[2], a[6], a[10], 0], shift([-a[3], -a[7], -a[11]])), b);
// Joints whose parts run into each other, but not joints right next to each other: those are made to touch.
export function crossing(joints, at, gathered) {
  const names = Object.keys(gathered), on = (name) => name && (joints[name].on || "");
  return names.flatMap((a, i) => names.slice(i + 1).filter((b) => on(a) !== b && on(b) !== a && meet(gathered[a], gathered[b], seenFrom(at[a], at[b]))).map((b) => [a, b].sort()));
}
// Whether what is on two joints runs into each other, the second put somewhere as seen from the first.
function meet(a, b, m) {
  const all = boxed(b.box, m);
  if (!over(a.box, 0, all, 0)) return false;
  const close = b.blocks.flatMap((v, i) => { const box = boxed(v, m); return over(a.box, 0, box, 0) ? [{ i, box }] : []; });
  return a.blocks.some((v, i) => over(v, 0, all, 0) && close.some((c) => over(v, 0, c.box, 0) && touch(a.triangles, i * SIZE, c.box, c.triangles ||= placed(b.triangles.subarray(c.i * SIZE, (c.i + 1) * SIZE), 15, m))));
}
function touch(a, from, box, b) {
  for (let s = from; s < Math.min(from + SIZE, a.length); s += 15) {
    if (over(a, s + 9, box, 0)) for (let t = 0; t < b.length; t += 15) if (over(a, s + 9, b, t + 9) && (pierces(a, s, b, t) || pierces(b, t, a, s))) return true;
  }
  return false;
}
// Whether an edge of triangle s goes through triangle t.
function pierces(a, s, b, t) {
  const x = b[t], y = b[t + 1], z = b[t + 2], ux = b[t + 3] - x, uy = b[t + 4] - y, uz = b[t + 5] - z, vx = b[t + 6] - x, vy = b[t + 7] - y, vz = b[t + 8] - z;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, side = [0, 3, 6].map((i) => (a[s + i] - x) * nx + (a[s + i + 1] - y) * ny + (a[s + i + 2] - z) * nz);
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, d = uu * vv - uv * uv;
  for (let i = 0; i < 3; i++) {
    const k = (i + 1) % 3, p = s + i * 3, q = s + k * 3;
    if (side[i] > 0 === side[k] > 0) continue;
    const f = side[i] / (side[i] - side[k]), wx = a[p] + (a[q] - a[p]) * f - x, wy = a[p + 1] + (a[q + 1] - a[p + 1]) * f - y, wz = a[p + 2] + (a[q + 2] - a[p + 2]) * f - z;
    const wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz, g = (vv * wu - uv * wv) / d, h = (uu * wv - uv * wu) / d;
    if (g >= 0 && h >= 0 && g + h <= 1) return true;
  }
  return false;
}
