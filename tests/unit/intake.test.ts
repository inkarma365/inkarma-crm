import { beforeAll, describe, expect, it } from "vitest";
import { job, user } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import {
  clearIntakeDrafts,
  draftKey,
  draftToPayload,
  emptyDraft,
  fieldErrorsFromIssues,
  intakeTarget,
  isDraftEmpty,
  newDevice,
  newIntakeId,
  parseDraft,
  serializeDraft,
  validateDraft,
  type IntakeDraft,
} from "@/domain/intake";
import { createCustomer, customerInput } from "@/server/customers";
import { linkableRecoveryJobs, submitCustomer, submitIntake } from "@/server/intake";
import { intakeInput, LINK_INVALID, LINK_MISSING, updateJobDetails } from "@/server/jobs";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

const customer = { id: "c1", kind: "privato" as const, name: "Mario", companyName: null, phone: "333", email: null, addressParts: null, addressText: null };

function filled(o: Partial<IntakeDraft> = {}): IntakeDraft {
  const d = emptyDraft("rd");
  return {
    ...d,
    customer,
    deviceType: "hdd",
    devices: [{ ...newDevice(), serial: "wd123" }],
    description: "Non si avvia",
    ...o,
  };
}

describe("draft (de)serialization", () => {
  it("never stores the RD password", () => {
    const raw = serializeDraft(filled({ secret: "segretissima" }), new Date("2026-12-02T10:00:00Z"));
    expect(raw).not.toContain("segretissima");
    expect(raw).not.toContain('"secret"');
    const back = parseDraft(raw, "rd")!;
    expect(back.draft.secret).toBe("");
    expect(back.draft.devices[0].serial).toBe("wd123");
    expect(back.draft.customer?.name).toBe("Mario");
    expect(back.savedAt.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
  it("rejects corrupt data, other workspace and unknown types", () => {
    expect(parseDraft(null, "rd")).toBeNull();
    expect(parseDraft("{nope", "rd")).toBeNull();
    expect(parseDraft(serializeDraft(filled(), new Date()), "re")).toBeNull();
    const raw = serializeDraft(filled({ deviceType: "console" }), new Date());
    expect(parseDraft(raw, "rd")!.draft.deviceType).toBe("");
  });
  it("keeps duplicate choices and per-workspace key", () => {
    const raw = serializeDraft(filled({ devices: [{ ...newDevice(), serial: "X", sameAsDeviceId: "dev1" }] }), new Date());
    expect(parseDraft(raw, "rd")!.draft.devices[0].sameAsDeviceId).toBe("dev1");
    expect(draftKey("re", "u1")).toBe("intake-draft-re:u1");
    expect(draftKey("re", "u1")).not.toBe(draftKey("re", "u2"));
  });
  it("clearIntakeDrafts removes every intake draft and nothing else", () => {
    const m = new Map([
      ["intake-draft-rd:u1", "a"],
      ["intake-draft-re:u2", "b"],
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
    const a = emptyDraft("rd");
    const b = emptyDraft("rd");
    expect(a.intakeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a.intakeId).not.toBe(b.intakeId);
    expect(newIntakeId()).not.toBe(newIntakeId());
    const d = filled();
    expect(parseDraft(serializeDraft(d, new Date()), "rd")!.draft.intakeId).toBe(d.intakeId);
    // an old draft without one (or with garbage) gets a fresh id
    const raw = JSON.parse(serializeDraft(d, new Date()));
    raw.draft.intakeId = "<script>";
    expect(parseDraft(JSON.stringify(raw), "rd")!.draft.intakeId).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("empty draft is empty, a typed serial is not", () => {
    expect(isDraftEmpty(emptyDraft("rd"))).toBe(true);
    expect(isDraftEmpty({ ...emptyDraft("rd"), devices: [{ ...newDevice(), serial: "A" }] })).toBe(false);
  });
});

describe("validateDraft", () => {
  it("required fields have Italian messages next to the field", () => {
    const e = validateDraft(emptyDraft("rd"));
    expect(e.customerId).toBe("Seleziona o crea un cliente");
    expect(e["devices.0.serial"]).toBe("Il seriale è obbligatorio");
    expect(e.deviceType).toBe("Scegli il tipo di dispositivo");
    expect(e.description).toMatch(/Descrivi il problema/);
  });
  it("0000 is a valid serial; repeated serial and pending duplicate choice are not", () => {
    expect(validateDraft(filled({ devices: [{ ...newDevice(), serial: "0000" }] }))).toEqual({});
    const two = filled({ deviceType: "nas", devices: [{ ...newDevice(), serial: "a1" }, { ...newDevice(), serial: " A1" }] });
    expect(validateDraft(two)["devices.1.serial"]).toBe("Seriale duplicato nella stessa pratica");
    expect(validateDraft(filled(), [0])["devices.0.serial"]).toBe("Indica se è lo stesso dispositivo o un altro");
  });
});

describe("draftToPayload", () => {
  it("is accepted by the server schema, with positions and type on every disk", () => {
    const d = filled({
      deviceType: "nas",
      devices: [{ ...newDevice(), serial: "S1" }, { ...newDevice(), serial: "S2", differentDevice: true }],
      secret: " pw ",
      intakeMode: "banco",
      tracking: "ignored",
    });
    const p = draftToPayload(d);
    expect(p.devices.map((x) => [x.type, x.position, x.differentDevice])).toEqual([
      ["nas", 1, undefined],
      ["nas", 2, true],
    ]);
    expect(p.secret).toBe("pw");
    expect(p.tracking).toBeUndefined();
    expect(intakeInput.safeParse(p).success).toBe(true);
  });
  it("single-device types send one device; RE drops RD-only fields; link only for PCB", () => {
    const rd = draftToPayload(filled({ devices: [{ ...newDevice(), serial: "A" }, { ...newDevice(), serial: "B" }] }));
    expect(rd.devices).toHaveLength(1);
    const re = draftToPayload({
      ...filled({ workspace: "re", deviceType: "console", priorityData: "x", linkedJob: { id: "j", code: "RD-1" } }),
    });
    expect(re.priorityData).toBeUndefined();
    expect(re.linkedJobId).toBeUndefined();
    const pcb = draftToPayload(filled({ workspace: "re", deviceType: "pcb_hdd_ssd", linkedJob: { id: "j", code: "RD-1" } }));
    expect(pcb.linkedJobId).toBe("j");
  });
});

describe("misc helpers", () => {
  it("intakeTarget and fieldErrorsFromIssues", () => {
    expect(intakeTarget("j1", "open")).toBe("/pratiche/j1");
    expect(intakeTarget("j1", "print")).toBe("/pratiche/j1?stampa=1");
    expect(intakeTarget("j1", "sign")).toBe("/pratiche/j1?firma=1");
    expect(
      fieldErrorsFromIssues([
        { path: ["devices", 0, "serial"], message: "a" },
        { path: ["devices", 0, "serial"], message: "b" },
        { path: [], message: "c" },
      ]),
    ).toEqual({ "devices.0.serial": "a", form: "c" });
  });
  it("intakeInput itself requires a serial on every device (\"0000\" = none)", () => {
    const base = draftToPayload(filled());
    for (const serial of ["", "  ", "\u200B"]) {
      const r = intakeInput.safeParse({ ...base, devices: [{ type: "hdd", serial }] });
      expect(r.success).toBe(false);
      expect(fieldErrorsFromIssues(r.error!.issues)).toEqual({ "devices.0.serial": "Il seriale è obbligatorio" });
    }
    const missing = intakeInput.safeParse({ ...base, devices: [{ type: "hdd" }] });
    expect(fieldErrorsFromIssues(missing.error!.issues)).toEqual({ "devices.0.serial": "Il seriale è obbligatorio" });
    expect(intakeInput.safeParse({ ...base, devices: [{ type: "hdd", serial: "0000" }] }).success).toBe(true);
  });
  it("zod messages are Italian", () => {
    const r = customerInput.safeParse({ name: "", email: "x" });
    expect(JSON.stringify(r.error?.issues)).toContain("Il nome è obbligatorio");
    const k = customerInput.safeParse({ name: "A", phone: "1", kind: "azienda" });
    expect(k.error?.issues[0].message).toBe("Inserisci la ragione sociale");
    const w = intakeInput.safeParse({});
    for (const i of w.error?.issues ?? []) expect(i.message).not.toMatch(/Invalid|expected/);
  });
});

describe("submitIntake", () => {
  function setup() {
    const db = createTestDb();
    const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
    const { deps } = testDeps();
    const payload = (o: object = {}) =>
      draftToPayload(filled({ customer: { ...customer, id: c.id }, ...o }));
    return { db, c, deps, payload };
  }

  it("creates the job and returns the target url", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, payload(), "print", "u1", deps);
    expect(r).toMatchObject({ ok: true, code: "RD-2026-0001" });
    if (r.ok) expect(r.url).toBe(`/pratiche/${r.jobId}?stampa=1`);
  });
  it("a repeated intakeId returns the job already created instead of a second one (M3)", () => {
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
    expect(again.url).toBe(`/pratiche/${first.jobId}?stampa=1`);
    expect(db.select().from(job).all()).toHaveLength(1);
    expect(notified).toHaveLength(1);
    // another draft is another job
    const other = submitIntake(db, payload({ devices: [{ ...newDevice(), serial: "OTHER1" }] }), "open", "u1", deps, newIntakeId());
    expect(other.ok && other.jobId).not.toBe(first.jobId);
  });
  it("intakeId memory: per user, expires after ~10 minutes, ignores malformed ids", () => {
    const { db, payload } = setup();
    const id = newIntakeId();
    let now = new Date("2026-12-02T09:00:00Z");
    const { deps } = testDeps({ now: () => now });
    const p = (serial: string) => payload({ devices: [{ ...newDevice(), serial }] });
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
  it("empty serial and missing customer are field errors", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, { ...payload(), customerId: "", devices: [{ type: "hdd", serial: " " }] }, "open", "u1", deps);
    expect(r).toEqual({
      ok: false,
      fieldErrors: { customerId: "Seleziona o crea un cliente", "devices.0.serial": "Il seriale è obbligatorio" },
    });
  });
  it("duplicate serial returns the check payload for that device", () => {
    const { db, deps, payload } = setup();
    submitIntake(db, payload(), "open", "u1", deps);
    const r = submitIntake(
      db,
      payload({ deviceType: "nas", devices: [{ ...newDevice(), serial: "NEW1" }, { ...newDevice(), serial: "WD123" }] }),
      "open",
      "u1",
      deps,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.duplicate?.deviceIndex).toBe(1);
    expect(r.duplicate?.existing.existing?.jobs[0].code).toBe("RD-2026-0001");
    expect(typeof r.duplicate?.existing.existing?.jobs[0].createdAt).toBe("string");
  });
  it("typed DF code is a field error on that device", () => {
    const { db, deps, payload } = setup();
    const r = submitIntake(db, payload({ devices: [{ ...newDevice(), serial: "DF-999999" }] }), "open", "u1", deps);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fieldErrors?.["devices.0.serial"]).toMatch(/Nessun seriale/);
  });
  it("unknown customer and unknown linked job are Italian field errors", () => {
    const { db, deps, payload } = setup();
    const r1 = submitIntake(db, { ...payload(), customerId: "nope" }, "open", "u1", deps);
    expect(r1).toEqual({ ok: false, fieldErrors: { customerId: "Cliente non trovato" } });
    const r2 = submitIntake(db, { ...payload(), linkedJobId: "nope" }, "open", "u1", deps);
    expect(r2).toEqual({ ok: false, fieldErrors: { linkedJobId: "La pratica collegata non esiste" } });
  });
  it("linkable recovery jobs list RD jobs of the customer", () => {
    const { db, c, deps, payload } = setup();
    submitIntake(db, payload(), "open", "u1", deps);
    const list = linkableRecoveryJobs(db, c.id);
    expect(list.map((j) => [j.code, j.devices])).toEqual([["RD-2026-0001", "HDD"]]);
    expect(linkableRecoveryJobs(db, "other")).toEqual([]);
  });
  describe("linked job (PCB repair ↔ recovery)", () => {
    function linkSetup() {
      const s = setup();
      const rdJob = submitIntake(s.db, s.payload(), "open", "u1", s.deps);
      if (!rdJob.ok) throw new Error("setup");
      const other = createCustomer(s.db, { name: "Altro Cliente", phone: "320 0000000" });
      const re = (o: object = {}) => ({
        ...draftToPayload(
          filled({
            workspace: "re",
            customer: { ...customer, id: s.c.id },
            deviceType: "pcb_hdd_ssd",
            devices: [{ ...newDevice(), serial: `PCB${Math.random()}` }],
          }),
        ),
        ...o,
      });
      return { ...s, rdJobId: rdJob.jobId, other, re };
    }
    it("RE intake links an RD job of the same customer", () => {
      const { db, deps, rdJobId, re } = linkSetup();
      const r = submitIntake(db, re({ linkedJobId: rdJobId }), "open", "u1", deps);
      expect(r).toMatchObject({ ok: true, code: "RE-2026-0001" });
    });
    it("missing job → LINK_MISSING on linkedJobId", () => {
      const { db, deps, re } = linkSetup();
      expect(submitIntake(db, re({ linkedJobId: "nope" }), "open", "u1", deps)).toEqual({
        ok: false,
        fieldErrors: { linkedJobId: LINK_MISSING },
      });
    });
    it("job of another customer → LINK_INVALID", () => {
      const { db, deps, rdJobId, other, re } = linkSetup();
      expect(submitIntake(db, re({ customerId: other.id, linkedJobId: rdJobId }), "open", "u1", deps)).toEqual({
        ok: false,
        fieldErrors: { linkedJobId: LINK_INVALID },
      });
    });
    it("same workspace (RD → RD) → LINK_INVALID", () => {
      const { db, deps, rdJobId, payload } = linkSetup();
      const r = submitIntake(
        db,
        { ...payload({ devices: [{ ...newDevice(), serial: "OTHER1" }] }), linkedJobId: rdJobId },
        "open",
        "u1",
        deps,
      );
      expect(r).toEqual({ ok: false, fieldErrors: { linkedJobId: LINK_INVALID } });
    });
    it("updateJobDetails applies the same rule (other customer, same workspace, self) and accepts RD → RE", () => {
      const { db, deps, rdJobId, other, re } = linkSetup();
      const reOk = submitIntake(db, re(), "open", "u1", deps);
      const reOther = submitIntake(db, re({ customerId: other.id }), "open", "u1", deps);
      if (!reOk.ok || !reOther.ok) throw new Error("setup");
      expect(() => updateJobDetails(db, rdJobId, { linkedJobId: reOther.jobId }, "u1", deps)).toThrow(LINK_INVALID);
      expect(() => updateJobDetails(db, rdJobId, { linkedJobId: rdJobId }, "u1", deps)).toThrow(LINK_INVALID);
      expect(() => updateJobDetails(db, rdJobId, { linkedJobId: "nope" }, "u1", deps)).toThrow(LINK_MISSING);
      expect(updateJobDetails(db, rdJobId, { linkedJobId: reOk.jobId }, "u1", deps).job.linkedJobId).toBe(reOk.jobId);
      expect(updateJobDetails(db, rdJobId, { linkedJobId: "" }, "u1", deps).job.linkedJobId).toBeNull();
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

describe("draft versions", () => {
  it("drops drafts of an unknown version", () => {
    const d = filled({ intakeMode: "corriere", tracking: "1Z999" });
    const raw = JSON.parse(serializeDraft(d, new Date("2026-12-02T10:00:00Z")));
    expect(parseDraft(JSON.stringify(raw), "rd")!.draft.tracking).toBe("1Z999");
    expect(parseDraft(JSON.stringify({ ...raw, v: 99 }), "rd")).toBeNull();
  });
});
