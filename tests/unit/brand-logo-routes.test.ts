import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";

const current = vi.hoisted(() => ({ db: null as unknown, admin: true }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => current.db as Db,
}));
vi.mock("@/lib/session", () => ({
  requireAdmin: async () => {
    if (!current.admin) throw new Error("FORBIDDEN");
    return { id: "admin1", name: "A", email: "a@example.com", role: "admin" };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { GET } from "@/app/brand/logo/[hash]/route";
import { DELETE, POST } from "@/app/api/settings/logo/route";
import { isPublicPath } from "@/lib/public-paths";
import { getBrandLogo, removeBrandLogo, saveBrandLogo } from "@/server/brand-logo";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { makePng } from "../helpers/images";

let db: Db;
beforeEach(() => {
  db = createTestDb();
  removeBrandLogo(db);
  current.db = db;
  current.admin = true;
});

const get = (hash: string) => GET(new Request(`http://localhost/brand/logo/${hash}`), { params: Promise.resolve({ hash }) });
const upload = (bytes: Uint8Array, name = "logo.png") => {
  const body = new FormData();
  body.set("file", new File([new Uint8Array(bytes)], name, { type: "image/png" }));
  return POST(new Request("http://localhost/api/settings/logo", { method: "POST", body }));
};

describe("GET /brand/logo/[hash]", () => {
  it("serves the current logo for its hash, immutable and nosniff", async () => {
    const png = makePng(300, 100);
    const logo = saveBrandLogo(db, { bytes: png, originalName: "l.png", byUserId: null }, testDeps().deps);
    const res = await get(logo.sha256.slice(0, 16));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);
  });

  it("answers 404 for a wrong, old or malformed hash and without a logo", async () => {
    expect((await get("0123456789abcdef")).status).toBe(404);
    const first = saveBrandLogo(db, { bytes: makePng(300, 100), originalName: "l.png", byUserId: null }, testDeps().deps);
    const second = saveBrandLogo(db, { bytes: makePng(320, 100), originalName: "l.png", byUserId: null }, testDeps().deps);
    expect((await get(first.sha256.slice(0, 16))).status).toBe(404); // no redirect to the newest
    expect((await get(second.sha256.slice(0, 16))).status).toBe(200);
    expect((await get(second.sha256.slice(0, 8))).status).toBe(404);
    expect((await get("")).status).toBe(404);
  });

  it("is public for the proxy", () => {
    expect(isPublicPath("/brand/logo/0123456789abcdef")).toBe(true);
  });
});

describe("/api/settings/logo", () => {
  it("POST stores the logo and answers its data", async () => {
    const res = await upload(makePng(300, 100), "Mio logo.png");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, logo: { width: 300, height: 100, originalName: "Mio logo.png" } });
    expect(body.logo.url).toBe(`http://localhost:3000/brand/logo/${getBrandLogo(db)!.sha256.slice(0, 16)}`);
  });

  it("POST answers 400 with the Italian message for an invalid file and keeps the old logo", async () => {
    await upload(makePng(300, 100));
    const before = getBrandLogo(db)!.sha256;
    const res = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), "a.svg");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("l'SVG non è supportato");
    expect(getBrandLogo(db)!.sha256).toBe(before);
  });

  it("POST refuses a missing file and an oversized body", async () => {
    const empty = await POST(new Request("http://localhost/api/settings/logo", { method: "POST", body: new FormData() }));
    expect(empty.status).toBe(400);
    const big = await upload(Buffer.concat([makePng(100, 100), Buffer.alloc(1.2 * 1024 * 1024)]));
    expect(big.status).toBe(413);
    expect(getBrandLogo(db)).toBeNull();
  });

  it("DELETE removes it; both need an admin", async () => {
    await upload(makePng(300, 100));
    expect((await DELETE()).status).toBe(200);
    expect(getBrandLogo(db)).toBeNull();
    current.admin = false;
    await expect(upload(makePng(300, 100))).rejects.toThrow("FORBIDDEN");
    await expect(DELETE()).rejects.toThrow("FORBIDDEN");
  });
});
