import { describe, expect, it } from "vitest";
import { job, user } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import {
  clearIntakeDrafts,
  DRAFT_VERSION,
  draftKey,
  draftToPayload,
  emptyDraft,
  fieldErrorsFromIssues,
  intakeTarget,
  isDraftEmpty,
  newIntakeId,
  parseDraft,
  serializeDraft,
  validateDraft,
  type IntakeDraft,
} from "@/domain/intake";
import { createCustomer, customerInput } from "@/server/customers";
import { createDomain } from "@/server/domains";
import { customerDomainOptions, linkableJobs, submitCustomer, submitIntake } from "@/server/intake";
import { intakeInput, LINK_INVALID, LINK_MISSING, updateJobDetails } from "@/server/jobs";

const customer = { id: "c1", kind: "privato" as const, name: "Mario", companyName: null, phone: "333", email: null, addressParts: null, addressText: null };

function filled(o: Partial<IntakeDraft> = {}): IntakeDraft {
  return {
    ...emptyDraft(),
    customer,
    title: "Sito vetrina",
    categoryIds: ["siti_web"],
    serviceIds: ["sito_vetrina"],
    description: "Sito di cinque pagine",
    ...o,
  };
}

describe("draft (de)serialization", () => {
  it("round-trips every field", () => {
    const d = filled({
      urgency: "priorita",
      deadline: "2027-03-15",
      domain: { id: "d1", name: "rossi.it" },
      linkedJob: { id: "j1", code: "PRJ-2026-0001" },
      assigneeIds: ["u1", "u2"],
    });
    const back = parseDraft(serializeDraft(d, new Date("2026-12-02T10:00:00Z")))!;
    expect(back.draft).toEqual(d);
    expect(back.savedAt.toISOString()).toBe("2026-12-02T10:00:00.000Z");
    expect(back.ignoredOnce).toBe(false);
  });
  it("rejects corrupt data; unknown ids are kept (the server validates them)", () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft("{nope")).toBeNull();
    const raw = serializeDraft(filled({ categoryIds: ["marketing", "marketing", "zzz"], serviceIds: ["seo"] }), new Date());
    expect(parseDraft(raw)!.draft).toMatchObject({ categoryIds: ["marketing", "zzz"], serviceIds: ["seo"] });
    const hand = JSON.parse(raw);
    hand.draft.categoryIds = "marketing";
    hand.draft.serviceIds = [1, null, "seo"];
    expect(parseDraft(JSON.stringify(hand))!.draft).toMatchObject({ categoryIds: [], serviceIds: ["seo"] });
  });
  it("drops drafts of the repair-shop version (v1) and of unknown versions", () => {
    expect(DRAFT_VERSION).toBe(3);
    const raw = JSON.parse(serializeDraft(filled(), new Date("2026-12-02T10:00:00Z")));
    expect(parseDraft(JSON.stringify(raw))).not.toBeNull();
    expect(parseDraft(JSON.stringify({ ...raw, v: 1 }))).toBeNull();
    expect(parseDraft(JSON.stringify({ ...raw, v: 99 }))).toBeNull();
    // a v1 draft as the old app wrote it
    const v1 = { v: 1, savedAt: "2026-12-02T10:00:00.000Z", draft: { workspace: "rd", deviceType: "hdd", devices: [{ serial: "X" }], secret: "" } };
    expect(parseDraft(JSON.stringify(v1))).toBeNull();
  });
  it("sanitizes a hand-edited draft: bad deadline, urgency and assignees fall back", () => {
    const raw = JSON.parse(serializeDraft(filled(), new Date()));
    Object.assign(raw.draft, { deadline: "31/12/2026", urgency: "boh", assigneeIds: ["u1", 5, null] });
    const d = parseDraft(JSON.stringify(raw))!.draft;
    expect(d.deadline).toBe("");
    expect(d.urgency).toBe("standard");
    expect(d.assigneeIds).toEqual(["u1"]);
  });
  it("a v2 draft (work line + project type) is dropped, not migrated", () => {
    const v2 = { v: 2, savedAt: "2026-12-02T10:00:00.000Z", draft: { workspace: "web", projectType: "seo", title: "Vecchio" } };
    expect(parseDraft(JSON.stringify(v2))).toBeNull();
  });
  it("per-user key", () => {
    expect(draftKey("u1")).toBe("intake-draft-u1");
    expect(draftKey("u1")).not.toBe(draftKey("u2"));
  });
  it("clearIntakeDrafts removes every intake draft and nothing else", () => {
    const m = new Map([
      ["intake-draft-u1", "a"],
      ["intake-draft-u2:new", "b"],
      ["intake-draft-web:u3", "legacy"],
      ["sidebar_state", "c"],
    ]);
    const storage = {
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => void m.delete(k),
    };
    clearIntakeDrafts(storage);
    expect([...m.keys()]).toEqual(["sidebar_state"]);
  });
  it("each draft carries its own intakeId, kept across save and reload", () => {
    const a = emptyDraft();
    const b = emptyDraft();
    expect(a.intakeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a.intakeId).not.toBe(b.intakeId);
    expect(newIntakeId()).not.toBe(newIntakeId());
    const d = filled();
    expect(parseDraft(serializeDraft(d, new Date()))!.draft.intakeId).toBe(d.intakeId);
    // an old draft without one (or with garbage) gets a fresh id
    const raw = JSON.parse(serializeDraft(d, new Date()));
    raw.draft.intakeId = "<script>";
    expect(parseDraft(JSON.stringify(raw))!.draft.intakeId).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("empty draft is empty, a typed title or a prefilled customer is not", () => {
    expect(isDraftEmpty(emptyDraft())).toBe(true);
    expect(isDraftEmpty({ ...emptyDraft(), title: "  " })).toBe(true);
    expect(isDraftEmpty({ ...emptyDraft(), title: "A" })).toBe(false);
    expect(isDraftEmpty({ ...emptyDraft(), customer })).toBe(false);
  });
  it("emptyDraft takes the prefill", () => {
    const d = emptyDraft({ customer, categoryIds: ["marketing"], serviceIds: ["seo"], domain: { id: "d1", name: "rossi.it" } });
    expect(d).toMatchObject({ customer, categoryIds: ["marketing"], serviceIds: ["seo"], domain: { id: "d1", name: "rossi.it" }, urgency: "standard" });
  });
});

