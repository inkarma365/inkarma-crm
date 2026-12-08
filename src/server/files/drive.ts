import fileMessages from "@/i18n/messages/server-files";
import { userError } from "@/server/errors";
// Actions of the file browser on a storage (called by F3's server actions, which check the session):
// every input is treated as untrusted. Agent F1.
import { baseName, DriveNotFoundError, driveNotFound, joinDrivePath, normalizeDrivePath, parentDrivePath, sanitizeEntryName } from "./paths";
import { getDriver } from "./storage";
import type { StorageDriver, StorageId } from "./types";

/** "nome.ext" → "nome (1).ext", "nome (2).ext"… the first that does not exist in `dir`. */
export async function freeName(
  driver: StorageDriver,
  dir: string,
  name: string,
  reserved: (path: string) => boolean = () => false,
): Promise<string> {
  const free = async (candidate: string) => {
    const p = joinDrivePath(dir, candidate);
    return !reserved(p) && !(await driver.stat(p));
  };
  const clean = sanitizeEntryName(name);
  if (await free(clean)) return clean;
  // a leading dot is not an extension (".htaccess")
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  for (let n = 1; n < 10_000; n++) {
    const candidate = sanitizeEntryName(`${stem} (${n})${ext}`);
    if (await free(candidate)) return candidate;
  }
  throw userError(fileMessages, "message55");
}

/** Normalized, deduplicated paths without those inside another selected folder. Refuses the root. */
function selection(paths: string[]): string[] {
  if (!Array.isArray(paths) || paths.length === 0) throw userError(fileMessages, "message56");
  if (paths.length > 5000) throw userError(fileMessages, "message57");
  const norm = [...new Set(paths.map(normalizeDrivePath))].sort();
  if (norm.includes("")) throw userError(fileMessages, "message58");
  return norm.filter((p, i) => !norm.slice(0, i).some((q) => p.startsWith(`${q}/`)));
}

async function requireDir(driver: StorageDriver, path: string, missing: "drive.folderMissing" | "drive.destinationMissing" = "drive.folderMissing"): Promise<void> {
  const st = await driver.stat(path);
  if (!st) throw driveNotFound(missing);
  if (st.type !== "dir") throw userError(fileMessages, "message29");
}

/** Creates `name` inside `parent`; returns its path. */
export async function makeDir(storage: StorageId, parent: string, name: string): Promise<string> {
  const driver = getDriver(storage);
  const dir = normalizeDrivePath(parent);
  const clean = sanitizeEntryName(name);
  await requireDir(driver, dir);
  const target = joinDrivePath(dir, clean);
  if (await driver.stat(target)) throw userError(fileMessages, "message25");
  await driver.mkdir(target);
  return target;
}

/** Renames in place; returns the new path. */
export async function renameEntry(storage: StorageId, path: string, newName: string): Promise<string> {
  const driver = getDriver(storage);
  const from = normalizeDrivePath(path);
  if (!from) throw userError(fileMessages, "message59");
  const clean = sanitizeEntryName(newName);
  if (clean === baseName(from)) return from;
  const to = joinDrivePath(parentDrivePath(from), clean);
  if (!(await driver.stat(from))) throw new DriveNotFoundError();
  if (await driver.stat(to)) throw userError(fileMessages, "message25");
  await driver.move(from, to);
  return to;
}

/**
 * Moves the entries into `destDir`, keeping their names. All checks run before the first move:
 * a folder cannot go inside itself and a name already present in the destination stops everything.
 * Returns the new paths.
 */
export async function moveEntries(storage: StorageId, paths: string[], destDir: string): Promise<string[]> {
  const driver = getDriver(storage);
  const dest = normalizeDrivePath(destDir);
  const items = selection(paths);
  await requireDir(driver, dest, "drive.destinationMissing");
  const plan: { from: string; to: string }[] = [];
  const clashes: string[] = [];
  for (const from of items) {
    if (dest === from || dest.startsWith(`${from}/`)) {
      throw userError(fileMessages, "message34");
    }
    if (parentDrivePath(from) === dest) continue; // already there
    const to = joinDrivePath(dest, baseName(from));
    if (!(await driver.stat(from))) throw driveNotFound("drive.entryGone", { name: baseName(from) });
    if (await driver.stat(to)) clashes.push(baseName(from));
    else plan.push({ from, to });
  }
  if (clashes.length) {
    const shown = clashes.slice(0, 5).map((c) => `«${c}»`).join(", ");
    throw userError(fileMessages, clashes.length > 5 ? "clashesMore" : "clashes", { names: shown });
  }
  for (const m of plan) await driver.move(m.from, m.to);
  return plan.map((m) => m.to);
}

/** Deletes files and folders (folders with everything inside); returns how many were selected. */
export async function deleteEntries(storage: StorageId, paths: string[]): Promise<number> {
  const driver = getDriver(storage);
  const items = selection(paths);
  for (const p of items) await driver.remove(p);
  return items.length;
}
