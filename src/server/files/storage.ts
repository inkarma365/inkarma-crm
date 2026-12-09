import fileMessages from "@/i18n/messages/server-files";
import { userError } from "@/server/errors";
// Storage registry (docs/domini-servizi/DESIGN-FILE.md §4): configuration and the per-process cache
// of the two drivers. Path rules live in paths.ts (re-exported here: the contract names this file).
// Agent F1.
import path from "node:path";
import { STORAGE_LABELS, type StorageDriver, type StorageId } from "./types";
import { LocalDriver } from "./local-driver";
import { WebDavDriver } from "./webdav-driver";

export { DriveNotFoundError, normalizeDrivePath, sanitizeEntryName, joinDrivePath, parentDrivePath, baseName, parseStorageIdParam } from "./paths";

type HetznerConfig = { url: string; user: string; pass: string; root: string };

/** Reads the Hetzner variables (never logged); null unless URL, user and password are all there. */
function hetznerConfig(): HetznerConfig | null {
  const url = process.env.HETZNER_WEBDAV_URL?.trim() ?? "";
  const user = process.env.HETZNER_WEBDAV_USER?.trim() ?? "";
  const pass = process.env.HETZNER_WEBDAV_PASS ?? "";
  if (!url || !user || !pass) return null;
  return { url, user, pass, root: process.env.HETZNER_WEBDAV_ROOT?.trim() ?? "" };
}

/** `${DATA_DIR}/files` unless FILES_LOCAL_ROOT says otherwise. */
export function localRoot(): string {
  const custom = process.env.FILES_LOCAL_ROOT?.trim();
  if (custom) return path.resolve(/*turbopackIgnore: true*/ custom);
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "files");
}

/** Storages with their configuration state (Hetzner needs the HETZNER_WEBDAV_* variables). */
export function configuredStorages(): { id: StorageId; label: string; configured: boolean }[] {
  return [
    { id: "locale", label: STORAGE_LABELS.locale, configured: true },
    { id: "hetzner", label: STORAGE_LABELS.hetzner, configured: hetznerConfig() !== null },
  ];
}

// Next bundles each route separately: a module-level cache would give every route its own drivers
const g = globalThis as unknown as { __driveDrivers?: Map<StorageId, { key: string; driver: StorageDriver }> };

/** The driver of a configured storage (UserError if not configured); one per process and configuration. */
export function getDriver(id: StorageId): StorageDriver {
  const cache = (g.__driveDrivers ??= new Map());
  if (id === "locale") {
    const root = localRoot();
    const hit = cache.get(id);
    if (hit?.key === root) return hit.driver;
    const driver = new LocalDriver(root);
    cache.set(id, { key: root, driver });
    return driver;
  }
  if (id === "hetzner") {
    const cfg = hetznerConfig();
    if (!cfg) throw userError(fileMessages, "message1");
    // the key lives only in memory: it is compared, never shown
    const key = JSON.stringify(cfg);
    const hit = cache.get(id);
    if (hit?.key === key) return hit.driver;
    const driver = new WebDavDriver(cfg);
    cache.set(id, { key, driver });
    return driver;
  }
  throw userError(fileMessages, "message2");
}