describe("validateDraft", () => {
  it("required fields have Italian messages next to the field", () => {
    const e = validateDraft(emptyDraft());
    expect(e).toEqual({
      customerId: "Seleziona o crea un cliente",
      title: "Scrivi il nome del progetto",
      categoryIds: "Scegli almeno una categoria",
      description: "Descrivi il brief (almeno 3 caratteri)",
    });
  });
  it("a complete draft is valid; deadline is optional but must be a real day", () => {
    expect(validateDraft(filled())).toEqual({});
    expect(validateDraft(filled({ deadline: "2027-03-15" }))).toEqual({});
    expect(validateDraft(filled({ deadline: "2027-02-30" })).deadline).toBe("Data di consegna non valida");
  });
  it("title is trimmed and capped at 120 characters; a category is required", () => {
    expect(validateDraft(filled({ title: "   " })).title).toBe("Scrivi il nome del progetto");
    expect(validateDraft(filled({ title: "x".repeat(120) })).title).toBeUndefined();
    expect(validateDraft(filled({ title: "x".repeat(121) })).title).toMatch(/al massimo 120/);
    expect(validateDraft(filled({ categoryIds: [] })).categoryIds).toBe("Scegli almeno una categoria");
    expect(validateDraft(filled({ categoryIds: ["marketing"], serviceIds: [] }))).toEqual({});
  });
});

