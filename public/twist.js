// A figure with joints: where its parts go when a joint turns, how far to turn it so a spot follows the pointer, and which parts run into each other.
// A joint: { on: the joint it hangs on (none: the body), at: [x, y, z] in mm, turns: [{ name, axis, min, max }] in degrees, outermost first, round: the first two turns share one round limit }.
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
export function within({ turns, round }, angles) {
  const a = turns.map((t, i) => Math.min(t.max, Math.max(t.min, angles[i] || 0))), far = round ? lean(turns, a) : 0;
  return far > 1 ? a.map((v, i) => (i < 2 ? v / far : v)) : a;
}
const lean = (turns, a) => Math.hypot(...[0, 1].map((i) => a[i] / (a[i] < 0 ? -turns[i].min : turns[i].max))); // 1 is as far as it goes
// Which of its turns are at their end.
export const ends = ({ turns, round }, a) => turns.map((t, i) => (round && i < 2 ? lean(turns, a) > 0.99 && Math.abs(a[i]) > 1 : a[i] <= t.min || a[i] >= t.max));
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

// Joints whose parts run into each other. Parts: { joint, points: nine numbers a triangle, low, high: their box }.
// Parts on the same joint, or on joints right next to each other, are made to touch.
export function crossing(joints, at, parts) {
  const on = (name) => name && (joints[name].on || ""), found = new Map();
  const all = parts.map((p) => {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => put(at[p.joint], [0, 1, 2].map((i) => (k >> i & 1 ? p.high[i] : p.low[i]))));
    return { ...p, from: [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))), to: [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i]))) };
  });
  for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
    const a = all[i], b = all[k], pair = [a.joint, b.joint].sort(), key = pair.join("\n");
    if (a.joint === b.joint || on(a.joint) === b.joint || on(b.joint) === a.joint || found.has(key)) continue;
    const from = a.from.map((v, n) => Math.max(v, b.from[n])), to = a.to.map((v, n) => Math.min(v, b.to[n]));
    if (from.some((v, n) => v >= to[n])) continue;
    for (const p of [a, b]) p.world ||= placed(p.points, at[p.joint]);
    if (meet(a.world, inside(a.world, from, to), b.world, inside(b.world, from, to))) found.set(key, pair);
  }
  return [...found.values()];
}
// Triangles in place, 15 numbers each: the corners, then the box around them.
function placed(p, m) {
  const out = new Float32Array((p.length / 9) * 15);
  for (let i = 0, o = 0; i < p.length; i += 9, o += 15) for (let r = 0; r < 3; r++) {
    const x = m[r * 4], y = m[r * 4 + 1], z = m[r * 4 + 2], w = m[r * 4 + 3];
    const a = p[i] * x + p[i + 1] * y + p[i + 2] * z + w, b = p[i + 3] * x + p[i + 4] * y + p[i + 5] * z + w, c = p[i + 6] * x + p[i + 7] * y + p[i + 8] * z + w;
    out[o + r] = a; out[o + r + 3] = b; out[o + r + 6] = c; out[o + r + 9] = Math.min(a, b, c); out[o + r + 12] = Math.max(a, b, c);
  }
  return out;
}
function inside(w, from, to) {
  const out = [];
  for (let o = 0; o < w.length; o += 15) if (w[o + 9] <= to[0] && w[o + 12] >= from[0] && w[o + 10] <= to[1] && w[o + 13] >= from[1] && w[o + 11] <= to[2] && w[o + 14] >= from[2]) out.push(o);
  return out;
}
function meet(a, some, b, others) {
  for (const s of some) for (const t of others) {
    if (a[s + 9] <= b[t + 12] && a[s + 12] >= b[t + 9] && a[s + 10] <= b[t + 13] && a[s + 13] >= b[t + 10] && a[s + 11] <= b[t + 14] && a[s + 14] >= b[t + 11] && (pierces(a, s, b, t) || pierces(b, t, a, s))) return true;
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
