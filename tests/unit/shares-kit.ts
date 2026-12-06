// Shared test kit of the shares-*.test.ts files: an in-memory StorageDriver, stand-ins for the
// storage registry and the zip writer (so these tests do not depend on F1's drivers), and small
// DB helpers. Not a test file itself (no `.test.ts`): vitest does not run it.
import { Readable } from "node:stream";
import type { Db } from "@/db/client";
import { customer, user } from "@/db/schema";
import { UserError } from "@/server/errors";
import type { ByteRange, DriveEntry, StorageDriver, StorageId } from "@/server/files/types";

export class DriveNotFoundError extends UserError {
  constructor(message = "File o cartella non trovati") {
    super(message);
    this.name = "DriveNotFoundError";
  }
}

/** Same contract as F1's normalizeDrivePath: "a//b/./c/" → "a/b/c", ".." and odd characters refused. */
export function normalizeDrivePath(raw: string): string {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f\\]/.test(raw)) throw new UserError("Percorso non valido");
  const out: string[] = [];
  for (const seg of raw.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") throw new UserError("Percorso non valido");
    out.push(seg);
  }
  return out.join("/");
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export class MemoryDriver implements StorageDriver {
  readonly label: string;
  files = new Map<string, Buffer>();
  dirs = new Set<string>([""]);
  /** Every `read` call (path + range), to check what was really opened. */
  reads: { path: string; range?: ByteRange }[] = [];
  removed: string[] = [];
  failRemove = false;
  failList = false;

  constructor(readonly id: StorageId) {
    this.label = id;
  }

  put(path: string, content: string | Buffer): this {
    this.mkdirSync(parentOf(path));
    this.files.set(path, Buffer.isBuffer(content) ? content : Buffer.from(content));
    return this;
  }

  private mkdirSync(path: string) {
    let acc = "";
    for (const seg of path.split("/").filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg;
      this.dirs.add(acc);
    }
  }

  private isDir(path: string): boolean {
    if (this.dirs.has(path)) return true;
    return [...this.files.keys()].some((f) => f.startsWith(path + "/"));
  }

  private entry(path: string, type: "file" | "dir"): DriveEntry {
    return {
      name: baseName(path),
      path,
      type,
      size: type === "file" ? this.files.get(path)!.length : null,
      modifiedAt: new Date(0),
      mime: type === "file" ? "application/octet-stream" : null,
    };
  }

  async check() {
    return { ok: true as const };
  }

  async list(path: string): Promise<DriveEntry[]> {
    if (this.failList) throw new Error("archivio non raggiungibile");
    if (path !== "" && !this.isDir(path)) throw new DriveNotFoundError();
    const prefix = path ? path + "/" : "";
    const out = new Map<string, DriveEntry>();
    for (const f of this.files.keys()) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const first = rest.split("/")[0];
      const child = prefix + first;
      out.set(child, this.entry(child, rest.includes("/") ? "dir" : "file"));
    }
    for (const d of this.dirs) {
      if (d !== "" && d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) out.set(d, out.get(d) ?? this.entry(d, "dir"));
    }
    return [...out.values()];
  }

  async stat(path: string): Promise<DriveEntry | null> {
    if (this.files.has(path)) return this.entry(path, "file");
    if (this.isDir(path)) return this.entry(path, "dir");
    return null;
  }

  async read(path: string, range?: ByteRange): Promise<Readable> {
    this.reads.push({ path, range });
    const buf = this.files.get(path);
    if (!buf) throw new DriveNotFoundError();
    return Readable.from([range ? buf.subarray(range.start, range.end + 1) : buf]);
  }

  async write(path: string, body: Readable): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of body) chunks.push(Buffer.from(c));
    this.put(path, Buffer.concat(chunks));
  }

  async mkdir(path: string): Promise<void> {
    this.mkdirSync(path);
  }

  async move(from: string, to: string): Promise<void> {
    const buf = this.files.get(from);
    if (!buf) throw new DriveNotFoundError();
    this.files.delete(from);
    this.put(to, buf);
  }

  async remove(path: string): Promise<void> {
    if (this.failRemove) throw new Error("archivio non raggiungibile");
    this.removed.push(path);
    this.files.delete(path);
    for (const f of [...this.files.keys()]) if (f.startsWith(path + "/")) this.files.delete(f);
    for (const d of [...this.dirs]) if (d === path || d.startsWith(path + "/")) this.dirs.delete(d);
  }

  async *walk(path: string): AsyncIterable<DriveEntry> {
    if (this.files.has(path)) {
      yield this.entry(path, "file");
      return;
    }
    for (const f of [...this.files.keys()].sort()) if (f.startsWith(path + "/")) yield this.entry(f, "file");
  }

  async space() {
    return { usedBytes: null, freeBytes: null };
  }
}

/** The two drivers every test works on (`locale` and `hetzner`), reset by `resetKit()`. */
export const kit = { locale: new MemoryDriver("locale"), hetzner: new MemoryDriver("hetzner") };

export function resetKit(): void {
  kit.locale = new MemoryDriver("locale");
  kit.hetzner = new MemoryDriver("hetzner");
}

/** Factory for `vi.mock("@/server/files/storage", …)`. */
export function storageMock() {
  return {
    DriveNotFoundError,
    normalizeDrivePath,
    getDriver: (id: StorageId) => {
      if (id === "locale") return kit.locale;
      if (id === "hetzner") return kit.hetzner;
      throw new UserError("Archivio non valido");
    },
  };
}

/** Factory for `vi.mock("@/server/files/zip", …)`: the "zip" is the list of its entry paths. */
export function zipMock() {
  return {
    zipStream: (driver: StorageDriver, paths: string[]) => {
      void driver;
      return Readable.from([Buffer.from(`ZIP:${paths.join("|")}`)]);
    },
  };
}

export function addUser(db: Db, id: string, name: string): void {
  db.insert(user).values({ id, name, email: `${id}@example.test` }).run();
}

export function addCustomer(db: Db, id: string, name: string): void {
  db.insert(customer).values({ id, kind: "privato", name, createdAt: new Date() }).run();
}

export const TEST_SECRETS_KEY = Buffer.alloc(32, 9).toString("base64");

/** The token of a share URL (`…/t/<token>`). */
export const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
