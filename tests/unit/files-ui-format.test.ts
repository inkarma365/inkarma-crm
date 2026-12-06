import { describe, expect, it } from "vitest";
import { EXPIRY_PRESETS, expiryKey, resolveExpiry } from "@/components/files/expiry";
import { describeUserAgent, fileKind, formatBytes, formatCount, formatEta, formatModified, formatSpeed, shareStatus } from "@/components/files/format";
import { baseName, breadcrumbs, browserHref, cleanPath, downloadHref, isInside, joinPath, parentPath, zipHref } from "@/components/files/paths";
import { compareNames, nextSort, sortEntries } from "@/components/files/sort";
import type { ClientEntry } from "@/components/files/types";
import { romeDateKey } from "@/domain/rome-time";

// Intl may put a no-break space between number and unit: compare on plain spaces
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("formatBytes (it-IT, base 1024)", () => {
  it.each([
    [0, "0 B"],
    [1, "1 B"],
    [1023, "1023 B"],
    [1024, "1 KB"],
    [1536, "1,5 KB"],
    [1_258_291, "1,2 MB"],
    [10 * 1024 * 1024, "10 MB"],
    [123 * 1024 * 1024, "123 MB"],
    [1024 ** 3, "1 GB"],
    [5.5 * 1024 ** 3, "5,5 GB"],
    [2 * 1024 ** 4, "2 TB"],
    [1024 ** 5, "1024 TB"],
  ])("%d bytes → %s", (n, out) => expect(plain(formatBytes(n))).toBe(out));

  it("promotes a value that would round up to 1024", () => {
    expect(plain(formatBytes(1024 * 1024 - 1))).toBe("1 MB");
  });
  it("shows a dash for unknown or invalid sizes", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(undefined)).toBe("—");
    expect(formatBytes(-5)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
  });
});

