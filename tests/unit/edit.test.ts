import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { assignmentRule, customer as customerTable, job, jobAssignee, note, user } from "@/db/schema";
import { emptyAddressParts } from "@/domain/address";
import { customerFormPayload } from "@/domain/customer-form";
import { describeJobChanges } from "@/domain/job-changes";
import { createCustomer, customerFormInput, updateCustomer } from "@/server/customers";
import { UserError } from "@/server/errors";
import { addAssignee, ASSIGNEE_LAST, editJob, JOB_CLOSED, linkCandidates, removeAssignee } from "@/server/job-edit";
import { createDomain } from "@/server/domains";
import { projectInput } from "../helpers/project";
import { createJob, intakeInput, LINK_INVALID } from "@/server/jobs";
import { changeStatus, STALE_STATUS } from "@/server/status";

const T0 = new Date("2026-12-02T09:00:00Z").getTime();
const at = (ms: number) => testDeps({ now: () => new Date(ms) });

function setup() {
  const db = createTestDb();
  for (const [id, name, banned] of [
    ["u1", "Anna", false],
    ["u2", "Bruno", false],
    ["u3", "Carla", true],
  ] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", banned }).run();
  }
  // one rule: every Siti web project to Anna, emergencies also to Bruno
  db.insert(assignmentRule).values({ id: "r1", categoryId: "siti_web", userIds: ["u1"], position: 0, enabled: true }).run();
  db.insert(assignmentRule).values({ id: "r2", categoryId: "siti_web", urgency: "emergenza", userIds: ["u2"], position: 1, enabled: true }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567", email: "mario@example.com" });
  const { deps } = testDeps();
  const mk = (ws: "web" | "mkt", title: string, customerId = c.id) =>
    createJob(
      db,
      intakeInput.parse(projectInput(customerId, { categoryIds: [ws === "web" ? "siti_web" : "marketing"], title, serviceIds: [ws === "web" ? "sito_vetrina" : "seo"] })),
      "u1",
      deps,
    ).job;
  const j = mk("web", "Sito vetrina");
  return { db, customer: c, job: j, mk };
}
type S = ReturnType<typeof setup>;
const getJob = (s: S) => s.db.select().from(job).where(eq(job.id, s.job.id)).get()!;
const notes = (s: S) => s.db.select().from(note).where(eq(note.jobId, s.job.id)).all().map((n) => n.body);
const assignees = (s: S) =>
  s.db.select().from(jobAssignee).where(eq(jobAssignee.jobId, s.job.id)).all().map((a) => a.userId).sort();

// ---------------------------------------------------------------------------------------------
// I3: customer editing
// ---------------------------------------------------------------------------------------------

describe("updateCustomer (I3)", () => {
  it("unknown customer → UserError", () => {
    const { db } = setup();
    expect(() => updateCustomer(db, "nope", { name: "X", phone: "1" })).toThrow(UserError);
  });

  it("edits every field; Italian validation", () => {
    const s = setup();
    const r = updateCustomer(s.db, s.customer.id, {
      kind: "azienda",
      name: "Mario Rossi",
      companyName: "Rossi Srl",
      taxCode: "01234567890",
      phone: "02 1234567",
      email: "amministrazione@rossi.it",
      address: "Via Roma 1, Milano",
      notes: "Fattura elettronica",
    });
    expect(r).toMatchObject({ kind: "azienda", companyName: "Rossi Srl", taxCode: "01234567890", address: "Via Roma 1, Milano" });
    expect(() => updateCustomer(s.db, s.customer.id, { name: "Mario", email: "non-una-email" })).toThrow("Email non valida");
    expect(() => updateCustomer(s.db, s.customer.id, { kind: "azienda", name: "Mario", phone: "1" })).toThrow("ragione sociale");
    expect(() => updateCustomer(s.db, s.customer.id, { name: "Mario" })).toThrow("telefono o email");
  });

  it("privacy consent: checking sets now, keeps an earlier date, unchecking revokes", () => {
    const s = setup();
    const base = { name: "Mario Rossi", phone: "333 1234567" };
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: true }, new Date(T0)).privacyAcceptedAt?.getTime()).toBe(T0);
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: true }, new Date(T0 + 1000)).privacyAcceptedAt?.getTime()).toBe(T0);
    expect(updateCustomer(s.db, s.customer.id, { ...base, privacyAccepted: false }).privacyAcceptedAt).toBeNull();
  });

  it("a new email is used by the next status email", async () => {
    const s = setup();
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", email: "nuova@example.com" });
    const { deps, sent } = testDeps();
    await changeStatus(s.db, { jobId: s.job.id, to: "in_sviluppo", byUserId: "u1", sendEmail: true }, deps);
    expect(sent.map((m) => m.to)).toEqual(["nuova@example.com"]);
    expect(s.db.select().from(customerTable).where(eq(customerTable.id, s.customer.id)).get()!.phone).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// I4: job editing
// ---------------------------------------------------------------------------------------------

describe("describeJobChanges", () => {
  const prev = {
    title: "Sito vetrina",
    categoryIds: ["siti_web"],
    serviceIds: ["sito_vetrina"],
    urgency: "standard",
    description: "a",
    deadline: null,
    domainId: null,
    linkedJobId: null,
  };
  it("labels enum changes with arrows and lists edited texts", () => {
    expect(describeJobChanges(prev, { ...prev, urgency: "emergenza" })).toEqual(["Urgenza: Normale → Urgente"]);
    expect(describeJobChanges(prev, { ...prev, urgency: "priorita" })).toEqual(["Urgenza: Normale → Alta"]);
    expect(describeJobChanges(prev, { ...prev, title: "Nuovo sito", serviceIds: ["ecommerce"], description: "b", deadline: "2026-12-24" })).toEqual([
      "Titolo: Sito vetrina → Nuovo sito",
      "Servizi: sito_vetrina → ecommerce",
      "Consegna prevista: — → 24/12/2026",
      "Aggiornati: brief",
    ]);
    expect(describeJobChanges(prev, { ...prev, domainId: "d1" }, (id) => id, (id) => (id === "d1" ? "rossi.it" : id))).toEqual([
      "Dominio: — → rossi.it",
    ]);
    expect(describeJobChanges(prev, { ...prev, linkedJobId: "x" }, (id) => (id === "x" ? "MKT-2026-0001" : id))).toEqual([
      "Progetto collegato: — → MKT-2026-0001",
    ]);
    expect(describeJobChanges({ ...prev, deadline: "2026-12-24" }, { ...prev, deadline: null })).toEqual(["Consegna prevista: 24/12/2026 → —"]);
    expect(describeJobChanges(prev, { ...prev })).toEqual([]);
  });
  it("describes categories and services with labels; order does not matter", () => {
    const labels = { category: (id: string) => ({ siti_web: "Siti web", marketing: "Marketing" })[id] ?? id, service: (id: string) => ({ seo: "SEO", sito_vetrina: "Sito vetrina" })[id] ?? id };
    expect(describeJobChanges(prev, { ...prev, categoryIds: ["marketing", "siti_web"] }, undefined, undefined, labels)).toEqual([
      "Categorie: Siti web → Marketing, Siti web",
    ]);
    expect(describeJobChanges(prev, { ...prev, serviceIds: [] }, undefined, undefined, labels)).toEqual(["Servizi: Sito vetrina → —"]);
    expect(describeJobChanges({ ...prev, categoryIds: ["siti_web", "marketing"] }, { ...prev, categoryIds: ["marketing", "siti_web"] })).toEqual([]);
  });
});

describe("editJob (I4)", () => {
  it("rejects a stale page; writes nothing", () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    editJob(s.db, s.job.id, { description: "Prima modifica" }, { byUserId: "u1", expectedUpdatedAt: seen }, at(T0 + 1000).deps);
    expect(() =>
      editJob(s.db, s.job.id, { description: "Seconda modifica" }, { byUserId: "u2", expectedUpdatedAt: seen }, at(T0 + 2000).deps),
    ).toThrow(STALE_STATUS);
    expect(getJob(s).description).toBe("Prima modifica");
  });

  it("updatedAt strictly increases, even within the same millisecond", () => {
    const s = setup();
    const seen = getJob(s).updatedAt.getTime();
    editJob(s.db, s.job.id, { description: "Uno" }, { byUserId: "u1", expectedUpdatedAt: seen }, at(seen).deps);
    expect(getJob(s).updatedAt.getTime()).toBeGreaterThan(seen);
  });

  it("urgency change: note, rules re-evaluated, only new assignees notified", () => {
    const s = setup();
    expect(assignees(s)).toEqual(["u1"]);
    const { deps, notified } = at(T0 + 1000);
    const r = editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: T0 }, deps);
    expect(r.addedAssigneeIds).toEqual(["u2"]);
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notified).toHaveLength(1);
    expect(notified[0].userIds).toEqual(["u2"]);
    expect(notes(s)).toEqual(["Urgenza: Normale → Urgente\nAssegnato a Bruno (regole di assegnazione)"]);
  });

  it("no change → no note", () => {
    const s = setup();
    editJob(s.db, s.job.id, { description: "Sito di cinque pagine con modulo contatti" }, { byUserId: "u1", expectedUpdatedAt: T0 }, at(T0 + 1).deps);
    expect(notes(s)).toEqual([]);
  });

  it("edits title, services, brief, deadline and domain with one note; legacy fields are refused", () => {
    const s = setup();
    const d = createDomain(s.db, { customerId: s.customer.id, name: "rossi.it" }, "u1");
    editJob(
      s.db,
      s.job.id,
      { title: "Nuovo sito", serviceIds: ["ecommerce"], description: "Catalogo e pagamenti", deadline: "2027-01-31", domainId: d.id },
      { byUserId: "u1", expectedUpdatedAt: T0 },
      at(T0 + 1).deps,
    );
    expect(getJob(s)).toMatchObject({ title: "Nuovo sito", description: "Catalogo e pagamenti", deadline: "2027-01-31", domainId: d.id });
    expect(notes(s)).toEqual([
      "Titolo: Sito vetrina → Nuovo sito\nServizi: Sito vetrina → E-commerce\nConsegna prevista: — → 31/01/2027\nDominio: — → rossi.it\nAggiornati: brief",
    ]);
    const seen = getJob(s).updatedAt.getTime();
    expect(() => editJob(s.db, s.job.id, { priorityData: "x" } as never, { byUserId: "u1", expectedUpdatedAt: seen }, at(T0 + 2).deps)).toThrow();
    expect(() => editJob(s.db, s.job.id, { secret: "x" } as never, { byUserId: "u1", expectedUpdatedAt: seen }, at(T0 + 3).deps)).toThrow();
  });

  it("a domain of another customer, a bad service and a bad deadline are refused with Italian messages", () => {
    const s = setup();
    const stranger = createCustomer(s.db, { name: "Luca Bianchi", phone: "333 7654321" });
    const foreign = createDomain(s.db, { customerId: stranger.id, name: "bianchi.it" }, "u1");
    const upd = () => getJob(s).updatedAt.getTime();
    const edit = (patch: object, n: number) => () => editJob(s.db, s.job.id, patch, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + n).deps);
    expect(edit({ domainId: foreign.id }, 1)).toThrow("Il dominio non appartiene a questo cliente");
    expect(edit({ serviceIds: ["seo"] }, 2)).toThrow("Il servizio non appartiene alle categorie scelte");
    expect(edit({ deadline: "31/01/2027" }, 3)).toThrow("Data di consegna non valida");
    expect(notes(s)).toEqual([]);
  });

  it("linked project: same customer, any category; the candidates list the customer's other projects", () => {
    const s = setup();
    const mkt = s.mk("mkt", "Campagna SEO");
    const otherWeb = s.mk("web", "Landing estate");
    const stranger = createCustomer(s.db, { name: "Luca Bianchi", phone: "333 7654321" });
    const foreign = s.mk("mkt", "Logo Bianchi", stranger.id);
    expect(linkCandidates(s.db, s.job.id).map((c) => c.id)).toEqual([mkt.id, otherWeb.id]);
    expect(linkCandidates(s.db, s.job.id)[0]).toMatchObject({ code: mkt.code, title: "Campagna SEO", categories: [{ id: "marketing", label: "Marketing", color: "viola" }] });
    const upd = () => getJob(s).updatedAt.getTime();
    expect(() => editJob(s.db, s.job.id, { linkedJobId: foreign.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 1).deps)).toThrow(LINK_INVALID);
    expect(() => editJob(s.db, s.job.id, { linkedJobId: s.job.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 2).deps)).toThrow(UserError);
    editJob(s.db, s.job.id, { linkedJobId: mkt.id }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 3).deps);
    expect(getJob(s).linkedJobId).toBe(mkt.id);
    expect(notes(s)).toContain(`Progetto collegato: — → ${mkt.code}`);
    editJob(s.db, s.job.id, { linkedJobId: null }, { byUserId: "u1", expectedUpdatedAt: upd() }, at(T0 + 4).deps);
    expect(getJob(s).linkedJobId).toBeNull();
  });
});

