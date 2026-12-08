// Contract of the file module (docs/domini-servizi/DESIGN-FILE.md §4). Owned by the orchestrator:
// F1 implements the drivers, F2 the shares, F3 the UI. Change only with the orchestrator.
import type { Readable } from "node:stream";
import type { StorageId } from "@/db/schema";
import type { Locale } from "@/i18n/locales";

export type { StorageId };

export const STORAGE_LABELS: Record<StorageId, string> = {
  locale: "Disco del server",
  hetzner: "Hetzner Storage Box",
};

/** A file or folder. `path`: normalized relative POSIX path ("" = root, never "/" or ".."). */
export type DriveEntry = {
  name: string;
  path: string;
  type: "file" | "dir";
  /** Bytes (files); null for folders or when unknown. */
  size: number | null;
  modifiedAt: Date | null;
  /** Guessed from the extension (files); null for folders. */
  mime: string | null;
};

export type ByteRange = { start: number; end: number }; // inclusive, like HTTP Range

export type SpaceInfo = { usedBytes: number | null; freeBytes: number | null };

/**
 * One storage. Every path argument is a normalized relative path (normalizeDrivePath): drivers
 * re-check it and never touch anything outside their root. Errors meant for the user are
 * UserError (Italian); "not found" is DriveNotFoundError.
 */
export interface StorageDriver {
  readonly id: StorageId;
  readonly label: string;
  /** Cheap reachability check for the UI ("Hetzner non raggiungibile: …"); `error` is in `locale` (Italian by default). */
  check(locale?: Locale): Promise<{ ok: true } | { ok: false; error: string }>;
  list(path: string): Promise<DriveEntry[]>;
  stat(path: string): Promise<DriveEntry | null>;
  read(path: string, range?: ByteRange): Promise<Readable>;
  /**
   * Creates or replaces a file; parent folders must exist (mkdir first). With `exclusive` nothing is
   * ever replaced: an existing target fails with DriveExistsError (atomically on the local disk,
   * `If-None-Match: *` plus a prior check on WebDAV).
   */
  write(path: string, body: Readable, size?: number, opts?: { exclusive?: boolean }): Promise<void>;
  /** Recursive; no error if it exists. With `exclusive`: not recursive, DriveExistsError if it exists, DriveNotFoundError if the parent is missing. */
  mkdir(path: string, opts?: { exclusive?: boolean }): Promise<void>;
  /** Rename / move; fails with DriveExistsError (a UserError) if `to` exists. */
  move(from: string, to: string): Promise<void>;
  /** File or folder (recursive); no error if missing. */
  remove(path: string): Promise<void>;
  /** Every file under a folder (recursive), for zips; a file path yields itself. */
  walk(path: string): AsyncIterable<DriveEntry>;
  space(): Promise<SpaceInfo>;
}
