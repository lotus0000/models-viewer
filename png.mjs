// Cuts the empty margins off a PNG. Slicers put a square picture in their files, and most of it is often nothing at all.
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGN = Buffer.from("89504e470d0a1a0a", "hex"), BYTES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // bytes of a pixel, for each colour type
const SMALLEST = 16, WHITE = 240, NEAR = 1; // pixels a side; the darkest white; how far a margin may be from the colour of its corner: the off-white of a print starts right after that
const nearest = (a, b, c) => { const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c); return x <= y && x <= z ? a : y <= z ? b : c; };

function chunks(body) {
  if (!body.subarray(0, 8).equals(SIGN)) throw new Error("no PNG");
  const all = [];
  for (let at = 8; at < body.length;) {
    const end = at + 12 + body.readUInt32BE(at), name = body.toString("latin1", at + 4, at + 8);
    if (end > body.length || crc32(body.subarray(at + 4, end - 4)) !== body.readUInt32BE(end - 4)) throw new Error("damaged");
    all.push({ name, data: body.subarray(at + 8, end - 4), whole: body.subarray(at, end) });
    at = end;
    if (name === "IEND") return all;
  }
  throw new Error("not complete");
}
function chunk(name, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(name, 4, "latin1"); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
/** { all, w, h, n, type, pixels }: its chunks, its size, the bytes of a pixel, and the pixels without filters. Null for a kind that is not read here. */
export function readPng(body) {
  const all = chunks(body), head = all[0].data, has = (name) => all.some((c) => c.name === name);
  if (all[0].name !== "IHDR" || head.length !== 13) throw new Error("damaged");
  const w = head.readUInt32BE(0), h = head.readUInt32BE(4), type = head[9], n = BYTES[type], wide = w * n;
  // 8 bits and not interlaced, not animated, and no single colour that stands for "transparent".
  if (!w || !h || !n || head[8] !== 8 || head[10] || head[11] || head[12] || has("acTL") || (type !== 3 && has("tRNS"))) return null;
  const raw = inflateSync(Buffer.concat(all.filter((c) => c.name === "IDAT").map((c) => c.data)), { maxOutputLength: (wide + 1) * h });
  if (raw.length !== (wide + 1) * h) throw new Error("not complete");
  const pixels = Buffer.alloc(wide * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (wide + 1)], from = y * (wide + 1) + 1, to = y * wide;
    if (filter > 4) throw new Error("damaged");
    for (let x = 0; x < wide; x++) {
      const a = x >= n ? pixels[to + x - n] : 0, b = y ? pixels[to + x - wide] : 0, c = x >= n && y ? pixels[to + x - wide - n] : 0;
      pixels[to + x] = raw[from + x] + (filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : nearest(a, b, c));
    }
  }
  return { all, w, h, n, type, pixels };
}
// Says of a pixel whether it is margin, or null when the picture has none that may go.
function marginOf({ all, w, h, n, type, pixels }) {
  const clear = all.find((c) => c.name === "tRNS")?.data, colours = all.find((c) => c.name === "PLTE")?.data;
  const alpha = type === 3 ? (i) => clear?.[pixels[i]] ?? 255 : type === 4 || type === 6 ? (i) => pixels[i * n + n - 1] : () => 255;
  for (let i = 0; i < w * h; i++) if (alpha(i) < 255) return (k) => alpha(k) === 0;
  const colour = type === 3 ? (i, k) => colours[pixels[i] * 3 + k] : type === 2 || type === 6 ? (i, k) => pixels[i * n + k] : (i) => pixels[i * n];
  const corner = [0, 1, 2].map((k) => colour(0, k)), same = (i) => corner.every((c, k) => Math.abs(colour(i, k) - c) <= NEAR);
  return corner.every((c) => c >= WHITE) && [w - 1, (h - 1) * w, h * w - 1].every(same) ? same : null;
}
function cut({ all, w, n, type, pixels }, left, top, wide, high) {
  const line = wide * n, raw = Buffer.alloc((line + 1) * high), head = Buffer.from(all[0].data), filter = type === 3 ? 0 : 4;
  for (let y = 0; y < high; y++) {
    const from = ((top + y) * w + left) * n, to = y * (line + 1) + 1;
    raw[to - 1] = filter;
    for (let x = 0; x < line; x++) {
      const i = from + x, a = x >= n ? pixels[i - n] : 0, b = y ? pixels[i - w * n] : 0, c = x >= n && y ? pixels[i - w * n - n] : 0;
      raw[to + x] = pixels[i] - (filter ? nearest(a, b, c) : 0);
    }
  }
  head.writeUInt32BE(wide, 0); head.writeUInt32BE(high, 4);
  const first = all.findIndex((c) => c.name === "IDAT"), rest = (list) => list.filter((c) => c.name !== "IDAT").map((c) => c.whole);
  return Buffer.concat([SIGN, chunk("IHDR", head), ...rest(all.slice(1, first)), chunk("IDAT", deflateSync(raw)), ...rest(all.slice(first))]);
}
/** The picture as it looks on a ground of this colour (#RRGGBB). The same bytes when nothing in it is transparent, and when it cannot be read here. */
export function onColour(body, ground) {
  try {
    const png = readPng(body), { w, h, n, type, pixels } = png || {}, part = (name) => png.all.find((c) => c.name === name)?.data;
    const clear = type === 3 && part("tRNS"), colours = type === 3 && part("PLTE");
    if (!png || !(clear || type === 4 || type === 6)) return body;
    const under = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16)), flat = Buffer.alloc(w * h * 3), head = Buffer.from(png.all[0].data);
    let open = false;
    for (let i = 0; i < w * h; i++) {
      const a = (clear ? clear[pixels[i]] ?? 255 : pixels[i * n + n - 1]) / 255;
      if (a < 1) open = true;
      for (let k = 0; k < 3; k++) flat[i * 3 + k] = Math.round((clear ? colours[pixels[i] * 3 + k] : pixels[i * n + (type === 6 ? k : 0)]) * a + under[k] * (1 - a));
    }
    if (!open) return body;
    head[9] = 2;
    return cut({ all: [{ name: "IHDR", data: head }, ...png.all.filter((c) => /^(gAMA|cHRM|sRGB|IDAT|IEND)$/.test(c.name))], w, n: 3, type: 2, pixels: flat }, 0, 0, w, h);
  } catch { return body; }
}
/** The picture without its transparent margins, or without white ones when nothing in it is transparent. The same bytes when there is nothing
 *  to cut, when too little would stay, and when it cannot be read here. */
export function trimPng(body) {
  try {
    const png = readPng(body), margin = png && marginOf(png);
    if (!margin) return body;
    const { w, h } = png, row = (y) => { for (let x = 0; x < w; x++) if (!margin(y * w + x)) return false; return true; };
    let top = 0, bottom = h, left = 0, right = w;
    while (top < h && row(top)) top++;
    if (top === h) return body; // nothing but margin
    while (row(bottom - 1)) bottom--;
    const column = (x) => { for (let y = top; y < bottom; y++) if (!margin(y * w + x)) return false; return true; };
    while (column(left)) left++;
    while (column(right - 1)) right--;
    const wide = right - left, high = bottom - top;
    return (wide === w && high === h) || wide < SMALLEST || high < SMALLEST ? body : cut(png, left, top, wide, high);
  } catch { return body; }
}
