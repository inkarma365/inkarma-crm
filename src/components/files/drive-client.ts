// Browser side of GET /api/drive/list (DESIGN-FILE §4): `{entries, space}` with dates as ISO strings.
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
import filesBrowser from "@/i18n/messages/files-browser";
import type { ClientEntry, ClientSpace, Listing, StorageId } from "./types";

export type ListingResult = { ok: true; listing: Listing } | { ok: false; error: string };

function asEntry(v: unknown): ClientEntry | null {
  if (typeof v !== "object" || v === null) return null;
  const e = v as Record<string, unknown>;
  if (typeof e.name !== "string" || typeof e.path !== "string" || (e.type !== "file" && e.type !== "dir")) return null;
  return {
    name: e.name,
    path: e.path,
    type: e.type,
    size: typeof e.size === "number" ? e.size : null,
    modifiedAt: typeof e.modifiedAt === "string" ? e.modifiedAt : null,
    mime: typeof e.mime === "string" ? e.mime : null,
  };
}

/** Defensive parse of the route's body: whatever is malformed is dropped, never thrown. */
export function parseListing(body: unknown): Listing | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as { entries?: unknown; space?: unknown };
  if (!Array.isArray(b.entries)) return null;
  const sp = (typeof b.space === "object" && b.space !== null ? b.space : {}) as Record<string, unknown>;
  const space: ClientSpace = {
    usedBytes: typeof sp.usedBytes === "number" ? sp.usedBytes : null,
    freeBytes: typeof sp.freeBytes === "number" ? sp.freeBytes : null,
  };
  return { entries: b.entries.map(asEntry).filter((e): e is ClientEntry => e !== null), space };
}

/** Message for a failed listing: the route's own text when it sent one, else by status. */
export function listingError(status: number, body: unknown, storageLabel?: string, locale: Locale = "it"): string {
  const own = (body as { error?: unknown } | null)?.error;
  if (typeof own === "string" && own) return own;
  const t = tFor(filesBrowser, locale);
  if (status === 401) return t("listing.session");
  if (status === 404) return t("listing.notFound");
  if (status === 503 || status === 502 || status === 504 || status === 0) return t("listing.unreachable", { storage: storageLabel ?? t("listing.fallbackStorage") });
  return t("listing.generic");
}

export async function fetchListing(storage: StorageId, path: string, storageLabel?: string, signal?: AbortSignal, locale: Locale = "it"): Promise<ListingResult> {
  try {
    const res = await fetch(`/api/drive/list?${new URLSearchParams({ storage, path }).toString()}`, { credentials: "same-origin", signal, cache: "no-store" });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // not JSON: the status decides the message
    }
    if (!res.ok) return { ok: false, error: listingError(res.status, body, storageLabel, locale) };
    const listing = parseListing(body);
    return listing ? { ok: true, listing } : { ok: false, error: listingError(500, null, storageLabel, locale) };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { ok: false, error: listingError(0, null, storageLabel, locale) };
  }
}

/**
 * Downloads a ZIP of `paths` ("" = the whole storage) through a hidden form POST: the browser
 * streams the response straight to disk (nothing is held in memory) and there is no URL-length limit.
 */
export function submitZipForm(storage: string, paths: string[]): void {
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/api/drive/zip";
  form.hidden = true;
  const add = (name: string, value: string) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.append(input);
  };
  add("storage", storage);
  for (const p of paths) add("path", p);
  document.body.append(form);
  form.submit();
  // the navigation turns into a download: the page stays, the form is no longer needed
  window.setTimeout(() => form.remove(), 1000);
}
