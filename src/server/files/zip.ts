// Streamed ZIP writer (docs/domini-servizi/DESIGN-FILE.md §4). Written by hand: no temporary files,
// no buffering of whole files, no dependency. Agent F1.
//
// Format choices:
// - every entry is written with a data descriptor (flag bit 3): CRC and sizes are known only after
//   the data has gone by, so nothing has to be read twice or kept;
// - names are UTF-8 (flag bit 11);
// - ZIP64 per entry when its size is unknown or ≥ 4 GB (local header with the extra field and an 8-byte
//   descriptor), and for the central directory when offsets, entry count or directory size need it;
// - files with a compressible type are deflated, already compressed formats (images, video, archives,
//   office documents, pdf…) are stored: deflating them costs CPU for nothing;
// - empty folders are included as entries ending with "/".
import { pipeline, Readable, Transform } from "node:stream";
import { crc32, createDeflateRaw } from "node:zlib";
import { baseName, normalizeDrivePath, parentDrivePath } from "./paths";
import type { DriveEntry, StorageDriver } from "./types";

export type ZipOptions = {
  /** Tests only: ZIP64 structures for everything, to exercise them without 4 GB of data. */
  forceZip64?: boolean;
};

const U32_MAX = 0xffffffff;
/** An entry this big (or of unknown size) is written as ZIP64: leaves room for deflate's expansion. */
const ZIP64_ENTRY_THRESHOLD = 0xffff0000;

/** Extensions whose content is already compressed: stored as is. */
const STORED = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "mp4", "m4v", "mov", "mkv", "webm", "avi", "mp3",
  "m4a", "aac", "ogg", "flac", "opus", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst", "pdf", "docx", "xlsx",
  "pptx", "odt", "ods", "odp", "epub", "jar", "woff", "woff2", "apk",
]);

function shouldDeflate(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot < 0 || !STORED.has(name.slice(dot + 1).toLowerCase());
}

/** MS-DOS date and time (2-second resolution, 1980 and later). */
function dosDateTime(d: Date | null): { time: number; date: number } {
  const t = d && !Number.isNaN(d.getTime()) && d.getFullYear() >= 1980 ? d : new Date();
  return {
    time: (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1),
    date: ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate(),
  };
}

type Item = { name: string; entry: DriveEntry | null }; // entry null = an empty folder

type Done = {
  nameBytes: Buffer;
  method: 0 | 8;
  crc: number;
  csize: number;
  usize: number;
  offset: number;
  zip64: boolean;
  dos: { time: number; date: number };
  isDir: boolean;
};

const VERSION_MADE_BY = (3 << 8) | 45; // Unix, 4.5 (ZIP64 capable)

function localHeader(nameBytes: Buffer, method: number, zip64: boolean, dos: { time: number; date: number }): Buffer {
  const extra = zip64 ? 20 : 0;
  const b = Buffer.alloc(30 + nameBytes.length + extra);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(zip64 ? 45 : 20, 4);
  b.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8 names
  b.writeUInt16LE(method, 8);
  b.writeUInt16LE(dos.time, 10);
  b.writeUInt16LE(dos.date, 12);
  // CRC and sizes follow in the data descriptor
  b.writeUInt32LE(zip64 ? U32_MAX : 0, 18);
  b.writeUInt32LE(zip64 ? U32_MAX : 0, 22);
  b.writeUInt16LE(nameBytes.length, 26);
  b.writeUInt16LE(extra, 28);
  nameBytes.copy(b, 30);
  if (zip64) {
    b.writeUInt16LE(0x0001, 30 + nameBytes.length);
    b.writeUInt16LE(16, 32 + nameBytes.length);
    // two 8-byte sizes, zero until the descriptor
  }
  return b;
}

