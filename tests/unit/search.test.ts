import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { eq } from "drizzle-orm";
import { job, user } from "@/db/schema";
import { createCustomer, listCustomers } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { searchAll } from "@/server/search";
import { projectInput } from "../helpers/project";

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const { deps } = testDeps();
  const mario = createCustomer(db, { name: "Mario Rossi", phone: "347 123 4567", email: "mario@example.com" });
  const luisa = createCustomer(db, { name: "Luisa Bianchi", phone: "+39 333 000 1111" });
  const mk = (o: Parameters<typeof projectInput>[1] & { customerId: string }) =>
    createJob(db, intakeInput.parse(projectInput(o.customerId, o)), "u1", deps).job;
  const a = mk({ customerId: mario.id, title: "Sito vetrina Rossi" });
  const b = mk({ customerId: luisa.id, title: "Landing Primavera", serviceIds: ["landing"] });
  const c = mk({ customerId: luisa.id, categoryIds: ["marketing"], serviceIds: ["social"], title: "Campagna Social Estate" });
  return { db, mario, luisa, a, b, c };
}

describe("searchAll", () => {
  it("finds by job code", () => {
    const { db, a, c } = setup();
    expect(searchAll(db, a.code).jobs.map((j) => j.id)).toEqual([a.id]);
    expect(searchAll(db, c.code.toLowerCase()).jobs.map((j) => j.id)).toEqual([c.id]);
    expect(searchAll(db, a.code).jobs[0]).toMatchObject({ code: a.code, customer: "Mario Rossi", status: "brief", title: "Sito vetrina Rossi" });
  });

  it("finds by project title, any case and part of it", () => {
    const { db, a, b, c } = setup();
    expect(searchAll(db, "vetrina rossi").jobs.map((j) => j.id)).toEqual([a.id]);
    expect(searchAll(db, "PRIMAVERA").jobs.map((j) => j.id)).toEqual([b.id]);
    expect(searchAll(db, "social").jobs.map((j) => j.id)).toEqual([c.id]);
    expect(searchAll(db, "landing").jobs[0]).toMatchObject({ id: b.id, title: "Landing Primavera" });
  });

  it('finds "4567" against phone 347 123 4567', () => {
    const { db, mario, a } = setup();
    const r = searchAll(db, "4567");
    expect(r.customers.map((x) => x.id)).toEqual([mario.id]);
    expect(r.jobs.map((j) => j.id)).toContain(a.id);
    // fewer than 4 digits do not search phones
    expect(searchAll(db, "456").customers).toEqual([]);
  });

  it("matches phones on digits only, whatever the separators and the +39 prefix", () => {
    const { db, mario, luisa } = setup();
    const odd = createCustomer(db, { name: "Piero Strani", phone: "(0532) 12\u201334\u00A056 int. 9" });
    const prefixed = createCustomer(db, { name: "Gino Prefisso", phone: "0039 351 222 3344" });
    const ids = (q: string) => searchAll(db, q).customers.map((x) => x.id).sort();
    expect(ids("+39 347 123")).toEqual([mario.id]);
    expect(ids("+393471234567")).toEqual([mario.id]);
    expect(ids("0039 347 123 4567")).toEqual([mario.id]);
    expect(ids("347-123-4567")).toEqual([mario.id]);
    expect(ids("333 000 1111")).toEqual([luisa.id]);
    expect(ids("+39 333 000")).toEqual([luisa.id]);
    expect(ids("0532 123456")).toEqual([odd.id]);
    expect(ids("+39 0532 1234")).toEqual([odd.id]);
    expect(ids("351 222 3344")).toEqual([prefixed.id]);
    expect(ids("+39 351 222")).toEqual([prefixed.id]);
    // extension digits are not part of the number
    expect(ids("3456 9")).toEqual([]);
  });

  it("finds by part of the name", () => {
    const { db, luisa, b, c } = setup();
    const r = searchAll(db, "bianc");
    expect(r.customers).toEqual([{ id: luisa.id, name: "Luisa Bianchi" }]);
    expect(r.jobs.map((j) => j.id).sort()).toEqual([b.id, c.id].sort());
  });

  it("finds by email, ignores short queries and caps results", () => {
    const { db, mario } = setup();
    expect(searchAll(db, "mario@ex").customers.map((x) => x.id)).toEqual([mario.id]);
    expect(searchAll(db, "")).toEqual({ jobs: [], customers: [] });
    expect(searchAll(db, "a")).toEqual({ jobs: [], customers: [] });
    // LIKE wildcards are literal
    expect(searchAll(db, "%%").jobs).toEqual([]);
  });

  it("returns at most 20 results", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const many = createCustomer(db, { name: "Cliente Molti", phone: "333 9998887" });
    for (let i = 0; i < 25; i++) {
      createJob(db, intakeInput.parse(projectInput(many.id, { title: `Lotto MANY-${i}` })), "u1", deps);
    }
    const r = searchAll(db, "many-");
    expect(r.jobs.length + r.customers.length).toBeLessThanOrEqual(20);
    expect(r.jobs.length).toBeGreaterThan(0);
  });

  it("openOnly filters closed jobs before the cap: an older open job behind 25 newer closed ones", () => {
    const { db } = setup();
    const { deps } = testDeps();
    const many = createCustomer(db, { name: "Cliente Fedele", phone: "333 9998887" });
    const mk = (i: number) =>
      createJob(db, intakeInput.parse(projectInput(many.id, { title: `Lotto FED-${i}` })), "u1", deps).job;
    const open = mk(0);
    db.update(job).set({ createdAt: new Date("2026-01-01T10:00:00Z") }).where(eq(job.id, open.id)).run();
    for (let i = 1; i <= 25; i++) db.update(job).set({ status: "chiuso" }).where(eq(job.id, mk(i).id)).run();
    for (const q of ["Fedele", "FED-"]) {
      expect(searchAll(db, q).jobs.map((j) => j.id)).not.toContain(open.id);
      const r = searchAll(db, q, { openOnly: true });
      expect(r.jobs.map((j) => j.id)).toEqual([open.id]);
    }
  });
});

describe("listCustomers", () => {
  it("adds job counts across categories and filters by q", () => {
    const { db, luisa, mario, c } = setup();
    const rows = listCustomers(db);
    const l = rows.find((r) => r.id === luisa.id)!;
    expect(l).toMatchObject({ jobCount: 2, openJobs: 2 });
    expect(l.lastJobAt).toBeInstanceOf(Date);
    expect(l.lastJobAt!.getTime()).toBe(c.createdAt.getTime());
    expect(listCustomers(db, "rossi").map((r) => r.id)).toEqual([mario.id]);
    // same phone matching as the global search
    expect(listCustomers(db, "+39 347 123").map((r) => r.id)).toEqual([mario.id]);
    expect(listCustomers(db, "333-000-1111").map((r) => r.id)).toEqual([luisa.id]);
    const nobody = createCustomer(db, { name: "Senza Progetti", email: "x@y.it" });
    expect(listCustomers(db, "senza")[0]).toMatchObject({ id: nobody.id, jobCount: 0, openJobs: 0, lastJobAt: null });
  });
});
