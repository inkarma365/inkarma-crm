import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { assignmentRule, job, jobAssignee, jobCategory, jobService, statusEvent, user } from "@/db/schema";
import { customerInput, createCustomer, findCustomers } from "@/server/customers";
import { createDomain } from "@/server/domains";
import { IntakeFieldError, createJob, intakeInput, updateJobDetails, type IntakeInput } from "@/server/jobs";
import { projectInput } from "../helpers/project";

function setup() {
  const db = createTestDb();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
  for (const id of ["u1", "u2", "u3"]) {
    db.insert(user)
      .values({ id, name: id, email: `${id}@x.it`, role: "user", banned: id === "u3" })
      .run();
  }
  return { db, customer };
}

function intake(customerId: string, o: Partial<IntakeInput> = {}): IntakeInput {
  return intakeInput.parse(projectInput(customerId, o));
}

describe("customers", () => {
  it("customer requires phone or email", () => {
    const r = customerInput.safeParse({ name: "X" });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("Inserisci almeno telefono o email");
    expect(customerInput.safeParse({ name: "X", email: "bad" }).success).toBe(false);
    expect(customerInput.safeParse({ name: "X", email: "a@b.it" }).success).toBe(true);
  });
  it("findCustomers searches name, email and phone digits", () => {
    const { db, customer } = setup();
    expect(findCustomers(db, "rossi").map((c) => c.id)).toEqual([customer.id]);
    expect(findCustomers(db, "3331234").map((c) => c.id)).toEqual([customer.id]);
    expect(findCustomers(db, "zzz")).toEqual([]);
  });
});

describe("intakeInput", () => {
  it("accepts the minimal project", () => {
    const { customer } = setup();
    const v = intake(customer.id);
    expect(v).toMatchObject({ title: "Sito vetrina", categoryIds: ["siti_web"], serviceIds: ["sito_vetrina"], urgency: "standard" });
  });
  it("title is required, trimmed and capped", () => {
    const { customer } = setup();
    expect(() => intake(customer.id, { title: "   " })).toThrow("Scrivi il nome del progetto");
    expect(() => intake(customer.id, { title: "x".repeat(121) })).toThrow(/al massimo 120/);
    expect(intake(customer.id, { title: "  Sito  " }).title).toBe("Sito");
  });
  it("description needs at least 3 characters", () => {
    const { customer } = setup();
    expect(() => intake(customer.id, { description: "ab" })).toThrow(/almeno 3/);
  });
  it("needs at least one category; categories and services must exist and match", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    expect(() => intake(customer.id, { categoryIds: [] })).toThrow("Scegli almeno una categoria");
    const create = (o: Partial<IntakeInput>) => createJob(db, intake(customer.id, o), "u1", deps);
    expect(() => create({ categoryIds: ["zzz"], serviceIds: [] })).toThrow("Categoria non valida");
    expect(() => create({ categoryIds: ["marketing"], serviceIds: ["sito_vetrina"] })).toThrow("Il servizio non appartiene alle categorie scelte");
    expect(() => create({ serviceIds: ["zzz"] })).toThrow("Servizio non valido");
    // a service is optional, several categories are allowed
    expect(create({ categoryIds: ["marketing", "ai"], serviceIds: [] }).job.id).toBeTruthy();
  });
  it("legacy workspace and project type are not accepted as project data", () => {
    const { customer } = setup();
    const parsed = intakeInput.parse({ ...projectInput(customer.id), workspace: "web", projectType: "seo" });
    expect(parsed).not.toHaveProperty("workspace");
    expect(parsed).not.toHaveProperty("projectType");
  });
  it("deadline must be a real calendar day", () => {
    const { customer } = setup();
    expect(intake(customer.id, { deadline: "2027-03-15" }).deadline).toBe("2027-03-15");
    for (const bad of ["15/03/2027", "2027-02-30", "2027-13-01", "1999-12-31", "2100-01-01", ""]) {
      expect(() => intake(customer.id, { deadline: bad }), bad).toThrow("Data di consegna non valida");
    }
  });
  it("legacy repair-shop fields are not accepted as project data", () => {
    const { customer } = setup();
    const parsed = intakeInput.parse({ ...projectInput(customer.id), devices: [{ type: "hdd" }], secret: "x" });
    expect(parsed).not.toHaveProperty("devices");
    expect(parsed).not.toHaveProperty("secret");
  });
});