describe("speed and time left", () => {
  it("formats the speed", () => {
    expect(plain(formatSpeed(3.4 * 1024 * 1024))).toBe("3,4 MB/s");
    expect(formatSpeed(0)).toBe("—");
  });
  it.each([
    [0.2, "1 s"],
    [12, "12 s"],
    [59.2, "1 min"], // rounded up to a minute, never "60 s"
    [61, "2 min"],
    [3 * 60, "3 min"],
    [3600, "1 h"],
    [3600 + 5 * 60, "1 h 05 min"],
  ] as [number, string][])("%d s → %s", (s, out) => expect(formatEta(s)).toBe(out));
  it("is empty when unknown", () => {
    expect(formatEta(null)).toBe("");
    expect(formatEta(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("formatModified (relative for recent changes, Rome days)", () => {
  const now = new Date("2026-12-06T12:00:00Z"); // 13:00 in Rome
  it("says 'adesso', minutes and hours", () => {
    expect(formatModified(new Date("2026-12-06T11:59:40Z"), now)).toBe("adesso");
    expect(formatModified(new Date("2026-12-06T11:55:00Z"), now)).toBe("5 min fa");
    expect(formatModified(new Date("2026-12-06T09:30:00Z"), now)).toBe("2 h fa");
  });
  it("uses the clock time later the same day, 'ieri' and days", () => {
    expect(formatModified(new Date("2026-12-06T05:00:00Z"), now)).toBe("oggi alle 06:00");
    expect(formatModified(new Date("2026-12-05T09:00:00Z"), now)).toBe("ieri alle 10:00");
    expect(formatModified(new Date("2026-12-03T09:00:00Z"), now)).toBe("3 giorni fa");
  });
  it("falls back to the date after a week, and for a future time", () => {
    expect(formatModified(new Date("2026-11-20T09:00:00Z"), now)).toBe("20/11/2026");
    expect(formatModified(new Date("2026-12-06T15:00:00Z"), now)).toBe("06/12/2026");
  });
  it("handles missing and invalid dates", () => {
    expect(formatModified(null, now)).toBe("—");
    expect(formatModified("not a date", now)).toBe("—");
    expect(formatModified("2026-12-06T11:00:00.000Z", now)).toBe("1 h fa");
  });
});

describe("file kinds and counts", () => {
  it("picks the icon family from the extension", () => {
    expect(fileKind({ name: "a", type: "dir" })).toBe("folder");
    expect(fileKind({ name: "Foto.JPG", type: "file" })).toBe("image");
    expect(fileKind({ name: "x.pdf", type: "file" })).toBe("pdf");
    expect(fileKind({ name: "x.tar.gz", type: "file" })).toBe("archive");
    expect(fileKind({ name: "bilancio.xlsx", type: "file" })).toBe("sheet");
    expect(fileKind({ name: "README", type: "file" })).toBe("file");
    expect(fileKind({ name: ".env", type: "file" })).toBe("file");
    expect(fileKind({ name: "x.unknownext", type: "file" })).toBe("file");
  });
  it("pluralizes", () => {
    expect(formatCount(1, "cartella", "cartelle")).toBe("1 cartella");
    expect(formatCount(3, "cartella", "cartelle")).toBe("3 cartelle");
  });
  it("describes a user agent", () => {
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36")).toBe("Chrome su Windows");
    expect(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17 Mobile Safari/604")).toBe("Safari su iPhone");
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/121.0")).toBe("Firefox su Windows");
    expect(describeUserAgent("curl/8.0")).toBe("Programma automatico");
    expect(describeUserAgent(null)).toBe("—");
  });
});

describe("shareStatus", () => {
  const none = { revokedAt: null, expiredAt: null, expiresAt: null, filesDeletedAt: null };
  const now = new Date("2026-12-06T12:00:00Z");
  it("is active, expired, revoked or files deleted", () => {
    expect(shareStatus(none, now)).toBe("attivo");
    expect(shareStatus({ ...none, expiresAt: new Date("2026-12-07T00:00:00Z") }, now)).toBe("attivo");
    expect(shareStatus({ ...none, expiresAt: new Date("2026-12-06T11:00:00Z") }, now)).toBe("scaduto");
    expect(shareStatus({ ...none, expiredAt: now }, now)).toBe("scaduto");
    expect(shareStatus({ ...none, revokedAt: now, expiredAt: now }, now)).toBe("revocato");
    expect(shareStatus({ ...none, expiredAt: now, filesDeletedAt: now }, now)).toBe("file_eliminati");
  });
});

describe("paths", () => {
  it("joins, splits and nests", () => {
    expect(joinPath("", "a")).toBe("a");
    expect(joinPath("a/b", "c")).toBe("a/b/c");
    expect(parentPath("a/b/c")).toBe("a/b");
    expect(parentPath("a")).toBe("");
    expect(baseName("a/b/c.txt")).toBe("c.txt");
    expect(isInside("a/b", "a")).toBe(true);
    expect(isInside("a", "a")).toBe(true);
    expect(isInside("ab", "a")).toBe(false);
    expect(isInside("x", "")).toBe(true);
    expect(breadcrumbs("Clienti/Rossi")).toEqual([
      { name: "Clienti", path: "Clienti" },
      { name: "Rossi", path: "Clienti/Rossi" },
    ]);
    expect(breadcrumbs("")).toEqual([]);
  });
  it("cleans a path from the URL and refuses traversal", () => {
    expect(cleanPath("a//b/./c/")).toBe("a/b/c");
    expect(cleanPath("")).toBe("");
    expect(cleanPath(undefined)).toBe("");
    expect(cleanPath("a/../b")).toBeNull();
    expect(cleanPath("a\\b")).toBeNull();
    expect(cleanPath("a\u0000b")).toBeNull();
    expect(cleanPath("x".repeat(2000))).toBeNull();
  });
  it("builds links (encoded, repeated path for the zip)", () => {
    expect(browserHref("locale", "")).toBe("/file");
    expect(browserHref("hetzner", "")).toBe("/file?storage=hetzner");
    expect(browserHref("locale", "a b/c")).toBe("/file?path=a+b%2Fc");
    expect(downloadHref("hetzner", "A&B/è.pdf")).toBe("/api/drive/download?storage=hetzner&path=A%26B%2F%C3%A8.pdf");
    expect(zipHref("locale", ["a", "b/c"])).toBe("/api/drive/zip?storage=locale&path=a&path=b%2Fc");
  });
});

describe("sorting", () => {
  const e = (name: string, type: "file" | "dir", size: number | null = null, modifiedAt: string | null = null): ClientEntry => ({ name, path: name, type, size, modifiedAt, mime: null });
  const list = [e("b.txt", "file", 10, "2026-01-02T00:00:00Z"), e("Zeta", "dir"), e("a.txt", "file", 500, "2026-03-01T00:00:00Z"), e("alfa", "dir"), e("nodata.txt", "file")];
  const names = (x: ClientEntry[]) => x.map((i) => i.name);

  it("puts folders first, then orders by name naturally", () => {
    expect(names(sortEntries(list, { key: "name", dir: "asc" }))).toEqual(["alfa", "Zeta", "a.txt", "b.txt", "nodata.txt"]);
    expect(names(sortEntries(list, { key: "name", dir: "desc" }))).toEqual(["Zeta", "alfa", "nodata.txt", "b.txt", "a.txt"]);
    expect(compareNames("foto 2", "foto 10")).toBeLessThan(0);
    expect(compareNames("è", "e")).toBeGreaterThanOrEqual(0);
  });
  it("sorts by size and date with unknown values last in both directions", () => {
    expect(names(sortEntries(list, { key: "size", dir: "asc" })).slice(2)).toEqual(["b.txt", "a.txt", "nodata.txt"]);
    expect(names(sortEntries(list, { key: "size", dir: "desc" })).slice(2)).toEqual(["a.txt", "b.txt", "nodata.txt"]);
    expect(names(sortEntries(list, { key: "modified", dir: "desc" })).slice(2)).toEqual(["a.txt", "b.txt", "nodata.txt"]);
  });
  it("toggles the direction on the same column and starts sensibly on a new one", () => {
    expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "asc" }, "size")).toEqual({ key: "size", dir: "desc" });
    expect(nextSort({ key: "size", dir: "desc" }, "name")).toEqual({ key: "name", dir: "asc" });
  });
});

describe("expiry choices (end of the Rome day)", () => {
  const now = new Date("2026-12-06T12:00:00Z"); // Sunday 6 Dec 2026, Rome
  it("offers the documented choices", () => {
    expect(EXPIRY_PRESETS.map((p) => p.id)).toEqual(["1g", "3g", "7g", "14g", "30g", "3m", "data", "mai"]);
  });
  it("computes days, months and never", () => {
    const r = resolveExpiry({ preset: "7g" }, now);
    expect(r.ok && romeDateKey(r.expiresAt!)).toBe("2026-12-13");
    expect(r.ok && r.expiresAt!.toISOString()).toBe("2026-12-13T22:59:00.000Z"); // 23:59 Rome (CET)
    const m = resolveExpiry({ preset: "3m" }, now);
    expect(m.ok && romeDateKey(m.expiresAt!)).toBe("2027-03-06");
    const never = resolveExpiry({ preset: "mai" }, now);
    expect(never).toEqual({ ok: true, expiresAt: null });
  });
  it("clamps 3 months to the end of a shorter month", () => {
    const r = resolveExpiry({ preset: "3m" }, new Date("2026-11-30T12:00:00Z"));
    expect(r.ok && romeDateKey(r.expiresAt!)).toBe("2027-02-28");
  });
  it("accepts a chosen day, today included, but not the past or nonsense", () => {
    expect(resolveExpiry({ preset: "data", date: "2026-12-06" }, now).ok).toBe(true);
    expect(resolveExpiry({ preset: "data", date: "2026-12-05" }, now)).toEqual({ ok: false, error: "La scadenza deve essere una data futura" });
    expect(resolveExpiry({ preset: "data" }, now).ok).toBe(false);
    expect(resolveExpiry({ preset: "data", date: "2026-02-30" }, now).ok).toBe(false);
    expect(resolveExpiry({ preset: "data", date: "2099-01-01" }, now).ok).toBe(false);
    expect(resolveExpiry({ preset: "forever" }, now)).toEqual({ ok: false, error: "Scadenza non valida" });
    expect(resolveExpiry(null, now).ok).toBe(false);
    expect(resolveExpiry("7g", now).ok).toBe(false);
  });
  it("gives the day key for the hint", () => {
    expect(expiryKey({ preset: "1g" }, now)).toBe("2026-12-07");
    expect(expiryKey({ preset: "mai" }, now)).toBeNull();
  });
});
