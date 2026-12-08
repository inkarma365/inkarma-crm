import { INTL_TAG, type Locale } from "@/i18n/locales";
import type { ClientEntry } from "./types";

export type SortKey = "name" | "modified" | "size";
export type SortState = { key: SortKey; dir: "asc" | "desc" };

export const DEFAULT_SORT: SortState = { key: "name", dir: "asc" };

const collators: Record<Locale, Intl.Collator> = {
  it: new Intl.Collator(INTL_TAG.it, { numeric: true, sensitivity: "base" }),
  hr: new Intl.Collator(INTL_TAG.hr, { numeric: true, sensitivity: "base" }),
};

/** Name order that reads naturally: "foto 2" before "foto 10", accents and case ignored. */
export const compareNames = (a: string, b: string, locale: Locale = "it") => collators[locale].compare(a, b);

/**
 * Folders always come first (like every file manager); inside each group the chosen column decides,
 * ties fall back to the name. Entries without a date or size go last in either direction.
 */
export function sortEntries(entries: ClientEntry[], sort: SortState, locale: Locale = "it"): ClientEntry[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const value = (e: ClientEntry): number | null => (sort.key === "size" ? e.size : sort.key === "modified" ? (e.modifiedAt ? Date.parse(e.modifiedAt) : null) : null);
  return [...entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    if (sort.key !== "name") {
      const va = value(a);
      const vb = value(b);
      if (va !== vb) {
        if (va === null || Number.isNaN(va)) return 1;
        if (vb === null || Number.isNaN(vb)) return -1;
        return (va - vb) * sign;
      }
      return compareNames(a.name, b.name, locale);
    }
    return compareNames(a.name, b.name, locale) * sign;
  });
}

/** Clicking the active column flips the direction; a new column starts ascending (dates and sizes: newest / biggest first). */
export function nextSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "name" ? "asc" : "desc" };
}
