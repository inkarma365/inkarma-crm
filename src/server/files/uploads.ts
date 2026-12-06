// Chunked uploads (docs/domini-servizi/DESIGN-FILE.md §4): the browser sends a file in 8 MB pieces,
// each piece is a separate short request (nginx and the Next proxy buffer a request body, so one
// request per file would not do for big files and a dropped connection would lose everything).
// Pieces go to a sparse temporary file under ${DATA_DIR}/tmp/uploads and, when all are in,
// the file is copied to the storage with `driver.write`. Sessions live in memory (a single pm2
// process) and expire after 24 hours. Agent F1.
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { UserError } from "@/server/errors";
import { freeName } from "./drive";
import { DriveNotFoundError, joinDrivePath, normalizeDrivePath, sanitizeEntryName } from "./paths";
import { getDriver } from "./storage";
import type { StorageId } from "./types";

/** Size of a piece: below the 10 MB the Next proxy buffers per request and any nginx default-ish limit. */
export const UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024;
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_MB = 4096;
/** Disk space that must stay free on top of what an upload needs. */
const DISK_MARGIN = 64 * 1024 * 1024;
const MAX_SESSIONS_PER_USER = 50;

/** A completed-too-early upload: `missing` lists the piece numbers still to send. */
export class UploadIncompleteError extends UserError {
  constructor(readonly missing: number[]) {
    super(`Mancano ${missing.length} ${missing.length === 1 ? "pezzo" : "pezzi"} del file: riprova a caricarlo`);
    this.name = "UploadIncompleteError";
  }
}

/** The upload does not exist (expired, cancelled, server restarted) or belongs to someone else. */
export class UploadNotFoundError extends UserError {
  constructor() {
    super("Caricamento scaduto o non trovato: ricomincia");
    this.name = "UploadNotFoundError";
  }
}

type Session = {
  id: string;
  userId: string;
  storage: StorageId;
  dir: string;
  name: string;
  size: number;
  totalChunks: number;
  file: string;
  received: Set<number>;
  inflight: Set<number>;
  receivedBytes: number;
  createdAt: number;
  completing: boolean;
};

// Next bundles routes separately: the map must be shared by all of them
const g = globalThis as unknown as { __driveUploads?: Map<string, Session> };
const sessions = (): Map<string, Session> => (g.__driveUploads ??= new Map());
/** `storage\0path` of the files completeUpload is writing right now (see there). */
const writingNames = new Set<string>();

export function maxUploadBytes(): number {
  const raw = Number(process.env.FILES_MAX_UPLOAD_MB);
  const mb = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_MB;
  return Math.floor(mb * 1024 * 1024);
}

export function uploadsTmpDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "tmp", "uploads");
}

function pieceSize(s: Session, index: number): number {
  return index < s.totalChunks - 1 ? UPLOAD_CHUNK_SIZE : s.size - index * UPLOAD_CHUNK_SIZE;
}

function sessionOf(id: string, userId: string): Session {
  const s = sessions().get(id);
  // someone else's upload looks like a missing one
  if (!s || s.userId !== userId) throw new UploadNotFoundError();
  return s;
}

/** Size of the piece `index` of the upload, to compare with a declared Content-Length before reading. */
export function expectedPieceSize(uploadId: string, userId: string, index: number): number {
  const s = sessionOf(uploadId, userId);
  if (!Number.isInteger(index) || index < 0 || index >= s.totalChunks) throw new UserError("Numero del pezzo non valido");
  return pieceSize(s, index);
}

export type CreateUploadInput = { storage: StorageId; dir: string; name: string; size: number };

