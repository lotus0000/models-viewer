// STL to a small file for the page: every corner once, then three corner numbers a triangle.
// uint32 corners, uint32 triangles, float32 x y z each, then uint16 (or uint32) numbers.
export function wholeStl(b) {
  return isBinary(b) || /endsolid[^\n]*\s*$/.test(b.subarray(-200).toString("latin1"));
}
const isBinary = (b) => b.length > 84 && b.length === 84 + 50 * b.readUInt32LE(80);

function* corners(b) {
  if (isBinary(b)) {
    for (let i = 84; i < b.length; i += 50) for (let k = 12; k < 48; k += 12) yield [b.readFloatLE(i + k), b.readFloatLE(i + k + 4), b.readFloatLE(i + k + 8)];
  } else for (const m of b.toString("latin1").matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) yield [Number(m[1]), Number(m[2]), Number(m[3])].map(Math.fround);
}
export function pack(stl) {
  const known = new Map(), points = [], order = [];
  for (const [x, y, z] of corners(stl)) {
    const key = `${x},${y},${z}`;
    let i = known.get(key);
    if (i === undefined) { known.set(key, (i = known.size)); points.push(x, y, z); }
    order.push(i);
  }
  if (!order.length || order.length % 3 || points.some(Number.isNaN)) throw new Error("not a usable STL");
  return Buffer.concat([new Uint32Array([known.size, order.length / 3]), new Float32Array(points), new (known.size > 65535 ? Uint32Array : Uint16Array)(order)]
    .map((a) => Buffer.from(a.buffer)));
}