function dataDescriptor(d: Done): Buffer {
  if (d.zip64) {
    const b = Buffer.alloc(24);
    b.writeUInt32LE(0x08074b50, 0);
    b.writeUInt32LE(d.crc, 4);
    b.writeBigUInt64LE(BigInt(d.csize), 8);
    b.writeBigUInt64LE(BigInt(d.usize), 16);
    return b;
  }
  const b = Buffer.alloc(16);
  b.writeUInt32LE(0x08074b50, 0);
  b.writeUInt32LE(d.crc, 4);
  b.writeUInt32LE(d.csize, 8);
  b.writeUInt32LE(d.usize, 12);
  return b;
}

function centralHeader(d: Done): Buffer {
  const bigOffset = d.offset >= U32_MAX;
  const fields: bigint[] = [];
  if (d.zip64) fields.push(BigInt(d.usize), BigInt(d.csize));
  if (bigOffset) fields.push(BigInt(d.offset));
  const extra = fields.length ? 4 + 8 * fields.length : 0;
  const b = Buffer.alloc(46 + d.nameBytes.length + extra);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE(VERSION_MADE_BY, 4);
  b.writeUInt16LE(d.zip64 || bigOffset ? 45 : 20, 6);
  b.writeUInt16LE(0x0808, 8);
  b.writeUInt16LE(d.method, 10);
  b.writeUInt16LE(d.dos.time, 12);
  b.writeUInt16LE(d.dos.date, 14);
  b.writeUInt32LE(d.crc, 16);
  b.writeUInt32LE(d.zip64 ? U32_MAX : d.csize, 20);
  b.writeUInt32LE(d.zip64 ? U32_MAX : d.usize, 24);
  b.writeUInt16LE(d.nameBytes.length, 28);
  b.writeUInt16LE(extra, 30);
  // external attributes: Unix mode in the high half, DOS directory bit in the low one
  b.writeUInt32LE((((d.isDir ? 0o040755 : 0o100644) << 16) | (d.isDir ? 0x10 : 0)) >>> 0, 38);
  b.writeUInt32LE(bigOffset ? U32_MAX : d.offset, 42);
  d.nameBytes.copy(b, 46);
  if (extra) {
    let at = 46 + d.nameBytes.length;
    b.writeUInt16LE(0x0001, at);
    b.writeUInt16LE(8 * fields.length, at + 2);
    at += 4;
    for (const f of fields) {
      b.writeBigUInt64LE(f, at);
      at += 8;
    }
  }
  return b;
}

