// One file out of a .3mf (a zip), without needing unzip on the computer.
import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";

const MOST = 2e7; // bytes of one part, packed or unpacked
export async function unzip(file, name) {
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
    const list = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
    for (let i = 0; i + 46 <= list.length && list.readUInt32LE(i) === 0x02014b50;) {
      const [names, extra, comment] = [28, 30, 32].map((k) => list.readUInt16LE(i + k));
      if (list.toString("utf8", i + 46, i + 46 + names) !== name) { i += 46 + names + extra + comment; continue; }
      const at = list.readUInt32LE(i + 42), head = await read(at, 30);
      const body = await read(at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), list.readUInt32LE(i + 20));
      return list.readUInt16LE(i + 10) ? await promisify(inflateRaw)(body, { maxOutputLength: MOST }) : body;
    }
    throw new Error(`no ${name} in the file`);
  } finally { await f.close(); }
}
