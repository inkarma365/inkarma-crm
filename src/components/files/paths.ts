// Client-safe path helpers (the server drivers re-check everything with normalizeDrivePath; these
// only build links and labels). A drive path is relative POSIX: "" = root, "Clienti/Rossi/logo.pdf".
import type { StorageId } from "@/db/schema";
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
import filesFormat from "@/i18n/messages/files-format";

/** Joins a folder and a name: ("", "a") → "a", ("a/b", "c") → "a/b/c". */
export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** "a/b/c" → "a/b"; "a" → ""; "" → "". */
export function parentPath(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** "a/b/c.txt" → "c.txt". */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Is `path` equal to or inside `dir`? ("" contains everything) */
export function isInside(path: string, dir: string): boolean {
  return dir === "" || path === dir || path.startsWith(`${dir}/`);
}

export type Crumb = { name: string; path: string };

/** Breadcrumb trail for a folder, root excluded ("" → []). */
export function breadcrumbs(path: string): Crumb[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

/**
 * Light client-side sanity check of a path taken from the URL: no "..", no backslash, no control
 * characters. Returns the cleaned path ("a//b/" → "a/b") or null when it must be refused.
 */
export function cleanPath(raw: string | null | undefined): string | null {
  if (!raw) return "";
  if (/[\u0000-\u001f\u007f\\]/.test(raw) || raw.length > 1024) return null;
  const parts = raw.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

/** `/file?storage=…&path=…` (the default storage and the root are left out of the URL). */
export function browserHref(storage: StorageId, path: string, defaultStorage: StorageId = "locale"): string {
  const q = new URLSearchParams();
  if (storage !== defaultStorage) q.set("storage", storage);
  if (path) q.set("path", path);
  const s = q.toString();
  return s ? `/file?${s}` : "/file";
}

/** Direct download of one file (the route streams it with Range support). */
export function downloadHref(storage: StorageId, path: string): string {
  return `/api/drive/download?${new URLSearchParams({ storage, path }).toString()}`;
}

/** ZIP of a few items as a plain link (a GET: the URL length is limited, the multi-selection uses a form POST). */
export function zipHref(storage: StorageId, paths: string[]): string {
  const q = new URLSearchParams({ storage });
  for (const p of paths) q.append("path", p);
  return `/api/drive/zip?${q.toString()}`;
}

/** Toolbar button: what «download everything here» means, at the root of a storage or in a folder. */
export function downloadAllLabel(path: string, locale: Locale = "it"): { label: string; aria: string } {
  const t = tFor(filesFormat, locale);
  return path === ""
    ? { label: t("downloadAll.rootLabel"), aria: t("downloadAll.rootAria") }
    : { label: t("downloadAll.folderLabel"), aria: t("downloadAll.folderAria", { name: baseName(path) }) };
}

/** The name suggested to the user for a folder-less selection, e.g. "3 elementi". */
export function selectionLabel(n: number, locale: Locale = "it"): string {
  return tFor(filesFormat, locale).plural("count.item", n);
}
