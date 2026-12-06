import { describe, expect, it } from "vitest";
import { zipFileName } from "@/domain/drive-zip-name";
import { downloadAllLabel } from "@/components/files/paths";

describe("zipFileName", () => {
  const at = new Date("2026-12-06T23:30:00Z"); // already the 7th in Rome
  it("names a single item after itself", () => {
    expect(zipFileName("locale", ["Clienti/Rossi"], at)).toBe("Rossi.zip");
    expect(zipFileName("hetzner", ["Clienti"], at)).toBe("Clienti.zip");
  });
  it("names the root and mixed selections after the storage and the Rome day", () => {
    expect(zipFileName("locale", [""], at)).toBe("archivio-locale-2026-12-07.zip");
    expect(zipFileName("hetzner", ["a", "b"], at)).toBe("archivio-hetzner-2026-12-07.zip");
  });
});

describe("downloadAllLabel", () => {
  it("states what is downloaded", () => {
    expect(downloadAllLabel("").label).toBe("Scarica tutto l'archivio");
    expect(downloadAllLabel("Clienti/Rossi").label).toBe("Scarica la cartella");
    expect(downloadAllLabel("Clienti/Rossi").aria).toContain("«Rossi»");
  });
});
