import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";

const MIGRATION = "i18n_locale";
const FOLDER = path.join(process.cwd(), "drizzle");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mig-i18n-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const all = <T = Record<string, unknown>>(db: Db, sql: string) => db.$client.prepare(sql).all() as T[];

describe("migration i18n_locale", () => {
  it("on an empty database adds user.locale and the Croatian names of the seeded rows", () => {
    const db = openDb(":memory:");
    runMigrations(db);
    expect(all<{ name: string; dflt_value: string; notnull: number }>(db, "pragma table_info(user)").find((c) => c.name === "locale")).toMatchObject({
      dflt_value: "'it'",
      notnull: 1,
    });
    const cats = Object.fromEntries(all<{ id: string; label_hr: string }>(db, "select id, label_hr from project_category").map((r) => [r.id, r.label_hr]));
    expect(cats).toEqual({ siti_web: "Web stranice", marketing: "Marketing", ai: "AI", automazione: "Automatizacija" });
    const missing = all(db, "select id from project_service where label_hr is null");
    expect(missing).toEqual([]);
  });

  it("on a database with users every existing user becomes Italian", () => {
    const dirs = readdirSync(FOLDER, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    const at = dirs.findIndex((d) => d.endsWith(MIGRATION));
    expect(at).toBeGreaterThan(0);
    const before = path.join(tmp, "before");
    mkdirSync(before, { recursive: true });
    for (const d of dirs.slice(0, at)) cpSync(path.join(FOLDER, d), path.join(before, d), { recursive: true });
    const db = openDb(":memory:");
    runMigrations(db, before);
    const now = 1_780_000_000_000;
    db.$client.prepare("INSERT INTO user (id, name, email, role, created_at, updated_at) VALUES ('u1', 'U1', 'u1@x.it', 'user', ?, ?)").run(now, now);
    runMigrations(db);
    expect(all<{ locale: string }>(db, "select locale from user")).toEqual([{ locale: "it" }]);
  });
});
