// File name of a downloaded ZIP of the drive (pure: shared by the zip route and its tests).
import { romeDateKey } from "./rome-time";

/**
 * A single folder (or file) → `<name>.zip`; the storage root, or any mix of items →
 * `archivio-<storage>-YYYY-MM-DD.zip` (Rome day). `paths` are normalized drive paths ("" = root).
 */
export function zipFileName(storage: string, paths: readonly string[], now: Date = new Date()): string {
  if (paths.length === 1 && paths[0] !== "") return `${paths[0].slice(paths[0].lastIndexOf("/") + 1)}.zip`;
  return `archivio-${storage.replace(/[^a-z0-9-]/gi, "")}-${romeDateKey(now)}.zip`;
}