function endRecords(count: number, cdOffset: number, cdSize: number, force: boolean): Buffer {
  const z64 = force || count >= 0xffff || cdOffset >= U32_MAX || cdSize >= U32_MAX;
  const parts: Buffer[] = [];
  if (z64) {
    const rec = Buffer.alloc(56);
    rec.writeUInt32LE(0x06064b50, 0);
    rec.writeBigUInt64LE(BigInt(44), 4);
    rec.writeUInt16LE(VERSION_MADE_BY, 12);
    rec.writeUInt16LE(45, 14);
    rec.writeBigUInt64LE(BigInt(count), 24);
    rec.writeBigUInt64LE(BigInt(count), 32);
    rec.writeBigUInt64LE(BigInt(cdSize), 40);
    rec.writeBigUInt64LE(BigInt(cdOffset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeBigUInt64LE(BigInt(cdOffset + cdSize), 8);
    loc.writeUInt32LE(1, 16);
    parts.push(rec, loc);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(z64 ? 0xffff : count, 8);
  end.writeUInt16LE(z64 ? 0xffff : count, 10);
  end.writeUInt32LE(z64 ? U32_MAX : cdSize, 12);
  end.writeUInt32LE(z64 ? U32_MAX : cdOffset, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

/** Drops duplicates and paths inside another selected folder; returns normalized paths. */
function topLevel(paths: string[]): string[] {
  const norm = [...new Set(paths.map(normalizeDrivePath))].sort();
  return norm.filter((p, i) => !norm.slice(0, i).some((q) => q === "" || p === q || p.startsWith(`${q}/`)));
}

/** Deepest folder that contains every parent: names in the zip are relative to it. */
function commonParent(paths: string[]): string {
  const parents = paths.map((p) => parentDrivePath(p).split("/").filter(Boolean));
  const first = parents[0] ?? [];
  let n = first.length;
  for (const p of parents) {
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n).join("/");
}

async function* collect(driver: StorageDriver, paths: string[]): AsyncGenerator<Item> {
  const tops = topLevel(paths);
  const cut = commonParent(tops);
  const rel = (p: string) => (cut ? p.slice(cut.length + 1) : p);

  async function* visit(p: string): AsyncGenerator<Item> {
    const st = await driver.stat(p);
    if (!st) throw new Error("not found");
    if (st.type === "file") {
      yield { name: rel(p), entry: st };
      return;
    }
    const children = await driver.list(p);
    if (children.length === 0) yield { name: rel(p) + "/", entry: null };
    for (const c of children) {
      if (c.type === "file") yield { name: rel(c.path), entry: c };
      else yield* visit(c.path);
    }
  }
  for (const p of tops) yield* visit(p);
}

/**
 * A streamed ZIP (store or deflate, ZIP64 for > 4 GB) of `paths` (files and folders, recursive),
 * names relative to their common parent. Built on the fly: nothing is buffered to disk.
 * A path that disappears while the zip is being produced makes the stream fail (the download breaks:
 * a zip that silently misses a file would be worse).
 */
export function zipStream(driver: StorageDriver, paths: string[], opts: ZipOptions = {}): Readable {
  return Readable.from(generate(driver, paths, opts), { objectMode: false });
}

async function* generate(driver: StorageDriver, paths: string[], opts: ZipOptions): AsyncGenerator<Buffer> {
  const done: Done[] = [];
  let offset = 0;
  const out = (b: Buffer) => {
    offset += b.length;
    return b;
  };

  for await (const item of collect(driver, paths)) {
    const isDir = item.entry === null;
    const nameBytes = Buffer.from(item.name, "utf8");
    const size = item.entry?.size ?? (isDir ? 0 : null);
    const zip64 = !isDir && (opts.forceZip64 === true || size === null || size >= ZIP64_ENTRY_THRESHOLD);
    const method: 0 | 8 = !isDir && shouldDeflate(baseName(item.name)) ? 8 : 0;
    const dos = dosDateTime(item.entry?.modifiedAt ?? null);
    const rec: Done = { nameBytes, method, crc: 0, csize: 0, usize: 0, offset, zip64, dos, isDir };

    yield out(localHeader(nameBytes, method, zip64, dos));
    if (!isDir) {
      let crc = 0;
      let usize = 0;
      let csize = 0;
      const source = await driver.read(item.entry!.path);
      if (method === 0) {
        for await (const chunk of source as AsyncIterable<Buffer>) {
          crc = crc32(chunk, crc);
          usize += chunk.length;
          csize += chunk.length;
          yield out(chunk);
        }
      } else {
        const tap = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            crc = crc32(chunk, crc);
            usize += chunk.length;
            cb(null, chunk);
          },
        });
        const deflate = createDeflateRaw({ level: 6 });
        pipeline(source, tap, deflate, () => undefined); // an error destroys `deflate`, which the loop below sees
        for await (const chunk of deflate as AsyncIterable<Buffer>) {
          csize += chunk.length;
          yield out(chunk);
        }
      }
      if (!zip64 && (usize > U32_MAX || csize > U32_MAX)) {
        throw new Error("file grew while zipping: ZIP64 needed");
      }
      rec.crc = crc;
      rec.usize = usize;
      rec.csize = csize;
    }
    yield out(dataDescriptor(rec));
    done.push(rec);
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const d of done) {
    const h = centralHeader(d);
    cdSize += h.length;
    yield out(h);
  }
  yield out(endRecords(done.length, cdOffset, cdSize, opts.forceZip64 === true));
}