describe("createJob", () => {
  it("stores title, type, brief and deadline; starts in brief", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id, { deadline: "2027-03-15" }), "u1", deps);
    expect(r.job).toMatchObject({
      workspace: null,
      category: null,
      title: "Sito vetrina",
      description: "Sito di cinque pagine con modulo contatti",
      deadline: "2027-03-15",
      status: "brief",
      domainId: null,
      linkedJobId: null,
      createdById: "u1",
    });
    expect(db.select().from(jobCategory).where(eq(jobCategory.jobId, r.job.id)).all().map((x) => x.categoryId)).toEqual(["siti_web"]);
    expect(db.select().from(jobService).where(eq(jobService.jobId, r.job.id)).all().map((x) => x.serviceId)).toEqual(["sito_vetrina"]);
  });
  it("codes are consecutive across categories (PRJ prefix)", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const a = createJob(db, intake(customer.id), "u1", deps);
    const b = createJob(db, intake(customer.id), "u1", deps);
    const c = createJob(db, intake(customer.id, { categoryIds: ["marketing"], serviceIds: ["seo"] }), "u1", deps);
    expect([a.job.code, b.job.code, c.job.code]).toEqual(["PRJ-2026-0001", "PRJ-2026-0002", "PRJ-2026-0003"]);
  });
  it("year rollover", () => {
    const { db, customer } = setup();
    const { deps } = testDeps({ now: () => new Date("2026-12-31T23:30:00Z") });
    expect(createJob(db, intake(customer.id), "u1", deps).job.code).toBe("PRJ-2027-0001");
  });
  it("creates initial status event, token and assignees", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.job.publicToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ev = db.select().from(statusEvent).where(eq(statusEvent.jobId, r.job.id)).all();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ from: null, to: "brief", emailStatus: "disattivata" });
    expect(r.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
  it("notify called with assignees", () => {
    const { db, customer } = setup();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({
      title: "Nuovo progetto PRJ-2026-0001",
      body: "Sito vetrina · Mario Rossi",
      url: `/progetti/${r.job.id}`,
    });
    expect(notified[0].userIds.sort()).toEqual(["u1", "u2"]);
  });
  it("unknown customer rejected", () => {
    const { db } = setup();
    const { deps } = testDeps();
    expect(() => createJob(db, intake("nope"), "u1", deps)).toThrow("Cliente non trovato");
  });
  it("explicit assignees replace the rules and must be active", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    expect(createJob(db, intake(customer.id, { assigneeIds: ["u2"] }), "u1", deps).assigneeIds).toEqual(["u2"]);
    expect(() => createJob(db, intake(customer.id, { assigneeIds: ["u3"] }), "u1", deps)).toThrow(
      "Utente non attivo: non può essere assegnato",
    );
  });
  it("a failing creation leaves the code counter untouched", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    expect(() => createJob(db, intake(customer.id, { assigneeIds: ["u3"] }), "u1", deps)).toThrow();
    expect(createJob(db, intake(customer.id), "u1", deps).job.code).toBe("PRJ-2026-0001");
    expect(db.select().from(job).all()).toHaveLength(1);
  });
});

describe("domain link", () => {
  it("links a domain of the same customer", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const d = createDomain(db, { customerId: customer.id, name: "esempio.it" }, "u1");
    expect(createJob(db, intake(customer.id, { domainId: d.id }), "u1", deps).job.domainId).toBe(d.id);
  });
  it("refuses a domain of another customer, and a missing one", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const other = createCustomer(db, { name: "Anna Verdi", email: "anna@x.it" });
    const d = createDomain(db, { customerId: other.id, name: "altro.it" }, "u1");
    const err = (() => {
      try {
        createJob(db, intake(customer.id, { domainId: d.id }), "u1", deps);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(IntakeFieldError);
    expect(err).toMatchObject({ field: "domainId", message: "Il dominio non appartiene a questo cliente" });
    expect(() => createJob(db, intake(customer.id, { domainId: "nope" }), "u1", deps)).toThrow("Dominio non trovato");
    expect(db.select().from(job).all()).toHaveLength(0);
  });
  it("deleting the domain unlinks the project", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const d = createDomain(db, { customerId: customer.id, name: "esempio.it" }, "u1");
    const r = createJob(db, intake(customer.id, { domainId: d.id }), "u1", deps);
    db.$client.prepare("delete from domain_name where id = ?").run(d.id);
    expect(db.select().from(job).where(eq(job.id, r.job.id)).get()!.domainId).toBeNull();
  });
});

describe("linked project", () => {
  it("links another project of the same customer only", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const first = createJob(db, intake(customer.id), "u1", deps);
    expect(createJob(db, intake(customer.id, { linkedJobId: first.job.id }), "u1", deps).job.linkedJobId).toBe(first.job.id);
    const other = createCustomer(db, { name: "Anna Verdi", email: "anna@x.it" });
    expect(() => createJob(db, intake(other.id, { linkedJobId: first.job.id }), "u1", deps)).toThrow(
      "Puoi collegare solo un altro progetto dello stesso cliente",
    );
    expect(() => createJob(db, intake(customer.id, { linkedJobId: "nope" }), "u1", deps)).toThrow(
      "Il progetto collegato non esiste",
    );
  });
});