describe("draftToPayload", () => {
  it("is accepted by the server schema; optional fields are omitted when empty", () => {
    const p = draftToPayload(filled({ title: "  Sito  ", description: " brief " }));
    expect(p).toEqual({
      customerId: "c1",
      title: "Sito",
      categoryIds: ["siti_web"],
      serviceIds: ["sito_vetrina"],
      description: "brief",
      urgency: "standard",
    });
    expect(intakeInput.safeParse(p).success).toBe(true);
  });
  it("carries deadline, domain, linked project and assignees", () => {
    const p = draftToPayload(
      filled({
        urgency: "emergenza",
        deadline: "2027-03-15",
        domain: { id: "d1", name: "rossi.it" },
        linkedJob: { id: "j1", code: "PRJ-2026-0001" },
        assigneeIds: ["u1"],
      }),
    );
    expect(p).toMatchObject({ urgency: "emergenza", deadline: "2027-03-15", domainId: "d1", linkedJobId: "j1", assigneeIds: ["u1"] });
  });
});

describe("misc helpers", () => {
  it("intakeTarget and fieldErrorsFromIssues", () => {
    expect(intakeTarget("j1", "open")).toBe("/progetti/j1");
    expect(intakeTarget("j1", "print")).toBe("/progetti/j1?stampa=1");
    expect(intakeTarget("j1", "sign")).toBe("/progetti/j1?firma=1");
    expect(
      fieldErrorsFromIssues([
        { path: ["title"], message: "a" },
        { path: ["title"], message: "b" },
        { path: [], message: "c" },
      ]),
    ).toEqual({ title: "a", form: "c" });
  });
  it("zod messages are Italian", () => {
    const r = customerInput.safeParse({ name: "", email: "x" });
    expect(JSON.stringify(r.error?.issues)).toContain("Il nome è obbligatorio");
    const k = customerInput.safeParse({ name: "A", phone: "1", kind: "azienda" });
    expect(k.error?.issues[0].message).toBe("Inserisci la ragione sociale");
    const w = intakeInput.safeParse({});
    expect(w.success).toBe(false);
    for (const i of w.error?.issues ?? []) expect(i.message).not.toMatch(/Invalid|expected/);
  });
});

