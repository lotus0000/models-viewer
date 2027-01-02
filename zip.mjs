// The files in a .3mf (a zip), without needing unzip on the computer. Nothing is ever written: a name in a zip is only something to look up.
import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { createInflateRaw, inflateRaw } from "node:zlib";

const MOST = 2e7, ENTRIES = 20000; // bytes of one part that is read at once, packed or unpacked; files in one zip
const FULL = 0xffffffff;
// [packed, unpacked, where], with the numbers that are in the long form taken from there. It has only those that did not fit, unpacked first.
function longer(extra, numbers) {
  for (let i = 0; i + 4 <= extra.length; i += 4 + extra.readUInt16LE(i + 2)) {
    if (extra.readUInt16LE(i) !== 1) continue;
    let at = i + 4;
    for (const k of [1, 0, 2]) if (numbers[k] === FULL && at + 8 <= extra.length) { numbers[k] = Number(extra.readBigUInt64LE(at)); at += 8; }
  }
  return numbers;
}
/** What is in the zip. `read` gives one file whole, `parts` gives it piece by piece, and both stop at `most` bytes. `has` tells its real name. */
export async function openZip(file) {
  const f = await open(file);
  try {
    const { size } = await f.stat();
    // The zip says where its parts are and how long; believe it only as far as the file goes.
    const read = async (at, length) => {
      if (length > MOST || at + length > size) throw new Error("the sizes in the zip are wrong or too large");
      const b = Buffer.alloc(length);
      if ((await f.read(b, 0, length, at)).bytesRead !== length) throw new Error("the file is changing");
      return b;
    };
    // The list of contents is at the end, and says where it starts.
    const tail = await read(Math.max(0, size - 65557), Math.min(size, 65557)), end = tail.lastIndexOf("PK\x05\x06", undefined, "latin1");
    if (end < 0 || end + 22 > tail.length) throw new Error("not a zip file");
    let [length, start] = [tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
    // Some programs, such as 3D Builder, always write the long form (zip64), in which the real numbers are elsewhere.
    if ((length === FULL || start === FULL) && end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) {
      const more = await read(Number(tail.readBigUInt64LE(end - 12)), 56);
      if (more.readUInt32LE(0) === 0x06064b50) [length, start] = [Number(more.readBigUInt64LE(40)), Number(more.readBigUInt64LE(48))];
    }
    const list = await read(start, length), entries = new Map(), plain = new Map();
    for (let i = 0; i + 46 <= list.length && list.readUInt32LE(i) === 0x02014b50;) {
      const [names, extra, comment] = [28, 30, 32].map((k) => list.readUInt16LE(i + k)), name = list.toString("utf8", i + 46, i + 46 + names);
      if (entries.size >= ENTRIES) throw new Error("too many files in the zip");
      const [packed, , at] = longer(list.subarray(i + 46 + names, i + 46 + names + extra), [20, 24, 42].map((k) => list.readUInt32LE(i + k)));
      if (!entries.has(name)) entries.set(name, { locked: list.readUInt16LE(i + 8) & 1, method: list.readUInt16LE(i + 10), packed, at });
      if (!plain.has(name.toLowerCase())) plain.set(name.toLowerCase(), name);
      i += 46 + names + extra + comment;
    }
    const has = (name) => (entries.has(name) ? name : plain.get(name.toLowerCase())); // in a 3MF, capitals do not count
    const find = async (name) => {
      const entry = entries.get(has(name));
      if (!entry) throw new Error(`no ${name} in the file`);
      if (entry.locked || ![0, 8].includes(entry.method)) throw new Error(`${name} is packed in a way that is not supported`);
      const head = await read(entry.at, 30), at = entry.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      if (at + entry.packed > size) throw new Error("the sizes in the zip are wrong or too large");
      return { ...entry, at };
    };
    return {
      names: [...entries.keys()], has, close: () => f.close(),
      async read(name, most = MOST) {
        const { at, packed, method } = await find(name), body = await read(at, packed);
        if (!method && body.length > most) throw new Error(`${name} is too large`);
        return method ? await promisify(inflateRaw)(body, { maxOutputLength: most }) : body;
      },
      async* parts(name, most) {
        const { at, packed, method } = await find(name), unpack = method ? createInflateRaw({ chunkSize: 1 << 18 }) : null;
        let total = 0;
        async function* packedParts() { for (let i = 0; i < packed; i += 1 << 18) yield await read(at + i, Math.min(1 << 18, packed - i)); }
        const counted = (b) => { if ((total += b.length) > most) throw Object.assign(new Error(`${name} is too large`), { large: true }); return b; };
        if (!unpack) { for await (const b of packedParts()) yield counted(b); return; }
        const feeding = (async () => {
          for await (const b of packedParts()) {
            if (unpack.destroyed) return;
            if (!unpack.write(b)) await new Promise((r) => { const go = () => { unpack.off("drain", go).off("close", go); r(); }; unpack.on("drain", go).on("close", go); });
          }
          unpack.end();
        })().catch((e) => unpack.destroy(e));
        try { for await (const b of unpack) yield counted(b); } finally { unpack.destroy(); await feeding; }
      },
    };
  } catch (e) { await f.close(); throw e; }
}
export async function unzip(file, name) {
  const zip = await openZip(file);
  try { return await zip.read(name); } finally { await zip.close(); }
}
