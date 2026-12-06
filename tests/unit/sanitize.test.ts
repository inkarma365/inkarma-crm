import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { customer, job, setting, user, type JobSignature } from "@/db/schema";
import { deepStripControls, stripControls } from "@/db/sanitize";
import { createCustomer, findCustomers } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { getSettings, updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

describe("stripControls", () => {
  it("removes NUL and the other C0 controls and DEL, keeps tab and line breaks", () => {
    expect(stripControls("a\u0000b")).toBe("ab");
    expect(stripControls("x\u0001\u0007\u0008\u000B\u000C\u000E\u001B\u001F\u007Fy")).toBe("xy");
    expect(stripControls("riga 1\r\nriga\t2\n")).toBe("riga 1\r\nriga\t2\n");
    expect(stripControls("Łódź 😀 漢字 \u200B\u202E")).toBe("Łódź 😀 漢字 \u200B\u202E"); // not C0: left to the domain cleaners
  });
  it("is stateless (no lastIndex carried between calls)", () => {
    for (let i = 0; i < 3; i++) expect(stripControls("a\u0000b")).toBe("ab");
  });
});

describe("database choke point", () => {
  // Same result on every Node version: Node 22's node:sqlite would truncate at the NUL ("Prima"),
  // newer ones would store it; the bound value is cleaned before either can happen.
  it("stores user text without controls, whatever the Node version", () => {
    const db = createTestDb();
    const c = createCustomer(db, { kind: "privato", name: "Mario Rossi", phone: "347 1234567", notes: "Prima\u0000 dopo\u0007 fine\nriga 2" });
    expect(c.notes).toBe("Prima dopo fine\nriga 2");
    expect(db.select({ notes: customer.notes }).from(customer).get()!.notes).toBe("Prima dopo fine\nriga 2");
  });
  it("cleans query parameters too: a pasted NUL still finds the customer", () => {
    const db = createTestDb();
    createCustomer(db, { kind: "privato", name: "Giulia Verdi", email: "giulia@example.com" });
    expect(findCustomers(db, "Giu\u0000lia").map((c) => c.name)).toEqual(["Giulia Verdi"]);
  });
});

describe("JSON columns (fix round 1, m1)", () => {
  // JSON.stringify would turn a raw control into a "\u0000"-style escape, invisible to the
  // bound-value check: the strings are cleaned before serialisation.
  const NASTY = "a\u0000b\u000Bc\u0007";

  it("deepStripControls cleans every string leaf, keeps keys, numbers and line breaks", () => {
    expect(deepStripControls({ a: [NASTY, { b: "x\ny\tz\u001F" }], n: 3, t: true, z: null })).toEqual({
      a: ["abc", { b: "x\ny\tz" }],
      n: 3,
      t: true,
      z: null,
    });
  });

  it("a nested settings object is stored and read back without controls", () => {
    const db = createTestDb();
    updateSettings(db, {
      conditions: { web: `Condizioni\u000Briga due\nriga\ttre\u0000` },
      templates: { online: { subject: `Online\u0000 {{codice}}` } },
      company: { name: `in\u0007Karma` },
    });
    const s = getSettings(db);
    expect(s.conditions.web).toBe("Condizioniriga due\nriga\ttre");
    expect(s.templates.online.subject).toBe("Online {{codice}}");
    expect(s.company.name).toBe("inKarma");
    // the stored JSON text itself carries no control and no \u00xx escape for one
    const rows = db.select({ raw: sql<string>`cast(${setting.value} as text)` }).from(setting).all();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(typeof row.raw).toBe("string");
      expect(row.raw).not.toMatch(/\\u00[01][0-9a-fA-F]|\\u007[fF]|\\[bf]/);
    }
  });

  it("a signature payload: name cleaned, data URL left intact; title and brief cleaned too", () => {
    const db = createTestDb();
    db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
    const c = createCustomer(db, { kind: "privato", name: "Mario Rossi", phone: "347 1234567" });
    const { job: j } = createJob(
      db,
      intakeInput.parse({
        workspace: "web",
        customerId: c.id,
        title: "Sito\u0000 vetrina",
        projectType: "sito_vetrina",
        description: "Brief\u0007 del sito",
        urgency: "standard",
      }),
      "u1",
      testDeps().deps,
    );
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const sig: JobSignature = { mode: "schermo", name: "Luca\u0000 Bianchi\u000B", dataUrl, signedAt: 1, userAgent: "UA\u0001/1" };
    db.update(job).set({ signature: sig }).where(eq(job.id, j.id)).run();
    const row = db.select({ signature: job.signature, title: job.title, description: job.description }).from(job).where(eq(job.id, j.id)).get()!;
    expect(row.signature).toEqual({ mode: "schermo", name: "Luca Bianchi", dataUrl, signedAt: 1, userAgent: "UA/1" });
    expect(row.title).toBe("Sito vetrina");
    expect(row.description).toBe("Brief del sito");
  });
});