describe("submitIntake", () => {
  function setup() {
    const db = createTestDb();
    const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
    const { deps } = testDeps();
    const payload = (o: Partial<IntakeDraft> = {}) => draftToPayload(filled({ customer: { ...customer, id: c.id }, ...o }));
    return { db, c, deps, payload };
  }

  it("creates the project and returns the target url", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, payload(), "print", "u1", deps);
    expect(r).toMatchObject({ ok: true, code: "PRJ-2026-0001" });
    if (r.ok) expect(r.url).toBe(`/progetti/${r.jobId}?stampa=1`);
  });
  it("a repeated intakeId returns the project already created instead of a second one (M3)", () => {
    const { db, deps, payload } = setup();
    db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
    const { deps: d2, notified } = testDeps();
    const id = newIntakeId();
    const first = submitIntake(db, payload(), "open", "u1", d2, id);
    const again = submitIntake(db, payload(), "print", "u1", d2, id);
    expect(first.ok && again.ok).toBe(true);
    if (!first.ok || !again.ok) return;
    expect(again.jobId).toBe(first.jobId);
    expect(again.code).toBe(first.code);
    expect(again.url).toBe(`/progetti/${first.jobId}?stampa=1`);
    expect(db.select().from(job).all()).toHaveLength(1);
    expect(notified).toHaveLength(1);
    // another draft is another project
    const other = submitIntake(db, payload({ title: "Altro sito" }), "open", "u1", deps, newIntakeId());
    expect(other.ok && other.jobId).not.toBe(first.jobId);
  });
  it("intakeId memory: per user, expires after ~10 minutes, ignores malformed ids", () => {
    const { db, payload } = setup();
    const id = newIntakeId();
    let now = new Date("2026-12-02T09:00:00Z");
    const { deps } = testDeps({ now: () => now });
    const p = (title: string) => payload({ title });
    const a = submitIntake(db, p("T1"), "open", "u1", deps, id);
    const otherUser = submitIntake(db, p("T2"), "open", "u2", deps, id);
    expect(a.ok && otherUser.ok && a.jobId !== otherUser.jobId).toBe(true);
    now = new Date("2026-12-02T09:11:00Z");
    const late = submitIntake(db, p("T3"), "open", "u1", deps, id);
    expect(late.ok && a.ok && late.jobId !== a.jobId).toBe(true);
    const bad = submitIntake(db, p("T4"), "open", "u1", deps, "x".repeat(500));
    const bad2 = submitIntake(db, p("T5"), "open", "u1", deps, "x".repeat(500));
    expect(bad.ok && bad2.ok && bad.jobId !== bad2.jobId).toBe(true);
  });
  it("missing customer, title, category and brief are field errors", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, { ...payload(), customerId: "", title: " ", categoryIds: [], serviceIds: [], description: "" }, "open", "u1", deps);
    expect(r).toEqual({
      ok: false,
      fieldErrors: {
        customerId: "Seleziona o crea un cliente",
        title: "Scrivi il nome del progetto",
        categoryIds: "Scegli almeno una categoria",
        description: "Descrivi il brief (almeno 3 caratteri)",
      },
    });
  });
  it("a bad deadline is a field error and nothing is created", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, { ...payload(), deadline: "2027-02-30" }, "open", "u1", deps);
    expect(r).toEqual({ ok: false, fieldErrors: { deadline: "Data di consegna non valida" } });
    expect(db.select().from(job).all()).toHaveLength(0);
  });
  it("unknown customer and unknown linked project are Italian field errors", () => {
    const { db, deps, payload } = setup();
    const r1 = submitIntake(db, { ...payload(), customerId: "nope" }, "open", "u1", deps);
    expect(r1).toEqual({ ok: false, fieldErrors: { customerId: "Cliente non trovato" } });
    const r2 = submitIntake(db, { ...payload(), linkedJobId: "nope" }, "open", "u1", deps);
    expect(r2).toEqual({ ok: false, fieldErrors: { linkedJobId: LINK_MISSING } });
  });

  describe("domain", () => {
    it("a domain of the customer is linked", () => {
      const { db, c, deps, payload } = setup();
      const d = createDomain(db, { customerId: c.id, name: "rossi.it" }, "u1");
      const r = submitIntake(db, { ...payload(), domainId: d.id }, "open", "u1", deps);
      expect(r.ok).toBe(true);
      expect(db.select().from(job).get()!.domainId).toBe(d.id);
    });
    it("a domain of another customer is refused as a field error; a missing one too", () => {
      const { db, deps, payload } = setup();
      const other = createCustomer(db, { name: "Altro Cliente", phone: "320 0000000" });
      const d = createDomain(db, { customerId: other.id, name: "altro.it" }, "u1");
      expect(submitIntake(db, { ...payload(), domainId: d.id }, "open", "u1", deps)).toEqual({
        ok: false,
        fieldErrors: { domainId: "Il dominio non appartiene a questo cliente" },
      });
      expect(submitIntake(db, { ...payload(), domainId: "nope" }, "open", "u1", deps)).toEqual({
        ok: false,
        fieldErrors: { domainId: "Dominio non trovato" },
      });
      expect(db.select().from(job).all()).toHaveLength(0);
    });
    it("customerDomainOptions lists the customer's domains by name", () => {
      const { db, c } = setup();
      const other = createCustomer(db, { name: "Altro Cliente", phone: "320 0000000" });
      createDomain(db, { customerId: c.id, name: "zeta.it" }, "u1");
      createDomain(db, { customerId: c.id, name: "alfa.it" }, "u1");
      createDomain(db, { customerId: other.id, name: "altro.it" }, "u1");
      expect(customerDomainOptions(db, c.id).map((d) => d.name)).toEqual(["alfa.it", "zeta.it"]);
      expect(customerDomainOptions(db, "nope")).toEqual([]);
    });
  });

  describe("linked project", () => {
    function linkSetup() {
      const s = setup();
      const first = submitIntake(s.db, s.payload(), "open", "u1", s.deps);
      if (!first.ok) throw new Error("setup");
      const other = createCustomer(s.db, { name: "Altro Cliente", phone: "320 0000000" });
      return { ...s, firstId: first.jobId, other };
    }
    it("links another project of the same customer, in any category", () => {
      const { db, c, deps, firstId } = linkSetup();
      const mkt = filled({ categoryIds: ["marketing"], serviceIds: ["seo"], customer: { ...customer, id: c.id }, title: "Campagna SEO" });
      const r = submitIntake(db, { ...draftToPayload(mkt), linkedJobId: firstId }, "open", "u1", deps);
      expect(r).toMatchObject({ ok: true, code: "PRJ-2026-0002" });
    });
    it("a project of another customer → LINK_INVALID on linkedJobId", () => {
      const { db, deps, firstId, other, payload } = linkSetup();
      expect(submitIntake(db, { ...payload(), customerId: other.id, linkedJobId: firstId }, "open", "u1", deps)).toEqual({
        ok: false,
        fieldErrors: { linkedJobId: LINK_INVALID },
      });
    });
    it("updateJobDetails applies the same rule (other customer, self, missing)", () => {
      const { db, deps, firstId, other, payload } = linkSetup();
      const second = submitIntake(db, payload({ title: "Secondo" }), "open", "u1", deps);
      const foreign = submitIntake(db, { ...payload(), customerId: other.id }, "open", "u1", deps);
      if (!second.ok || !foreign.ok) throw new Error("setup");
      expect(() => updateJobDetails(db, firstId, { linkedJobId: foreign.jobId }, "u1", deps)).toThrow(LINK_INVALID);
      expect(() => updateJobDetails(db, firstId, { linkedJobId: firstId }, "u1", deps)).toThrow(LINK_INVALID);
      expect(() => updateJobDetails(db, firstId, { linkedJobId: "nope" }, "u1", deps)).toThrow(LINK_MISSING);
      expect(updateJobDetails(db, firstId, { linkedJobId: second.jobId }, "u1", deps).job.linkedJobId).toBe(second.jobId);
      expect(updateJobDetails(db, firstId, { linkedJobId: "" }, "u1", deps).job.linkedJobId).toBeNull();
    });
    it("linkableJobs lists the customer's projects, newest first, except the given one", () => {
      const { db, c, deps, firstId, payload } = linkSetup();
      let t = 1;
      const later = testDeps({ now: () => new Date(Date.UTC(2026, 11, 2, 9, t++)) }).deps;
      const second = submitIntake(db, payload({ title: "Secondo" }), "open", "u1", later);
      if (!second.ok) throw new Error("setup");
      void deps;
      const list = linkableJobs(db, c.id);
      expect(list.map((j) => j.title)).toEqual(["Secondo", "Sito vetrina"]);
      expect(list[0]).toMatchObject({ id: second.jobId, code: "PRJ-2026-0002", status: "brief" });
      expect(typeof list[0].createdAt).toBe("string");
      expect(linkableJobs(db, c.id, { exceptJobId: second.jobId }).map((j) => j.id)).toEqual([firstId]);
      expect(linkableJobs(db, c.id, { limit: 1 })).toHaveLength(1);
      expect(linkableJobs(db, "other")).toEqual([]);
    });
  });

  it("submitCustomer validates and returns a customer option", () => {
    const db = createTestDb();
    expect(submitCustomer(db, { name: "Ditta", phone: "1", kind: "azienda" }, new Date())).toEqual({
      ok: false,
      fieldErrors: { companyName: "Inserisci la ragione sociale" },
    });
    const ok = submitCustomer(db, { name: "Anna", email: "a@b.it" }, new Date());
    expect(ok).toMatchObject({ ok: true, customer: { name: "Anna", email: "a@b.it", kind: "privato" } });
  });
});
