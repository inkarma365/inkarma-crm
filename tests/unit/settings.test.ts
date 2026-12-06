import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { getSettings, updateSettings } from "@/server/settings";
import { STATUSES } from "@/domain/status";

describe("settings", () => {
  it("returns defaults on an empty db", () => {
    const s = getSettings(createTestDb());
    expect(s.company.vat).toBe("02211980384");
    expect(s.staleDays).toBe(7);
    expect(s.custodyDays).toBe(90);
    expect(s.workCopyDays).toBe(30);
  });

  it("deep-merges a patch without touching other fields", () => {
    const db = createTestDb();
    const s = updateSettings(db, { company: { phone: "x" } });
    expect(s.company.phone).toBe("x");
    expect(s.company.vat).toBe("02211980384");
    const again = getSettings(db);
    expect(again.company.phone).toBe("x");
    expect(again.company.vat).toBe("02211980384");
    updateSettings(db, { company: { name: "Y" } });
    expect(getSettings(db).company.phone).toBe("x");
  });

  it("merges nested templates and replaces primitives", () => {
    const db = createTestDb();
    const s = updateSettings(db, { templates: { pronto: { subject: "S" } }, staleDays: 3 });
    expect(s.templates.pronto.subject).toBe("S");
    expect(s.templates.pronto.body.length).toBeGreaterThan(0);
    expect(s.staleDays).toBe(3);
  });

  it("rejects invalid input", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { staleDays: -1 })).toThrow();
    expect(() => updateSettings(db, { staleDays: 1.5 })).toThrow();
    expect(() => updateSettings(db, { company: { phone: 5 as unknown as string } })).toThrow();
    expect(() => updateSettings(db, { bogus: 1 } as never)).toThrow();
    expect(getSettings(db).staleDays).toBe(7);
  });

  it("has a non-empty template for every status", () => {
    const { templates } = getSettings(createTestDb());
    for (const { key } of STATUSES) {
      const t = templates[key];
      expect(t.subject.length).toBeGreaterThan(0);
      expect(t.body.length).toBeGreaterThan(0);
      expect(t.whatsapp.length).toBeGreaterThan(0);
    }
    expect(templates.approvato.emailEnabled).toBe(false);
    expect(templates.pronto.emailEnabled).toBe(true);
  });

  it("quote template has importo and link", () => {
    const { quoteTemplate, templates } = getSettings(createTestDb());
    expect(quoteTemplate.body).toContain("{{importo}}");
    expect(quoteTemplate.body).toContain("{{link}}");
    expect(templates.preventivo_inviato.body).toContain("{{importo}}");
    expect(templates.preventivo_inviato.body).toContain("{{link}}");
  });

  it("draft conditions start with BOZZA and use duration placeholders", () => {
    const { conditions } = getSettings(createTestDb());
    for (const c of [conditions.rd, conditions.re]) {
      expect(c.split("\n")[0]).toBe("BOZZA — testo da far verificare a un legale");
      expect(c).toContain("{{custodyDays}}");
    }
    expect(conditions.rd).toContain("{{workCopyDays}}");
    expect(conditions.rd).toContain("BOZZA");
  });
});

describe("settings validation (Task 15)", () => {
  it("company: VAT 11 digits, valid emails and website, a name", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { company: { vat: "123" } })).toThrow("La partita IVA deve avere 11 cifre");
    expect(() => updateSettings(db, { company: { email: "info-at-x" } })).toThrow("Email non valida");
    expect(() => updateSettings(db, { company: { pec: "pec" } })).toThrow("PEC non valida");
    expect(() => updateSettings(db, { company: { website: "data flow" } })).toThrow("Indirizzo web non valido");
    expect(() => updateSettings(db, { company: { name: "  " } })).toThrow("Inserisci il nome dell'azienda");
    const s = updateSettings(db, { company: { vat: " 01234567890 ", pec: "", website: "" } });
    expect(s.company.vat).toBe("01234567890");
    expect(s.company.pec).toBe("");
    expect(s.company.website).toBe("");
  });

  it("templates: unknown placeholders are rejected in Italian, known ones pass", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { templates: { pronto: { subject: "Ciao {{nome}}" } } })).toThrow(
      "Variabile sconosciuta: {{nome}}",
    );
    expect(() => updateSettings(db, { quoteTemplate: { body: "{{ importo }} {{totale}}" } })).toThrow("{{totale}}");
    expect(() => updateSettings(db, { templates: { pronto: { whatsapp: "{{custodyDays}}" } } })).toThrow();
    const s = updateSettings(db, {
      templates: { pronto: { subject: "{{codice}} {{ cliente }}", body: "{{dispositivo}} {{link}} {{azienda}} {{importo}} {{stato}}" } },
      quoteTemplate: { body: "{{preventivo}} {{importo}}" },
    });
    expect(s.templates.pronto.subject).toBe("{{codice}} {{ cliente }}");
  });

  it("conditions: only the duration placeholders, bounded length", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { conditions: { rd: "Entro {{giorni}} giorni" } })).toThrow("Variabile sconosciuta: {{giorni}}");
    expect(() => updateSettings(db, { conditions: { re: "x".repeat(20_001) } })).toThrow();
    expect(updateSettings(db, { conditions: { rd: "Entro {{custodyDays}} / {{workCopyDays}}" } }).conditions.rd).toContain("{{custodyDays}}");
  });

  it("durations are bounded", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { custodyDays: 0 })).toThrow();
    expect(() => updateSettings(db, { custodyDays: 4000 })).toThrow();
    expect(() => updateSettings(db, { staleDays: 400 })).toThrow();
    expect(updateSettings(db, { custodyDays: 60, workCopyDays: 15, staleDays: 5 })).toMatchObject({ custodyDays: 60, workCopyDays: 15, staleDays: 5 });
  });

  it("updateSettings is transactional: a failing key leaves every key unchanged", () => {
    const db = createTestDb();
    db.$client.exec(
      "CREATE TRIGGER no_templates BEFORE INSERT ON setting WHEN NEW.key = 'templates' BEGIN SELECT RAISE(ABORT, 'boom'); END;",
    );
    expect(() => updateSettings(db, { company: { phone: "000" }, templates: { pronto: { subject: "S" } } })).toThrow();
    expect(getSettings(db).company.phone).toBe("+39 351 335 7923");
  });
});

describe("placeholders", () => {
  it("unknownPlaceholders lists each unknown name once", async () => {
    const { unknownPlaceholders, MESSAGE_VARS } = await import("@/domain/settings-validation");
    const known = MESSAGE_VARS.map((v) => v.key);
    expect(known).toEqual([
      "cliente",
      "codice",
      "dispositivo",
      "link",
      "azienda",
      "importo",
      "stato",
      "preventivo",
    ]);
    expect(unknownPlaceholders("{{a}} {{ b }} {{a}} {{cliente}}", known)).toEqual(["a", "b"]);
    expect(unknownPlaceholders("nessuna", known)).toEqual([]);
  });
});
