import { beforeEach, describe, expect, it } from "vitest";
import { getBrandLogo, logoUrl, LOGO_MAX_BYTES, removeBrandLogo, saveBrandLogo, validateLogo } from "@/server/brand-logo";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { logoFixture, makePng } from "../helpers/images";

const { deps } = testDeps();
let db: ReturnType<typeof createTestDb>;
beforeEach(() => {
  db = createTestDb();
  removeBrandLogo(db); // module cache is shared between databases
});

const save = (bytes: Uint8Array, originalName = "logo.png") => saveBrandLogo(db, { bytes, originalName, byUserId: "u1" }, deps);

describe("saveBrandLogo", () => {
  it("stores the logo and answers a data URL", () => {
    const png = makePng(300, 100);
    const logo = save(png, "C:\\fakepath\\Il mio logo.png");
    expect(logo).toMatchObject({ mime: "image/png", width: 300, height: 100, originalName: "Il mio logo.png", updatedAt: deps.now() });
    expect(logo.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(logo.dataUrl).toBe(`data:image/png;base64,${png.toString("base64")}`);
    expect(getBrandLogo(db)?.bytes.equals(png)).toBe(true);
  });

  it("replaces the previous logo (one row)", () => {
    const first = save(makePng(300, 100));
    const second = save(logoFixture("baseline.jpg"), "logo.jpg");
    expect(second.sha256).not.toBe(first.sha256);
    expect(getBrandLogo(db)).toMatchObject({ mime: "image/jpeg", sha256: second.sha256 });
    expect(db.$client.prepare("select count(*) n from brand_asset").get()).toEqual({ n: 1 });
  });

  it("removes the logo", () => {
    save(makePng(300, 100));
    removeBrandLogo(db);
    expect(getBrandLogo(db)).toBeNull();
  });

  it("caches by hash: the same object until the hash changes", () => {
    save(makePng(300, 100));
    const a = getBrandLogo(db);
    expect(getBrandLogo(db)).toBe(a);
    // changed behind the cache's back (another process): the new hash is picked up
    const other = makePng(320, 100);
    db.$client.prepare("update brand_asset set bytes = ?, sha256 = 'x'||substr(sha256,2) where kind = 'logo'").run(other);
    const b = getBrandLogo(db);
    expect(b).not.toBe(a);
    expect(b?.sha256.startsWith("x")).toBe(true);
    expect(b?.bytes.equals(other)).toBe(true);
  });

  it("builds the immutable public URL from the first 16 hash characters", () => {
    const logo = save(makePng(300, 100));
    expect(logoUrl("https://crm.example.it/", logo)).toBe(`https://crm.example.it/brand/logo/${logo.sha256.slice(0, 16)}`);
  });
});

describe("validateLogo", () => {
  const msg = (b: Uint8Array) => {
    try {
      validateLogo(b);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };

  it("accepts PNG and JPEG within the limits", () => {
    expect(msg(makePng(64, 64))).toBeNull();
    expect(msg(makePng(4000, 400))).toBeNull();
    expect(msg(logoFixture("baseline.jpg"))).toBeNull();
    expect(msg(logoFixture("progressive.jpg"))).toBeNull();
  });

  it("refuses SVG with the dedicated message", () => {
    expect(msg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toContain("l'SVG non è supportato");
    expect(msg(Buffer.from('<?xml version="1.0"?><svg/>'))).toContain("l'SVG non è supportato");
  });

  it("refuses other formats, empty and oversized files", () => {
    expect(msg(Buffer.from("GIF89a-not-supported"))).toContain("Formato non valido");
    expect(msg(new Uint8Array())).toBe("Il file è vuoto");
    expect(msg(Buffer.concat([makePng(100, 100), Buffer.alloc(LOGO_MAX_BYTES)]))).toContain("1 MB");
  });

  it("refuses interlaced PNG and CMYK JPEG", () => {
    expect(msg(logoFixture("interlaced.png"))).toBe("Salva il logo come PNG non interlacciato o JPEG RGB");
    expect(msg(logoFixture("cmyk.jpg"))).toBe("Salva il logo come PNG non interlacciato o JPEG RGB");
  });

  it("refuses sizes and proportions outside the limits", () => {
    expect(msg(makePng(63, 200))).toContain("troppo piccolo");
    expect(msg(makePng(4001, 400))).toContain("troppo grande");
    expect(msg(makePng(100, 300))).toContain("proporzioni");
    expect(msg(makePng(1100, 100))).toContain("proporzioni");
  });

  it("saves nothing when invalid", () => {
    expect(() => save(Buffer.from("nope"))).toThrow();
    expect(getBrandLogo(db)).toBeNull();
  });
});
