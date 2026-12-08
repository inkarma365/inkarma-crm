import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { job } from "@/db/schema";

/** SQLite's own message: drizzle wraps it as "Failed query: …" with the driver error as `cause`. */
function sqliteError(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const cause = (e as { cause?: { message?: string } }).cause;
    return cause?.message ?? (e as Error).message;
  }
  throw new Error("the query was expected to fail");
}

describe("db", () => {
  it("the repair-shop tables are gone, the project columns are there", () => {
    const db = createTestDb();
    const tables = (db.$client.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(tables).not.toContain("device");
    expect(tables).not.toContain("job_device");
    expect(tables).not.toContain("secret_reveal");
    const cols = (db.$client.prepare("pragma table_info(job)").all() as { name: string }[]).map((r) => r.name);
    expect(cols).toEqual(expect.arrayContaining(["title", "deadline", "domainId", "category", "workspace"]));
    for (const gone of ["symptoms", "priorityData", "secretEnc", "destinationMedia", "accessories", "visualCondition", "intakeMode", "tracking"]) {
      expect(cols).not.toContain(gone);
    }
    const rule = (db.$client.prepare("pragma table_info(assignment_rule)").all() as { name: string }[]).map((r) => r.name);
    expect(rule).toEqual(expect.arrayContaining(["categoryId", "serviceId"]));
    expect(rule).not.toContain("workspace");
    expect(rule).not.toContain("projectType");
    expect(rule).not.toContain("deviceType");
    expect(rule).not.toContain("category");
  });

  it("job.domainId is indexed and nulls out when the domain is deleted", () => {
    const db = createTestDb();
    const idx = (db.$client.prepare("pragma index_list(job)").all() as { name: string }[]).map((r) => r.name);
    expect(idx).toContain("job_domainId_idx");
    const fks = db.$client.prepare("pragma foreign_key_list(job)").all() as { from: string; on_delete: string }[];
    expect(fks.find((f) => f.from === "domainId")?.on_delete).toBe("SET NULL");
  });

  it("foreign keys enforced", () => {
    const db = createTestDb();
    const now = new Date();
    expect(
      sqliteError(() =>
        db
          .insert(job)
          .values({
            id: "j1",
            code: "WEB-2026-0001",
            workspace: "web",
            customerId: "nonexistent",
            status: "brief",
            urgency: "standard",
            title: "Sito vetrina",
            description: "x",
            publicToken: "tok",
            createdById: "u1",
            createdAt: now,
            updatedAt: now,
            statusChangedAt: now,
          })
          .run(),
      ),
    ).toMatch(/FOREIGN KEY constraint failed/);
  });

  it("getDb returns the same instance", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "crm-db-"));
    const prev = process.env.DATA_DIR;
    const g = globalThis as { __crmDb?: unknown };
    process.env.DATA_DIR = dir;
    try {
      expect(getDb()).toBe(getDb());
    } finally {
      (g.__crmDb as { $client: { close(): void } } | undefined)?.$client.close();
      delete g.__crmDb;
      if (prev === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
