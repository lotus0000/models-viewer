// One file out of a .3mf (a zip), without needing unzip on the computer.
import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";

export async function unzip(file, name) {
  const f = await open(file);
  try {
    const { size } = await f.stat(), read = async (at, length) => { const b = Buffer.alloc(length); await f.read(b, 0, length, at); return b; };
    // The list of contents is at the end, and says where it starts.
    const tail = await read(Math.max(0, size - 65557), Math.min(size, 65557)), end = tail.lastIndexOf("PK\x05\x06", undefined, "latin1");
    if (end < 0) throw new Error("not a zip file");
    const list = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
    for (let i = 0; i + 46 <= list.length && list.readUInt32LE(i) === 0x02014b50;) {
      const [names, extra, comment] = [28, 30, 32].map((k) => list.readUInt16LE(i + k));
      if (list.toString("utf8", i + 46, i + 46 + names) !== name) { i += 46 + names + extra + comment; continue; }
      const at = list.readUInt32LE(i + 42), head = await read(at, 30);
      const body = await read(at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), list.readUInt32LE(i + 20));
      return list.readUInt16LE(i + 10) ? await promisify(inflateRaw)(body, { maxOutputLength: 2e7 }) : body;
    }
    throw new Error(`no ${name} in the file`);
  } finally { await f.close(); }
}
