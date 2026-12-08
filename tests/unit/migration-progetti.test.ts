import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { CONDITIONS_DEFAULT } from "@/domain/default-conditions";
import { createJob, intakeInput } from "@/server/jobs";
import { getSettings } from "@/server/settings";
import { testDeps } from "../helpers/deps";
import { projectInput } from "../helpers/project";

const MIGRATION = "progetti_unificati";
const FOLDER = path.join(process.cwd(), "drizzle");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mig-progetti-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The migrations that come before `progetti_unificati`: the schema the production data was written with. */
function legacyFolder(): string {
  const dirs = readdirSync(FOLDER, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const at = dirs.findIndex((d) => d.endsWith(MIGRATION));
  expect(at).toBeGreaterThan(0);
  const out = path.join(tmp, "legacy");
  mkdirSync(out, { recursive: true });
  for (const d of dirs.slice(0, at)) cpSync(path.join(FOLDER, d), path.join(out, d), { recursive: true });
  return out;
}

const all = <T = Record<string, unknown>>(db: Db, sql: string, ...p: (string | number)[]) => db.$client.prepare(sql).all(...p) as T[];
const run = (db: Db, sql: string, ...p: (string | number | null)[]) => void db.$client.prepare(sql).run(...p);
const NOW = 1_780_000_000_000;

function legacyDb(): Db {
  const db = openDb(":memory:");
  runMigrations(db, legacyFolder());
  expect(all(db, "pragma table_info(job)").map((c) => (c as { name: string }).name)).not.toContain("serviceId");
  for (const id of ["u1", "u2"]) {
    run(db, "INSERT INTO user (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'user', ?, ?)", id, id, `${id}@x.it`, NOW, NOW);
  }
  run(db, "INSERT INTO customer (id, kind, name, phone, createdAt) VALUES ('c1', 'privato', 'Mario', '333', ?)", NOW);
  const job = (id: string, code: string, ws: string, category: string | null, extra: { linked?: string } = {}) =>
    run(
      db,
      `INSERT INTO job (id, code, workspace, customerId, status, urgency, title, category, description, linkedJobId, publicToken, quoteVersion, createdById, createdAt, updatedAt, statusChangedAt)
       VALUES (?, ?, ?, 'c1', 'brief', 'standard', ?, ?, 'brief del progetto', ?, ?, 0, 'u1', ?, ?, ?)`,
      id, code, ws, `Progetto ${id}`, category, extra.linked ?? null, `tok-${id}`, NOW, NOW, NOW,
    );
  job("jA", "WEB-2026-0001", "web", "sito_vetrina");
  job("jB", "MKT-2026-0001", "mkt", "seo");
  job("jC", "MKT-2026-0002", "mkt", "altro");
  job("jD", "WEB-2026-0002", "web", null, { linked: "jA" });
  job("jE", "WEB-2026-0003", "web", "zzz_sconosciuto"); // a type that was never in the catalog
  job("jF", "MKT-2026-0003", "zz", null); // unknown workspace, no type: goes by the code prefix
  job("jG", "WEB-2026-0004", "web", "seo"); // cross-line legacy type: Siti web from the line, Marketing from the service
  run(db, "INSERT INTO job_assignee (jobId, userId) VALUES ('jA', 'u1'), ('jA', 'u2'), ('jB', 'u2')");
  run(db, "INSERT INTO note (id, jobId, authorId, body, createdAt) VALUES ('n1', 'jA', 'u1', 'nota', ?)", NOW);
  run(db, "INSERT INTO status_event (id, jobId, \"to\", byCustomer, at, emailStatus) VALUES ('s1', 'jA', 'brief', 0, ?, 'disattivata')", NOW);
  run(db, "INSERT INTO task (id, title, jobId, assigneeId, createdById, createdAt) VALUES ('t1', 'Da fare', 'jA', 'u1', 'u1', ?)", NOW);
  run(db, "INSERT INTO event (id, title, kind, startsAt, allDay, workspace, jobId, createdById) VALUES ('e1', 'Consegna', 'consegna', ?, 0, 'web', 'jA', 'u1')", NOW);
  run(db, "INSERT INTO event (id, title, kind, startsAt, allDay, workspace, createdById) VALUES ('e2', 'Riunione', 'appuntamento', ?, 0, 'mkt', 'u1')", NOW);
  const rule = (id: string, ws: string, type: string | null, urgency: string | null, pos: number) =>
    run(db, "INSERT INTO assignment_rule (id, workspace, projectType, urgency, userIds, position, enabled) VALUES (?, ?, ?, ?, '[\"u1\"]', ?, 1)", id, ws, type, urgency, pos);
  rule("r1", "web", "sito_vetrina", null, 0);
  rule("r2", "mkt", null, "emergenza", 0);
  rule("r3", "mkt", "altro", null, 1);
  rule("r4", "web", "seo", null, 1); // a service of the other line: the service and its own category
  rule("r5", "web", "zzz_sconosciuto", null, 2); // unknown type: kept, disabled
  rule("r6", "zz", null, null, 3); // unknown workspace: kept, disabled
  return db;
}

describe("migration progetti_unificati", () => {
  it("seeds categories and services with stable ids", () => {
    const db = openDb(":memory:");
    runMigrations(db);
    expect(all(db, "SELECT id, label, color, position, archivedAt FROM project_category ORDER BY position")).toEqual([
      { id: "siti_web", label: "Siti web", color: "blu", position: 0, archivedAt: null },
      { id: "marketing", label: "Marketing", color: "viola", position: 1, archivedAt: null },
      { id: "ai", label: "AI", color: "verde", position: 2, archivedAt: null },
      { id: "automazione", label: "Automazione", color: "arancio", position: 3, archivedAt: null },
    ]);
    const svc = (cat: string) => all<{ id: string }>(db, "SELECT id FROM project_service WHERE categoryId = ? ORDER BY position", cat).map((s) => s.id);
    expect(svc("siti_web")).toEqual(["sito_vetrina", "ecommerce", "landing", "restyling", "webapp", "manutenzione"]);
    expect(svc("marketing")).toEqual(["seo", "social", "adv", "branding", "grafica", "contenuti"]);
    expect(all(db, "SELECT id FROM project_service WHERE id = 'altro'")).toEqual([]);
  });

  it("keeps every row, id and reference of a database written before it, and backfills the links", () => {
    const db = legacyDb();
    const before = {
      jobs: all(db, "SELECT * FROM job ORDER BY id"),
      assignees: all(db, "SELECT * FROM job_assignee ORDER BY jobId, userId"),
      notes: all(db, "SELECT * FROM note"),
      status: all(db, "SELECT * FROM status_event"),
      tasks: all(db, "SELECT * FROM task"),
      events: all(db, "SELECT id, title, jobId FROM event ORDER BY id"),
      indexes: all<{ name: string; unique: number }>(db, "PRAGMA index_list(job)").map((i) => `${i.name}:${i.unique}`).sort(),
    };
    expect(before.jobs).toHaveLength(7);

    runMigrations(db); // the rest, this one included

    // every job row is intact (same ids, codes, columns), workspace and category kept as history
    expect(all(db, "SELECT * FROM job ORDER BY id")).toEqual(before.jobs);
    expect(all(db, "SELECT * FROM job_assignee ORDER BY jobId, userId")).toEqual(before.assignees);
    expect(all(db, "SELECT * FROM note")).toEqual(before.notes);
    expect(all(db, "SELECT * FROM status_event")).toEqual(before.status);
    expect(all(db, "SELECT * FROM task")).toEqual(before.tasks);
    expect(all(db, "SELECT id, title, jobId FROM event ORDER BY id")).toEqual(before.events);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(all<{ foreign_keys: number }>(db, "PRAGMA foreign_keys")[0].foreign_keys).toBe(1);

    // the indexes of job survive the rebuild; workspace is nullable now
    expect(all<{ name: string; unique: number }>(db, "PRAGMA index_list(job)").map((i) => `${i.name}:${i.unique}`).sort()).toEqual(before.indexes);
    expect(all<{ name: string; notnull: number }>(db, "PRAGMA table_info(job)").find((c) => c.name === "workspace")!.notnull).toBe(0);
    run(db, "UPDATE job SET workspace = NULL WHERE id = 'jD'");

    // web → Siti web, mkt → Marketing
    const cats = all<{ jobId: string; categoryId: string }>(db, "SELECT * FROM job_category ORDER BY jobId");
    expect(cats).toEqual([
      { jobId: "jA", categoryId: "siti_web" },
      { jobId: "jB", categoryId: "marketing" },
      { jobId: "jC", categoryId: "marketing" },
      { jobId: "jD", categoryId: "siti_web" },
      { jobId: "jE", categoryId: "siti_web" },
      { jobId: "jF", categoryId: "marketing" },
      { jobId: "jG", categoryId: "marketing" },
      { jobId: "jG", categoryId: "siti_web" },
    ]);
    // the old type becomes a service; `altro`, none and unknown ones become nothing
    expect(all(db, "SELECT * FROM job_service ORDER BY jobId")).toEqual([
      { jobId: "jA", serviceId: "sito_vetrina" },
      { jobId: "jB", serviceId: "seo" },
      { jobId: "jG", serviceId: "seo" },
    ]);

    // rules: workspace → category, projectType → service (when it belongs to that category)
    expect(all(db, "SELECT id, categoryId, serviceId, urgency, position, enabled FROM assignment_rule ORDER BY id")).toEqual([
      { id: "r1", categoryId: "siti_web", serviceId: "sito_vetrina", urgency: null, position: 0, enabled: 1 },
      { id: "r2", categoryId: "marketing", serviceId: null, urgency: "emergenza", position: 0, enabled: 1 },
      { id: "r3", categoryId: "marketing", serviceId: null, urgency: null, position: 1, enabled: 1 },
      { id: "r4", categoryId: "marketing", serviceId: "seo", urgency: null, position: 1, enabled: 1 }, // web + seo
      { id: "r5", categoryId: "siti_web", serviceId: null, urgency: null, position: 2, enabled: 0 }, // unknown type: disabled, not broadened
      { id: "r6", categoryId: null, serviceId: null, urgency: null, position: 3, enabled: 0 }, // unknown workspace: disabled
    ]);
    const ruleCols = all<{ name: string }>(db, "PRAGMA table_info(assignment_rule)").map((c) => c.name);
    expect(ruleCols).not.toContain("workspace");
    expect(ruleCols).not.toContain("projectType");
  });

  it("deleting a project removes its category and service links; the catalog stays", () => {
    const db = legacyDb();
    runMigrations(db);
    db.$client.exec("PRAGMA foreign_keys=ON");
    run(db, "DELETE FROM job_assignee WHERE jobId = 'jB'");
    run(db, "DELETE FROM job WHERE id = 'jB'");
    expect(all(db, "SELECT * FROM job_category WHERE jobId = 'jB'")).toEqual([]);
    expect(all(db, "SELECT * FROM job_service WHERE jobId = 'jB'")).toEqual([]);
    expect(all(db, "SELECT id FROM project_category")).toHaveLength(4);
  });

  it("new projects get a PRJ code and links on the migrated database; old codes are untouched", () => {
    const db = legacyDb();
    runMigrations(db);
    const { deps } = testDeps();
    const r = createJob(db, intakeInput.parse(projectInput("c1", { categoryIds: ["siti_web", "ai"], serviceIds: ["landing"] })), "u1", deps);
    expect(r.job.code).toBe("PRJ-2026-0001");
    expect(r.job.workspace).toBeNull();
    expect(all(db, "SELECT categoryId FROM job_category WHERE jobId = ? ORDER BY categoryId", r.job.id)).toEqual([{ categoryId: "ai" }, { categoryId: "siti_web" }]);
    expect(all<{ code: string }>(db, "SELECT code FROM job WHERE id = 'jA'")).toEqual([{ code: "WEB-2026-0001" }]);
  });

  it("an untouched settings table reads the default single conditions text", () => {
    const db = legacyDb();
    runMigrations(db);
    expect(getSettings(db).conditions.text).toBe(CONDITIONS_DEFAULT);
  });

  it("jobs with a null workspace still get a category: their service's one, else by code prefix", () => {
    const db = legacyDb();
    // the legacy column is NOT NULL: relax it to reproduce the anomaly
    db.$client.exec("ALTER TABLE job ADD ws text; UPDATE job SET ws = workspace; ALTER TABLE job DROP COLUMN workspace; ALTER TABLE job RENAME COLUMN ws TO workspace");
    run(db, "UPDATE job SET workspace = NULL WHERE id IN ('jA', 'jC', 'jD', 'jF')");
    run(db, "UPDATE job SET code = 'MKT-2026-0009' WHERE id = 'jA'"); // the service wins over the prefix
    run(db, "UPDATE job SET code = 'XYZ-2026-0001' WHERE id = 'jF'"); // unknown prefix
    runMigrations(db);
    expect(all(db, "SELECT jobId, categoryId FROM job_category WHERE jobId IN ('jA', 'jC', 'jD', 'jF') ORDER BY jobId")).toEqual([
      { jobId: "jA", categoryId: "siti_web" },
      { jobId: "jC", categoryId: "marketing" },
      { jobId: "jD", categoryId: "siti_web" },
      { jobId: "jF", categoryId: "siti_web" },
    ]);
    expect(all(db, "SELECT id FROM job WHERE id NOT IN (SELECT jobId FROM job_category)")).toEqual([]);
  });

  it("no enabled rule is left matching any category", () => {
    const db = legacyDb();
    runMigrations(db);
    expect(all(db, "SELECT id FROM assignment_rule WHERE enabled = 1 AND categoryId IS NULL")).toEqual([]);
  });

  it("an old violation in the rebuilt job table does not stop the migrations, even with rowid gaps", () => {
    const db = legacyDb();
    db.$client.exec("PRAGMA foreign_keys=OFF");
    run(db, "DELETE FROM job WHERE id = 'jC'"); // a gap before the broken row
    run(db, "UPDATE job SET customerId = 'sparito' WHERE id = 'jE'");
    db.$client.exec("PRAGMA foreign_keys=ON");
    expect(() => runMigrations(db)).not.toThrow();
  });

  it("fails when the migrations introduce a foreign key violation, tolerates old ones, and restores foreign_keys", () => {
    const db = openDb(":memory:");
    runMigrations(db, legacyFolder());
    const bad = path.join(tmp, "bad");
    cpSync(legacyFolder(), bad, { recursive: true });
    mkdirSync(path.join(bad, "29991231000000_bad"));
    writeFileSync(path.join(bad, "29991231000000_bad", "migration.sql"), "INSERT INTO note (id, jobId, authorId, body, createdAt) VALUES ('nx', 'nope', 'nobody', 'x', 1);");
    expect(() => runMigrations(db, bad)).toThrow(/riferimenti non validi/);
    expect(all<{ foreign_keys: number }>(db, "PRAGMA foreign_keys")[0].foreign_keys).toBe(1);
    // a database that had foreign_keys off keeps it off
    db.$client.exec("PRAGMA foreign_keys=OFF");
    runMigrations(db, bad);
    expect(all<{ foreign_keys: number }>(db, "PRAGMA foreign_keys")[0].foreign_keys).toBe(0);
    // the dangling row is now part of the baseline: a later run adds nothing new and passes
    expect(() => runMigrations(db, bad)).not.toThrow();
  });

  it("legacy conditions {web, mkt} are read as one text", () => {
    const db = legacyDb();
    run(db, "INSERT INTO setting (key, value) VALUES ('conditions', ?)", JSON.stringify({ web: "Condizioni web {{ragioneSociale}}", mkt: "Condizioni marketing" }));
    runMigrations(db);
    expect(getSettings(db).conditions.text).toBe("Condizioni web {{ragioneSociale}}\n\nMarketing\n\nCondizioni marketing");
  });
});