/** Starts an upload after checking the storage, the folder, the size limit and the free disk space. */
export async function createUpload(
  input: CreateUploadInput,
  userId: string,
): Promise<{ uploadId: string; chunkSize: number; totalChunks: number; name: string }> {
  const driver = getDriver(input.storage);
  const dir = normalizeDrivePath(input.dir);
  const name = sanitizeEntryName(input.name);
  const size = input.size;
  if (!Number.isSafeInteger(size) || size < 0) throw new UserError("Dimensione del file non valida");
  const max = maxUploadBytes();
  if (size > max) {
    throw new UserError(`Il file supera il limite di ${Math.floor(max / (1024 * 1024)).toLocaleString("it-IT")} MB`);
  }
  const mine = [...sessions().values()].filter((s) => s.userId === userId).length;
  if (mine >= MAX_SESSIONS_PER_USER) throw new UserError("Troppi caricamenti in corso: attendi che finiscano");
  const folder = await driver.stat(dir);
  if (!folder) throw new DriveNotFoundError("La cartella di destinazione non esiste");
  if (folder.type !== "dir") throw new UserError("La destinazione non è una cartella");

  const tmpDir = uploadsTmpDir();
  await mkdir(/*turbopackIgnore: true*/ tmpDir, { recursive: true });
  // the temporary file lives on this disk, and the final copy too when the storage is the local one
  const pending = [...sessions().values()].reduce((sum, s) => sum + (s.size - s.receivedBytes), 0);
  const needed = size * (input.storage === "locale" ? 2 : 1) + pending + DISK_MARGIN;
  const fs = await statfs(/*turbopackIgnore: true*/ tmpDir);
  if (fs.bavail * fs.bsize < needed) throw new UserError("Spazio insufficiente sul disco del server per questo file");

  const id = randomUUID();
  const file = path.join(/*turbopackIgnore: true*/ tmpDir, id);
  await writeFile(/*turbopackIgnore: true*/ file, "", { flag: "wx" });
  const totalChunks = Math.ceil(size / UPLOAD_CHUNK_SIZE);
  sessions().set(id, {
    id,
    userId,
    storage: input.storage,
    dir,
    name,
    size,
    totalChunks,
    file,
    received: new Set(),
    inflight: new Set(),
    receivedBytes: 0,
    createdAt: Date.now(),
    completing: false,
  });
  return { uploadId: id, chunkSize: UPLOAD_CHUNK_SIZE, totalChunks, name };
}

/**
 * Stores piece `index` (any order, a piece can be sent again). The body must have exactly the
 * expected length: a truncated or oversized piece is refused and not counted.
 */
export async function receiveChunk(
  uploadId: string,
  userId: string,
  index: number,
  body: ReadableStream<Uint8Array> | Readable | null,
): Promise<{ received: number; total: number }> {
  const s = sessionOf(uploadId, userId);
  if (s.completing) throw new UserError("Il caricamento è già in fase di completamento");
  const expected = expectedPieceSize(uploadId, userId, index);
  if (s.inflight.has(index)) throw new UserError("Questo pezzo è già in arrivo");
  if (!body) throw new UserError("Pezzo vuoto");
  s.inflight.add(index);
  let count = 0;
  let ok = false;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      count += chunk.length;
      if (count > expected) cb(new UserError("Il pezzo è più grande del previsto"));
      else cb(null, chunk);
    },
  });
  try {
    const source = body instanceof Readable ? body : Readable.fromWeb(body as NodeWebStream<Uint8Array>);
    await pipeline(
      source,
      limiter,
      createWriteStream(/*turbopackIgnore: true*/ s.file, { flags: "r+", start: index * UPLOAD_CHUNK_SIZE }),
    );
    if (count !== expected) throw new UserError("Pezzo incompleto: riprova");
    ok = true;
    if (!s.received.has(index)) {
      s.received.add(index);
      s.receivedBytes += expected;
    }
    return { received: s.received.size, total: s.totalChunks };
  } catch (e) {
    if (e instanceof UserError) throw e;
    if ((e as NodeJS.ErrnoException)?.code === "ENOSPC") throw new UserError("Spazio esaurito sul disco del server");
    throw new UserError("Pezzo non ricevuto: riprova");
  } finally {
    s.inflight.delete(index);
    // a failed re-send may have partly overwritten a piece received before: it must come again
    if (!ok && s.received.delete(index)) s.receivedBytes -= expected;
  }
}

