// Compare two versions of a model surface by surface. Positions are plain arrays, nine numbers a triangle.

export function volume(p) {
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
  }
  return Math.abs(v / 6);
}

// Cut long edges in half until every triangle is small, so a change colours only its own area.
function* pieces(p, edge) {
  const stack = [];
  for (let i = 0; i < p.length; i += 9) {
    stack.push(Array.from(p.subarray(i, i + 9)));
    while (stack.length) {
      const t = stack.pop();
      let far = -1, at = 0;
      for (let e = 0; e < 3; e++) {
        const a = e * 3, b = ((e + 1) % 3) * 3;
        const d = (t[a] - t[b]) ** 2 + (t[a + 1] - t[b + 1]) ** 2 + (t[a + 2] - t[b + 2]) ** 2;
        if (d > far) { far = d; at = e; }
      }
      if (far <= edge * edge) { yield t; continue; }
      const a = at * 3, b = ((at + 1) % 3) * 3, m = [0, 1, 2].map((k) => (t[a + k] + t[b + k]) / 2);
      const one = t.slice(), two = t.slice();
      for (let k = 0; k < 3; k++) { one[b + k] = m[k]; two[a + k] = m[k]; }
      stack.push(one, two);
    }
  }
}

// Squared distance from a point to triangle i of p (Ericson, Real-Time Collision Detection 5.1.5).
function distance2(x, y, z, p, i) {
  const ax = p[i], ay = p[i + 1], az = p[i + 2];
  const bx = p[i + 3] - ax, by = p[i + 4] - ay, bz = p[i + 5] - az, cx = p[i + 6] - ax, cy = p[i + 7] - ay, cz = p[i + 8] - az;
  const px = x - ax, py = y - ay, pz = z - az;
  const to = (v, w) => (px - v * bx - w * cx) ** 2 + (py - v * by - w * cy) ** 2 + (pz - v * bz - w * cz) ** 2;
  const d1 = bx * px + by * py + bz * pz, d2 = cx * px + cy * py + cz * pz;
  if (d1 <= 0 && d2 <= 0) return to(0, 0);
  const bb = bx * bx + by * by + bz * bz, bc = bx * cx + by * cy + bz * cz, cc = cx * cx + cy * cy + cz * cz;
  const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc;
  if (d3 >= 0 && d4 <= d3) return to(1, 0);
  if (d6 >= 0 && d5 <= d6) return to(0, 1);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(d1 / (d1 - d3), 0);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); return to(1 - w, w); }
  const n = va + vb + vc;
  return n ? to(vb / n, vc / n) : to(0, 0);
}

// Is a point on the surface of p? Triangles are filed in a grid so only near ones are checked.
function surface(p, cell, tolerance) {
  const grid = new Map(), key = (a, b, c) => (a + 4096) * 67108864 + (b + 4096) * 8192 + c + 4096;
  const at = (v) => Math.floor(v / cell);
  for (let i = 0; i < p.length; i += 9) {
    const [lo, hi] = [Math.min, Math.max].map((f, side) => [0, 1, 2].map((k) => at(f(p[i + k], p[i + 3 + k], p[i + 6 + k]) + (side ? tolerance : -tolerance))));
    for (let a = lo[0]; a <= hi[0]; a++) for (let b = lo[1]; b <= hi[1]; b++) for (let c = lo[2]; c <= hi[2]; c++) {
      const k = key(a, b, c), near = grid.get(k);
      if (near) near.push(i); else grid.set(k, [i]);
    }
  }
  return (x, y, z) => (grid.get(key(at(x), at(y), at(z))) || []).some((i) => distance2(x, y, z, p, i) <= tolerance * tolerance);
}

// Split a into the surface it shares with b and the surface b does not have.
export function split(a, b, edge, tolerance = 0.02) {
  const on = surface(b, Math.max(edge, 1), tolerance), same = [], changed = [];
  for (const t of pieces(a, edge)) {
    const hit = on((t[0] + t[3] + t[6]) / 3, (t[1] + t[4] + t[7]) / 3, (t[2] + t[5] + t[8]) / 3);
    (hit ? same : changed).push(...t);
  }
  return { same: new Float32Array(same), changed: new Float32Array(changed) };
}
export function area(p) {
  let s = 0;
  for (let i = 0; i < p.length; i += 9) {
    const u = [0, 1, 2].map((k) => p[i + 3 + k] - p[i + k]), v = [0, 1, 2].map((k) => p[i + 6 + k] - p[i + k]);
    s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return s;
}
