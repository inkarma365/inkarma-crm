import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalDriver } from "@/server/files/local-driver";
import { WebDavDriver } from "@/server/files/webdav-driver";

describe("storage check() language", () => {
  it("answers in Italian by default and in Croatian on request (local disk)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "i18n-s2-"));
    try {
      // a file where the root folder should be: the folder cannot be created
      await writeFile(path.join(dir, "file"), "x");
      const d = new LocalDriver(path.join(dir, "file", "root"));
      expect(await d.check()).toEqual({ ok: false, error: "La cartella dei file sul server non è accessibile" });
      expect(await d.check("hr")).toEqual({ ok: false, error: "Mapa s datotekama na poslužitelju nije dostupna" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("answers in Croatian on request (WebDAV)", async () => {
    const d = new WebDavDriver({ url: "http://127.0.0.1:1", user: "u", pass: "p", root: "/crm" });
    const it_ = await d.check();
    const hr = await d.check("hr");
    expect(it_.ok === false && it_.error).toMatch(/^Hetzner non raggiungibile/);
    expect(hr.ok === false && hr.error).toMatch(/^Hetzner nije dostupan/);
  });
});
