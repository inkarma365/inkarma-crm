import fileMessages from "@/i18n/messages/server-files";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import { ref } from "@/i18n/ref";
import { UserError, userError } from "@/server/errors";
// Storage on a folder of the server's disk. Every path is resolved and checked to stay inside the
// root, also after realpath (a symbolic link cannot lead out). Agent F1.
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { link, lstat, mkdir, readdir, realpath, rename, rm, statfs, unlink } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { baseName, DriveExistsError, DriveNotFoundError, guessMime, normalizeDrivePath } from "./paths";
import type { ByteRange, DriveEntry, SpaceInfo, StorageDriver } from "./types";

/** Prefix of the half-written files: hidden from listings, removed on failure. */
const TMP_PREFIX = ".crm-tmp-";

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) &&!path.isAbsolute(rel));
}

function code(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException | undefined)?.code;
}

export class LocalDriver implements StorageDriver {
  readonly id = "locale" as const;
  readonly label = "Disco del server";
  private realRoot: string | null = null;

  constructor(private readonly root: string) {}

  /** The real (symlink-free) root; created on first use. */
  private async rootDir(): Promise<string> {
    if (this.realRoot) return this.realRoot;
    await mkdir(/*turbopackIgnore: true*/ this.root, { recursive: true });
    this.realRoot = await realpath(/*turbopackIgnore: true*/ this.root);
    return this.realRoot;
  }

  /**
   * Absolute path of `p` inside the root. The deepest existing ancestor (the entry itself when it
   * exists) is resolved with realpath and must stay inside the real root; a symbolic link, even a
   * dangling one, that leads outside is refused. Never follows anything the check did not see.
   * `noFollowLeaf`: the entry itself is operated on without following it if it is a link.
   */
  private async resolve(p: string, noFollowLeaf = false): Promise<string> {
    const norm = normalizeDrivePath(p);
    const root = await this.rootDir();
    const abs = norm ? path.join(/*turbopackIgnore: true*/ root, ...norm.split("/")) : root;
    if (!isInside(root, abs)) throw userError(fileMessages, "message8");
    let cur = abs;
    for (;;) {
      let exists = true;
      try {
        await lstat(/*turbopackIgnore: true*/ cur);
      } catch (e) {
        if (code(e) !== "ENOENT" && code(e) !== "ENOTDIR") throw e;
        exists = false;
      }
      if (exists && noFollowLeaf && cur === abs && (await lstat(/*turbopackIgnore: true*/ cur)).isSymbolicLink()) {
        // the link itself is the target (stat, remove, rename): only the folder holding it must be inside
        const up = path.dirname(cur);
        if (up === cur || !isInside(root, up)) break;
        cur = up;
        continue;
      }
      if (exists) {
        let real: string;
        try {
          real = await realpath(/*turbopackIgnore: true*/ cur);
        } catch {
          // a dangling link: where it points is unknown, so it is not trusted
          throw userError(fileMessages, "message8");
        }
        if (!isInside(root, real)) throw userError(fileMessages, "message8");
        break;
      }
      const up = path.dirname(cur);
      if (up === cur || !isInside(root, up)) break;
      cur = up;
    }
    return abs;
  }

  private entryOf(p: string, st: { isDirectory(): boolean; size: number; mtime: Date }): DriveEntry {
    const dir = st.isDirectory();
    const name = baseName(p);
    return {
      name,
      path: p,
      type: dir ? "dir" : "file",
      size: dir ? null : st.size,
      modifiedAt: st.mtime,
      mime: dir ? null : guessMime(name),
    };
  }