/** Assembles the upload into the storage under a free name; returns the final path. */
export async function completeUpload(uploadId: string, userId: string): Promise<{ path: string; name: string }> {
  const s = sessionOf(uploadId, userId);
  if (s.completing) throw new UserError("Il caricamento è già in fase di completamento");
  const missing: number[] = [];
  for (let i = 0; i < s.totalChunks; i++) if (!s.received.has(i)) missing.push(i);
  if (missing.length) throw new UploadIncompleteError(missing);
  if (s.inflight.size) throw new UserError("Alcuni pezzi sono ancora in arrivo");
  const onDisk = await stat(/*turbopackIgnore: true*/ s.file).catch(() => null);
  if (!onDisk || onDisk.size !== s.size) {
    throw new UserError("Il file ricevuto non ha la dimensione attesa: ricomincia il caricamento");
  }
  s.completing = true;
  try {
    const driver = getDriver(s.storage);
    const dir = await driver.stat(s.dir);
    if (dir?.type !== "dir") throw new DriveNotFoundError("La cartella di destinazione non esiste più");
    // Two uploads completing into the same folder could both find the same free name before either
    // writes it (and the local driver's rename overwrites): names being written are reserved here.
    const key = (p: string) => `${s.storage}\u0000${p}`;
    // The check and the reservation run without an await in between (freeName itself awaits, so
    // another completion may have reserved the same name meanwhile: then look again).
    let name: string;
    let final: string;
    for (;;) {
      name = await freeName(driver, s.dir, s.name, (p) => writingNames.has(key(p)));
      final = joinDrivePath(s.dir, name);
      if (!writingNames.has(key(final))) break;
    }
    writingNames.add(key(final));
    try {
      await driver.write(final, createReadStream(/*turbopackIgnore: true*/ s.file), s.size);
    } catch (e) {
      // the name was free and reserved by us, so whatever is there now is our half-written copy
      await driver.remove(final).catch(() => undefined);
      throw e;
    } finally {
      writingNames.delete(key(final));
    }
    await rm(/*turbopackIgnore: true*/ s.file, { force: true });
    sessions().delete(s.id);
    return { path: final, name };
  } finally {
    s.completing = false;
  }
}

/** Cancels an upload and removes its temporary file (no error when it is already gone). */
export async function cancelUpload(uploadId: string, userId: string): Promise<void> {
  const s = sessions().get(uploadId);
  if (!s) return;
  if (s.userId !== userId) throw new UploadNotFoundError();
  if (s.completing) throw new UserError("Il caricamento è in fase di completamento");
  sessions().delete(uploadId);
  await rm(/*turbopackIgnore: true*/ s.file, { force: true });
}

/**
 * Removes the sessions older than 24 hours with their temporary files, and the files in the
 * temporary folder that no session owns and are older than that (left by a restart).
 * Called by the share maintenance every 15 minutes. Returns how many were removed.
 */
export async function cleanupTempUploads(now: Date = new Date()): Promise<number> {
  let removed = 0;
  const limit = now.getTime() - UPLOAD_SESSION_TTL_MS;
  for (const s of [...sessions().values()]) {
    if (s.createdAt > limit || s.completing) continue;
    sessions().delete(s.id);
    await rm(/*turbopackIgnore: true*/ s.file, { force: true });
    removed++;
  }
  const tmpDir = uploadsTmpDir();
  let names: string[];
  try {
    names = await readdir(/*turbopackIgnore: true*/ tmpDir);
  } catch {
    return removed;
  }
  const owned = new Set([...sessions().values()].map((s) => s.id));
  for (const name of names) {
    if (owned.has(name)) continue;
    const file = path.join(/*turbopackIgnore: true*/ tmpDir, name);
    const st = await stat(/*turbopackIgnore: true*/ file).catch(() => null);
    if (st && st.mtimeMs < limit) {
      await rm(/*turbopackIgnore: true*/ file, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}
