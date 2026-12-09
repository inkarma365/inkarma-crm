import { describe, expect, it } from "vitest";
import { describeUserAgent, formatBytes, formatEta, formatModified } from "@/components/files/format";
import { downloadAllLabel, selectionLabel } from "@/components/files/paths";
import { defaultTitle, validateDraft, newDraft } from "@/components/files/share-draft";
import { uploadAnnouncement } from "@/components/files/upload-panel";
import { failureMessage } from "@/components/files/upload-engine";
import { foldersSkippedMessage } from "@/components/files/drop-files";

const NOW = new Date("2026-12-08T12:00:00Z");

describe("file module: Italian output is unchanged by the catalogs", () => {
  it("durations and dates", () => {
    expect(formatEta(65)).toBe("2 min");
    expect(formatEta(30)).toBe("30 s");
    expect(formatEta(3900)).toBe("1 h 05 min");
    expect(formatModified(new Date(NOW.getTime() - 5 * 60_000), NOW)).toBe("5 min fa");
    expect(formatModified(new Date(NOW.getTime() - 1000), NOW)).toBe("adesso");
  });

  it("labels and messages", () => {
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0")).toBe("Chrome su Windows");
    expect(downloadAllLabel("")).toEqual({ label: "Scarica tutto l'archivio", aria: "Scarica tutto l'archivio in un unico file ZIP" });
    expect(selectionLabel(3)).toBe("3 elementi");
    expect(defaultTitle(["a.pdf", "b.pdf"])).toBe("2 file");
    expect(failureMessage({ status: 0, body: null })).toBe("Connessione interrotta");
    expect(foldersSkippedMessage(1).title).toBe("Una cartella non è stata caricata");
    expect(uploadAnnouncement([], "it")).toBe("");
  });
});

describe("file module: Croatian output", () => {
  it("plural forms follow the glossary (one / few / other)", () => {
    expect(formatEta(65, "hr")).toBe("2 minute");
    expect(formatEta(300, "hr")).toBe("5 minuta");
    expect(formatEta(21 * 60, "hr")).toBe("21 minuta");
    expect(selectionLabel(3, "hr")).toBe("3 stavke");
    expect(selectionLabel(5, "hr")).toBe("5 stavki");
    expect(defaultTitle(["a.pdf", "b.pdf", "c.pdf"], "hr")).toBe("3 datoteke");
  });

  it("relative dates and device names", () => {
    expect(formatModified(new Date(NOW.getTime() - 5 * 60_000), NOW, "hr")).toBe("prije 5 minuta");
    expect(formatModified(new Date(NOW.getTime() - 1000), NOW, "hr")).toBe("upravo");
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0", "hr")).toBe("Chrome na Windows");
  });

  it("validation messages use the ti-form and Croatian terms", () => {
    const errors = validateDraft(newDraft({ title: "", transfer: false }), NOW, "hr");
    expect(errors.title).toBe("Upiši naslov");
    expect(failureMessage({ status: 401, body: null }, "hr")).toBe("Sesija je istekla: prijavi se ponovno");
    expect(downloadAllLabel("", "hr").label).toBe("Preuzmi cijeli arhiv");
  });
});