  async check(locale: Locale = "it"): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.rootDir();
      await statfs(/*turbopackIgnore: true*/ this.root);
      return { ok: true };
    } catch {
      return { ok: false, error: tFor(fileMessages, locale)("localUnavailable") };
    }
  }

  async stat(p: string): Promise<DriveEntry | null> {
    const norm = normalizeDrivePath(p);
    const abs = await this.resolve(norm, true);
    try {
      const st = await lstat(/*turbopackIgnore: true*/ abs);
      // links are not followed: they do not exist for the CRM
      if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) return null;
      return this.entryOf(norm, st);
    } catch (e) {
      if (code(e) === "ENOENT" || code(e) === "ENOTDIR") return null;
      throw e;
    }
  }

  async list(p: string): Promise<DriveEntry[]> {
    const norm = normalizeDrivePath(p);
    const abs = await this.resolve(norm);
    let names: string[];
    try {
      names = await readdir(/*turbopackIgnore: true*/ abs);
    } catch (e) {
      if (code(e) === "ENOENT") throw new DriveNotFoundError();
      if (code(e) === "ENOTDIR") throw userError(fileMessages, "message29");
      throw e;
    }
    const out: DriveEntry[] = [];
    for (const name of names) {
      if (name.startsWith(TMP_PREFIX)) continue;
      const childPath = norm ? `${norm}/${name}` : name;
      try {
        const st = await lstat(/*turbopackIgnore: true*/ path.join(abs, name));
        if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) continue;
        out.push(this.entryOf(childPath, st));
      } catch (e) {
        if (code(e) !== "ENOENT") throw e; // removed while listing
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "it"));
  }

  async read(p: string, range?: ByteRange): Promise<Readable> {
    const norm = normalizeDrivePath(p);
    const st = await this.stat(norm);
    if (!st || st.type !== "file") throw new DriveNotFoundError();
    const abs = await this.resolve(norm);
    if (range && (range.start < 0 || range.end < range.start || range.start >= (st.size ?? 0))) {
      throw userError(fileMessages, "message28");
    }
    return createReadStream(/*turbopackIgnore: true*/ abs, range ? { start: range.start, end: range.end } : undefined);
  }

  async write(p: string, body: Readable, size?: number, opts: { exclusive?: boolean } = {}): Promise<void> {
    const norm = normalizeDrivePath(p);
    if (!norm) throw userError(fileMessages, "message8");
    const abs = await this.resolve(norm);
    const existing = await this.stat(norm);
    if (existing?.type === "dir") throw new DriveExistsError(fileMessages.it.message60, ref(fileMessages, "message60"));
    if (opts.exclusive && existing) {
      body.destroy();
      throw new DriveExistsError();
    }
    const parent = await this.stat(norm.includes("/") ? norm.slice(0, norm.lastIndexOf("/")) : "");
    if (!parent || parent.type !== "dir") {
      body.destroy();
      throw userError(fileMessages, "message24");
    }
    // write beside the target and rename: a reader never sees half a file, a failure leaves nothing
    const tmp = path.join(/*turbopackIgnore: true*/ path.dirname(abs), `${TMP_PREFIX}${randomBytes(8).toString("hex")}`);
    let written = 0;
    body.on("data", (c: Buffer) => {
      written += c.length;
    });
    try {
      await pipeline(body, createWriteStream(/*turbopackIgnore: true*/ tmp, { flags: "wx" }));
      if (size !== undefined && written !== size) throw userError(fileMessages, "message30");
      if (opts.exclusive) await this.linkExclusive(tmp, abs);
      else await rename(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ abs);
    } catch (e) {
      await unlink(/*turbopackIgnore: true*/ tmp).catch(() => undefined);
      if (code(e) === "ENOSPC") throw userError(fileMessages, "message50");
      throw e;
    } finally {
      // exclusive: the temporary name is a second link to the finished file
      if (opts.exclusive) await unlink(/*turbopackIgnore: true*/ tmp).catch(() => undefined);
    }
  }

  /**
   * Puts the file `from` at `to` without ever replacing anything: link(2) fails with EEXIST if
   * `to` exists (a link too), atomically. Where hard links are unavailable it falls back to a check
   * followed by rename (a small race window). The caller removes `from` afterwards.
   */
  private async linkExclusive(from: string, to: string): Promise<void> {
    try {
      await link(/*turbopackIgnore: true*/ from, /*turbopackIgnore: true*/ to);
    } catch (e) {
      if (code(e) === "EEXIST") throw new DriveExistsError();
      if (code(e) === "EPERM" || code(e) === "ENOTSUP" || code(e) === "EOPNOTSUPP" || code(e) === "EXDEV" || code(e) === "EMLINK") {
        if (await this.statRaw(to)) throw new DriveExistsError();
        await rename(/*turbopackIgnore: true*/ from, /*turbopackIgnore: true*/ to);
        return;
      }
      throw e;
    }
  }

  async mkdir(p: string, opts: { exclusive?: boolean } = {}): Promise<void> {
    const norm = normalizeDrivePath(p);
    const abs = await this.resolve(norm);
    try {
      await mkdir(/*turbopackIgnore: true*/ abs, { recursive: !opts.exclusive });
    } catch (e) {
      if (opts.exclusive) {
        if (code(e) === "EEXIST") throw new DriveExistsError();
        if (code(e) === "ENOENT" || code(e) === "ENOTDIR") throw new DriveNotFoundError(fileMessages.it.message24, ref(fileMessages, "message24"));
      }
      if (code(e) === "EEXIST" || code(e) === "ENOTDIR") throw userError(fileMessages, "message32");
      if (code(e) === "ENOSPC") throw userError(fileMessages, "message50");
      throw e;
    }
  }

  async move(from: string, to: string): Promise<void> {
    const f = normalizeDrivePath(from);
    const t = normalizeDrivePath(to);
    if (!f || !t) throw userError(fileMessages, "message33");
    if (t === f || t.startsWith(`${f}/`)) throw userError(fileMessages, "message34");
    const absFrom = await this.resolve(f, true);
    const absTo = await this.resolve(t, true);
    if (!(await this.stat(f))) throw new DriveNotFoundError();
    if (await this.statRaw(absTo)) throw new DriveExistsError();
    try {
      const src = await lstat(/*turbopackIgnore: true*/ absFrom);
      if (src.isFile()) {
        // a file is linked, not renamed: rename(2) would silently replace a file created meanwhile
        await this.linkExclusive(absFrom, absTo);
        await unlink(/*turbopackIgnore: true*/ absFrom);
      } else {
        // a folder cannot be hard-linked: renaming onto an EMPTY folder created in this instant still wins
        await rename(/*turbopackIgnore: true*/ absFrom, /*turbopackIgnore: true*/ absTo);
      }
    } catch (e) {
      if (e instanceof UserError) throw e;
      if (code(e) === "ENOENT") throw userError(fileMessages, "message24");
      if (code(e) === "ENOTEMPTY" || code(e) === "EEXIST") throw new DriveExistsError();
      throw e;
    }
  }

  /** True when anything (a link included) sits at the absolute path. */
  private async statRaw(abs: string): Promise<boolean> {
    try {
      await lstat(/*turbopackIgnore: true*/ abs);
      return true;
    } catch (e) {
      if (code(e) === "ENOENT" || code(e) === "ENOTDIR") return false;
      throw e;
    }
  }

  async remove(p: string): Promise<void> {
    const norm = normalizeDrivePath(p);
    if (!norm) throw userError(fileMessages, "message35");
    const abs = await this.resolve(norm, true);
    // rm does not follow links: a link inside the tree is removed, never its target
    await rm(/*turbopackIgnore: true*/ abs, { recursive: true, force: true });
  }

  async *walk(p: string): AsyncIterable<DriveEntry> {
    const norm = normalizeDrivePath(p);
    const st = await this.stat(norm);
    if (!st) return;
    if (st.type === "file") {
      yield st;
      return;
    }
    for (const e of await this.list(norm)) {
      if (e.type === "file") yield e;
      else yield* this.walk(e.path);
    }
  }

  async space(): Promise<SpaceInfo> {
    const root = await this.rootDir();
    const s = await statfs(/*turbopackIgnore: true*/ root);
    // the used figure is the whole disk's: the server's disk is shared with the database and the app
    return { usedBytes: (s.blocks - s.bfree) * s.bsize, freeBytes: s.bavail * s.bsize };
  }
}
