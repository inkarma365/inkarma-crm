import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { getSettings, updateSettings } from "@/server/settings";
import { STATUSES } from "@/domain/status";

describe("settings", () => {
  it("returns defaults on an empty db", () => {
    const s = getSettings(createTestDb());
    expect(s.company.vat).toBe("02211980384");
    expect(s.staleDays).toBe(7);
    expect("custodyDays" in s).toBe(false);
    expect("workCopyDays" in s).toBe(false);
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
    const s = updateSettings(db, { templates: { in_sviluppo: { subject: "S" } }, staleDays: 3 });
    expect(s.templates.in_sviluppo.subject).toBe("S");
    expect(s.templates.in_sviluppo.body.length).toBeGreaterThan(0);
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
    for (const k of ["analisi", "approvato", "rifiutato"] as const) expect(templates[k].emailEnabled).toBe(false);
    for (const k of ["brief", "proposta_inviata", "in_sviluppo", "in_revisione", "online", "chiuso", "annullato"] as const) {
      expect(templates[k].emailEnabled).toBe(true);
    }
  });

  it("quote template has importo and link", () => {
    const { quoteTemplate, templates } = getSettings(createTestDb());
    expect(quoteTemplate.body).toContain("{{importo}}");
    // the link is the email button, not part of the text
    expect(quoteTemplate.body).not.toContain("{{link}}");
    expect(templates.proposta_inviata.body).toContain("{{importo}}");
    expect(templates.proposta_inviata.whatsapp).toContain("{{link}}");
  });

  it("draft conditions start with BOZZA and only use the company placeholder", () => {
    const { conditions } = getSettings(createTestDb());
    expect(Object.keys(conditions)).toEqual(["text"]);
    const c = conditions.text;
    expect(c.split("\n")[0]).toBe("BOZZA — testo da far verificare a un legale");
    expect(c).toContain("{{ragioneSociale}}");
    expect(c).not.toContain("{{custodyDays}}");
  });

  it("legacy stored keys are ignored on read, without throwing", () => {
    const db = createTestDb();
    const put = (key: string, value: unknown) =>
      db.$client.prepare("INSERT INTO setting (key, value) VALUES (?, ?)").run(key, JSON.stringify(value));
    put("custodyDays", 90);
    put("workCopyDays", 30);
    put("conditions", { rd: "vecchio", re: "vecchio", web: "Condizioni {{ragioneSociale}}" });
    put("templates", { pronto: { subject: "x" }, in_diagnosi: { subject: "y" }, online: { subject: "Online" } });
    const s = getSettings(db);
    expect("custodyDays" in s).toBe(false);
    // the legacy {web, mkt} row reads as one text (the web text; no marketing text stored)
    expect(Object.keys(s.conditions)).toEqual(["text"]);
    expect(s.conditions.text).toBe("Condizioni {{ragioneSociale}}");
    expect(Object.keys(s.templates)).not.toContain("pronto");
    expect(s.templates.online.subject).toBe("Online");
    // a later update still works on top of the legacy row
    expect(updateSettings(db, { staleDays: 5 }).staleDays).toBe(5);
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

  it("company.privacyUrl: https or empty, default is the site privacy page", () => {
    const db = createTestDb();
    expect(getSettings(db).company.privacyUrl).toBe("https://www.inkarma.it/privacy.html");
    for (const bad of ["http://inkarma.it/privacy", "javascript:alert(1)", "privacy", "https://localhost"]) {
      expect(() => updateSettings(db, { company: { privacyUrl: bad } }), bad).toThrow("Indirizzo non valido");
    }
    expect(updateSettings(db, { company: { privacyUrl: " https://example.it/privacy " } }).company.privacyUrl).toBe("https://example.it/privacy");
    expect(updateSettings(db, { company: { privacyUrl: "" } }).company.privacyUrl).toBe("");
  });

  it("quote: default VAT 22 with an empty note; vatRate is an integer 0-30", () => {
    const db = createTestDb();
    expect(getSettings(db).quote).toMatchObject({ vatRate: 22, amountNote: "", validityDays: 30 });
    expect(() => updateSettings(db, { quote: { vatRate: 31 } })).toThrow();
    expect(() => updateSettings(db, { quote: { vatRate: 4.5 } })).toThrow();
    expect(updateSettings(db, { quote: { vatRate: 0 } }).quote.vatRate).toBe(0);
  });

  it("templates: unknown placeholders are rejected in Italian, known ones pass", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { templates: { online: { subject: "Ciao {{nome}}" } } })).toThrow(
      "Variabile sconosciuta: {{nome}}",
    );
    expect(() => updateSettings(db, { templates: { online: { body: "Il {{dispositivo}} è pronto" } } })).toThrow(
      "Il segnaposto {{dispositivo}} non esiste più: usa {{progetto}}",
    );
    expect(() => updateSettings(db, { quoteTemplate: { body: "{{ importo }} {{totale}}" } })).toThrow("{{totale}}");
    expect(() => updateSettings(db, { templates: { online: { whatsapp: "{{custodyDays}}" } } })).toThrow();
    const s = updateSettings(db, {
      templates: {
        online: {
          subject: "{{codice}} {{ cliente }}",
          body: "{{progetto}} {{tipo}} {{linea}} {{link}} {{azienda}} {{importo}} {{stato}} {{consegna}}",
        },
      },
      quoteTemplate: { body: "{{preventivo}} {{importo}}" },
    });
    expect(s.templates.online.subject).toBe("{{codice}} {{ cliente }}");
  });

  it("conditions: only {{ragioneSociale}}, bounded length", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { conditions: { text: "Entro {{giorni}} giorni" } })).toThrow("Variabile sconosciuta: {{giorni}}");
    expect(() => updateSettings(db, { conditions: { text: "x".repeat(20_001) } })).toThrow();
    expect(() => updateSettings(db, { conditions: { rd: "x" } } as never)).toThrow();
    expect(updateSettings(db, { conditions: { text: "Titolare: {{ragioneSociale}}" } }).conditions.text).toContain("{{ragioneSociale}}");
  });

  it("durations are bounded", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { staleDays: 0 })).toThrow();
    expect(() => updateSettings(db, { staleDays: 400 })).toThrow();
    expect(() => updateSettings(db, { custodyDays: 60 } as never)).toThrow();
    expect(updateSettings(db, { staleDays: 5 })).toMatchObject({ staleDays: 5 });
  });

  it("updateSettings is transactional: a failing key leaves every key unchanged", () => {
    const db = createTestDb();
    db.$client.exec(
      "CREATE TRIGGER no_templates BEFORE INSERT ON setting WHEN NEW.key = 'templates' BEGIN SELECT RAISE(ABORT, 'boom'); END;",
    );
    expect(() => updateSettings(db, { company: { phone: "000" }, templates: { online: { subject: "S" } } })).toThrow();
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
      "progetto",
      "tipo",
      "linea",
      "link",
      "link_progetto",
      "azienda",
      "importo",
      "preventivo",
      "stato",
      "consegna",
    ]);
    expect(unknownPlaceholders("{{a}} {{ b }} {{a}} {{cliente}}", known)).toEqual(["a", "b"]);
    expect(unknownPlaceholders("nessuna", known)).toEqual([]);
  });
});