describe("assignees (I4)", () => {
  it("adding notifies only the new assignee, with a timeline note", () => {
    const s = setup();
    const { deps, notified } = testDeps();
    expect(addAssignee(s.db, s.job.id, "u2", "u1", deps)).toEqual({ added: true });
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notified).toEqual([
      expect.objectContaining({ userIds: ["u2"], title: `Assegnato progetto ${s.job.code}`, body: "Sito vetrina · Mario Rossi", url: `/progetti/${s.job.id}` }),
    ]);
    expect(notes(s)).toEqual(["Assegnato a Bruno"]);
    // already assigned: no-op, no notification
    notified.length = 0;
    expect(addAssignee(s.db, s.job.id, "u2", "u1", deps)).toEqual({ added: false });
    expect(notified).toHaveLength(0);
  });

  it("the actor assigning themselves is not notified", () => {
    const s = setup();
    addAssignee(s.db, s.job.id, "u2", "u1", testDeps().deps);
    removeAssignee(s.db, s.job.id, "u1", "u2");
    const { deps, notified } = testDeps();
    addAssignee(s.db, s.job.id, "u1", "u1", deps);
    expect(notified).toHaveLength(0);
  });

  it("banned or unknown users cannot be assigned", () => {
    const s = setup();
    const { deps } = testDeps();
    expect(() => addAssignee(s.db, s.job.id, "u3", "u1", deps)).toThrow(UserError);
    expect(() => addAssignee(s.db, s.job.id, "nope", "u1", deps)).toThrow(UserError);
  });

  it("removing: note; at least one assignee must remain", () => {
    const s = setup();
    const { deps } = testDeps();
    expect(() => removeAssignee(s.db, s.job.id, "u1", "u1")).toThrow(ASSIGNEE_LAST);
    addAssignee(s.db, s.job.id, "u2", "u1", deps);
    removeAssignee(s.db, s.job.id, "u1", "u2");
    expect(assignees(s)).toEqual(["u2"]);
    expect(notes(s)).toContain("Rimossa l'assegnazione a Anna");
    // not assigned: no-op
    removeAssignee(s.db, s.job.id, "u1", "u2");
    expect(assignees(s)).toEqual(["u2"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Fix round 1
// ---------------------------------------------------------------------------------------------

describe("closed jobs cannot be edited or reassigned (fix M-6)", () => {
  it("annullato / chiuso: editJob, addAssignee and removeAssignee are refused, nothing written or notified", async () => {
    const s = setup();
    const { deps, notified } = testDeps();
    addAssignee(s.db, s.job.id, "u2", "u1", deps);
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, deps);
    notified.length = 0;
    const before = notes(s).length;
    const seen = getJob(s).updatedAt.getTime();
    expect(() => editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: seen }, deps)).toThrow(JOB_CLOSED);
    expect(() => addAssignee(s.db, s.job.id, "u1", "u2", deps)).toThrow(JOB_CLOSED);
    expect(() => removeAssignee(s.db, s.job.id, "u2", "u1")).toThrow(JOB_CLOSED);
    expect(getJob(s)).toMatchObject({ urgency: "standard", status: "annullato" });
    expect(assignees(s)).toEqual(["u1", "u2"]);
    expect(notes(s)).toHaveLength(before);
    expect(notified).toHaveLength(0);
  });
});

describe("one notification wording for assignments (fix M-10)", () => {
  it("rule-based (Modifica pratica) and manual assignment send the same title and body", () => {
    const s = setup();
    const rule = at(T0 + 1000);
    editJob(s.db, s.job.id, { urgency: "emergenza" }, { byUserId: "u1", expectedUpdatedAt: T0 }, rule.deps);
    const s2 = setup();
    const manual = testDeps();
    addAssignee(s2.db, s2.job.id, "u2", "u1", manual.deps);
    const strip = (n: { title: string; body?: string }) => ({ title: n.title.replace(s.job.code, "CODE"), body: n.body });
    expect(strip(manual.notified[0])).toEqual(strip(rule.notified[0]));
    expect(manual.notified[0].title).toBe(`Assegnato progetto ${s2.job.code}`);
  });
});

describe("customer form: privacy sent only when changed (fix M-4)", () => {
  it("customerFormInput keeps only known fields; privacyAccepted only as a real boolean", () => {
    const raw = { kind: "azienda", name: " ACME ", phone: "333 1234567", extra: "x", privacyAccepted: "true" };
    const i = customerFormInput(raw);
    expect(i).toMatchObject({ kind: "azienda", name: " ACME ", phone: "333 1234567" });
    expect("extra" in i).toBe(false);
    expect(i.privacyAccepted).toBeUndefined();
    expect(customerFormInput({ name: "A", privacyAccepted: false }).privacyAccepted).toBe(false);
    expect(customerFormInput({ name: "A", privacyAccepted: true }).privacyAccepted).toBe(true);
    expect(customerFormInput(null)).toEqual({ kind: "privato", name: "" });
  });

  it("a form opened before the customer signed does not revoke the consent recorded meanwhile", () => {
    const s = setup();
    const stale = { name: "Mario Rossi", phone: "333 1234567", email: "nuova@example.com" }; // checkbox untouched
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", phone: "333 1234567", privacyAccepted: true }, new Date(T0)); // the signature
    const c = updateCustomer(s.db, s.customer.id, customerFormInput(stale));
    expect(c.email).toBe("nuova@example.com");
    expect(c.privacyAcceptedAt?.getTime()).toBe(T0);
  });
});

describe("customer dialog payload (fix N-2)", () => {
  const form = { kind: "privato" as const, name: "Mario Rossi", companyName: "ACME", taxCode: "", phone: "333 1234567", email: "", address: "", addressParts: emptyAddressParts(), notes: "", privacyAccepted: false };

  it("compares the checkbox with the value captured when the dialog opened, not with fresher data", () => {
    // opened without consent, untouched: nothing sent even if the customer signed meanwhile
    expect("privacyAccepted" in customerFormPayload(form, false)).toBe(false);
    // opened with consent, unchecked by the operator: revocation sent
    expect(customerFormPayload(form, true).privacyAccepted).toBe(false);
    expect(customerFormPayload({ ...form, privacyAccepted: true }, false).privacyAccepted).toBe(true);
    expect("privacyAccepted" in customerFormPayload({ ...form, privacyAccepted: true }, true)).toBe(false);
  });

  it("a private customer sends no company name", () => {
    expect(customerFormPayload(form, false).companyName).toBe("");
    expect(customerFormPayload({ ...form, kind: "azienda" }, false).companyName).toBe("ACME");
  });

  it("an untouched stale form does not revoke a consent recorded after it opened", () => {
    const s = setup();
    const payload = customerFormPayload({ ...form, email: "nuova@example.com" }, false); // opened before the signature
    updateCustomer(s.db, s.customer.id, { name: "Mario Rossi", phone: "333 1234567", privacyAccepted: true }, new Date(T0)); // signature
    const c = updateCustomer(s.db, s.customer.id, customerFormInput(payload));
    expect(c.privacyAcceptedAt?.getTime()).toBe(T0);
  });
});