describe("updateJobDetails", () => {
  it("edits title, categories, services, brief, deadline and domain; an empty value clears them", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const d = createDomain(db, { customerId: customer.id, name: "esempio.it" }, "u1");
    const r = createJob(db, intake(customer.id), "u1", deps);
    const { job: j } = updateJobDetails(
      db,
      r.job.id,
      { title: "Nuovo sito", serviceIds: ["ecommerce"], description: "Catalogo con pagamenti", deadline: "2027-05-01", domainId: d.id },
      "u1",
      deps,
    );
    expect(j).toMatchObject({ title: "Nuovo sito", deadline: "2027-05-01", domainId: d.id });
    expect(db.select().from(jobService).where(eq(jobService.jobId, r.job.id)).all().map((x) => x.serviceId)).toEqual(["ecommerce"]);
    const cleared = updateJobDetails(db, r.job.id, { deadline: null, domainId: null }, "u1", deps).job;
    expect(cleared.deadline).toBeNull();
    expect(cleared.domainId).toBeNull();
  });
  it("rejects a service of another category, a bad deadline and a foreign domain", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const other = createCustomer(db, { name: "Anna Verdi", email: "anna@x.it" });
    const d = createDomain(db, { customerId: other.id, name: "altro.it" }, "u1");
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(() => updateJobDetails(db, r.job.id, { serviceIds: ["seo"] }, "u1", deps)).toThrow("Il servizio non appartiene alle categorie scelte");
    expect(() => updateJobDetails(db, r.job.id, { deadline: "2027-02-30" }, "u1", deps)).toThrow("Data di consegna non valida");
    expect(() => updateJobDetails(db, r.job.id, { domainId: d.id }, "u1", deps)).toThrow("Il dominio non appartiene a questo cliente");
    expect(() => updateJobDetails(db, r.job.id, { title: "" }, "u1", deps)).toThrow("Scrivi il nome del progetto");
  });
  it("changing categories drops the services of removed ones and keeps the rest", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    updateJobDetails(db, r.job.id, { categoryIds: ["siti_web", "marketing"], serviceIds: ["sito_vetrina", "seo"] }, "u1", deps);
    expect(db.select().from(jobCategory).where(eq(jobCategory.jobId, r.job.id)).all().map((x) => x.categoryId).sort()).toEqual(["marketing", "siti_web"]);
    updateJobDetails(db, r.job.id, { categoryIds: ["marketing"] }, "u1", deps);
    expect(db.select().from(jobService).where(eq(jobService.jobId, r.job.id)).all().map((x) => x.serviceId)).toEqual(["seo"]);
    expect(() => updateJobDetails(db, r.job.id, { categoryIds: [] }, "u1", deps)).toThrow("Scegli almeno una categoria");
  });
  it("legacy fields are refused (strict patch)", () => {
    const { db, customer } = setup();
    const { deps } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(() => updateJobDetails(db, r.job.id, { symptoms: [] } as never, "u1", deps)).toThrow();
  });
  it("notifies only new assignees", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", categoryId: "siti_web", urgency: "emergenza", userIds: ["u2", "u1"], position: 0, enabled: true })
      .run();
    db.insert(user).values({ id: "u4", name: "u4", email: "u4@x.it", role: "user" }).run();
    db.insert(assignmentRule)
      .values({ id: "r2", categoryId: "siti_web", serviceId: "sito_vetrina", userIds: ["u1"], position: 1, enabled: true })
      .run();
    db.insert(assignmentRule)
      .values({ id: "r3", categoryId: "siti_web", urgency: "emergenza", userIds: ["u4"], position: 2, enabled: true })
      .run();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.assigneeIds).toEqual(["u1"]);
    notified.length = 0;
    updateJobDetails(db, r.job.id, { urgency: "emergenza" }, "u1", deps);
    const ids = db.select().from(jobAssignee).where(eq(jobAssignee.jobId, r.job.id)).all().map((a) => a.userId);
    expect(ids.sort()).toEqual(["u1", "u2", "u4"]);
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds.sort()).toEqual(["u2", "u4"]);
    expect(notified[0]).toMatchObject({ title: `Assegnato progetto ${r.job.code}`, body: "Sito vetrina · Mario Rossi" });
    expect(db.select().from(job).where(eq(job.id, r.job.id)).get()!.urgency).toBe("emergenza");
    // no change in routing fields: no notification
    notified.length = 0;
    updateJobDetails(db, r.job.id, { description: "Nuova descrizione" }, "u1", deps);
    expect(notified).toHaveLength(0);
  });
  it("no rule matches after an urgency/type change: current assignees kept, nobody added or notified", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", categoryId: "siti_web", urgency: "standard", userIds: ["u1"], position: 0, enabled: true })
      .run();
    const { deps, notified } = testDeps();
    const r = createJob(db, intake(customer.id), "u1", deps);
    expect(r.assigneeIds).toEqual(["u1"]);
    notified.length = 0;
    const out = updateJobDetails(db, r.job.id, { urgency: "emergenza", serviceIds: ["ecommerce"] }, "u1", deps);
    expect(out.addedAssigneeIds).toEqual([]);
    expect(notified).toHaveLength(0);
    const ids = db.select().from(jobAssignee).where(eq(jobAssignee.jobId, r.job.id)).all().map((a) => a.userId);
    expect(ids).toEqual(["u1"]);
  });
  it("the all-users fallback still applies at creation", () => {
    const { db, customer } = setup();
    db.insert(assignmentRule)
      .values({ id: "r1", categoryId: "siti_web", urgency: "emergenza", userIds: ["u1"], position: 0, enabled: true })
      .run();
    const { deps } = testDeps();
    expect(createJob(db, intake(customer.id), "u1", deps).assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
});
