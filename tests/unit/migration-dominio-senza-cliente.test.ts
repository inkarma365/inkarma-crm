import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { domainCheck, domainName, job, service, user } from "@/db/schema";
import { createCustomer } from "@/server/customers";

const MIGRATION = "dominio_senza_cliente";
const FOLDER = path.join(process.cwd(), "drizzle");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mig-dominio-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const now = new Date("2026-12-19T09:00:00Z");
const all = <T = Record<string, unknown>>(db: Db, sql: string) => db.$client.prepare(sql).all() as T[];

/** A database migrated up to the migration before this one. */
function before(): Db {
  const dirs = readdirSync(FOLDER, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const at = dirs.findIndex((d) => d.endsWith(MIGRATION));
  expect(at).toBeGreaterThan(0);
  const dir = path.join(tmp, "before");
  mkdirSync(dir, { recursive: true });
  for (const d of dirs.slice(0, at)) cpSync(path.join(FOLDER, d), path.join(dir, d), { recursive: true });
  const db = openDb(":memory:");
  runMigrations(db, dir);
  return db;
}

describe("migration dominio_senza_cliente", () => {
  it("makes domain_name.customerId nullable and keeps rows, indexes, the FK and every child reference", () => {
    const db = before();
    expect(all<{ name: string; notnull: number }>(db, "pragma table_info(domain_name)").find((c) => c.name === "customerId")?.notnull).toBe(1);
    db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
    const c = createCustomer(db, { name: "Mario Rossi", phone: "347 123 4567" });
    db.insert(domainName).values({
      id: "d1", customerId: c.id, name: "esempio.it", renewalPriceCents: 1500, expiresAtManual: "2027-01-31",
      siteStatus: "online", createdById: "u1", createdAt: now, updatedAt: now,
    }).run();
    db.insert(domainCheck).values({ id: "k1", domainId: "d1", at: now, status: "online" }).run();
    db.insert(service).values({
      id: "s1", customerId: c.id, domainId: "d1", kind: "hosting", description: "Piano", priceCents: 1000,
      period: "annuale", nextRenewalAt: "2027-01-01", createdById: "u1", createdAt: now, updatedAt: now,
    }).run();
    db.insert(job).values({
      id: "j1", code: "WEB-2026-0001", workspace: "web", customerId: c.id, domainId: "d1", status: "brief", urgency: "standard",
      title: "Sito", description: "x", publicToken: "tok", createdById: "u1", createdAt: now, updatedAt: now, statusChangedAt: now,
    }).run();

    runMigrations(db);

    expect(all<{ name: string; notnull: number }>(db, "pragma table_info(domain_name)").find((c) => c.name === "customerId")?.notnull).toBe(0);
    expect(db.select().from(domainName).all()).toMatchObject([
      { id: "d1", customerId: c.id, name: "esempio.it", renewalPriceCents: 1500, expiresAtManual: "2027-01-31", siteStatus: "online" },
    ]);
    expect(db.select().from(domainCheck).all()).toHaveLength(1);
    expect(db.select({ d: service.domainId }).from(service).all()).toEqual([{ d: "d1" }]);
    expect(db.select({ d: job.domainId }).from(job).all()).toEqual([{ d: "d1" }]);
    const idx = all<{ name: string }>(db, "pragma index_list(domain_name)").map((r) => r.name);
    expect(idx).toEqual(expect.arrayContaining(["domain_name_customerId_idx", "domain_name_expiresAt_idx"]));
    const fks = all<{ from: string; table: string }>(db, "pragma foreign_key_list(domain_name)");
    expect(fks).toMatchObject([{ from: "customerId", table: "customer" }]);
    expect(all(db, "pragma foreign_key_check")).toEqual([]);

    // a domain without customer is now accepted, an unknown customer still is not
    db.insert(domainName).values({ id: "d2", customerId: null, name: "orfano.it", createdById: "u1", createdAt: now, updatedAt: now }).run();
    expect(() => db.insert(domainName).values({ id: "d3", customerId: "nope", name: "x.it", createdById: "u1", createdAt: now, updatedAt: now }).run()).toThrow();
  });
});
