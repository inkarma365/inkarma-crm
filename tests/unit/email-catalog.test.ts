import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { MESSAGE_KEYS, placeholderError, RENEWAL_KEYS } from "@/domain/settings-validation";
import { STATUSES } from "@/domain/status";
import { EMAIL_KINDS, findEmailKind } from "@/server/email/catalog";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

const BASE = "https://crm.example.it";
const settings = DEFAULT_SETTINGS;

describe("email kinds", () => {
  it("lists the 10 statuses, the proposal, the fixed emails and the renewal reminder", () => {
    expect(EMAIL_KINDS.map((k) => k.key)).toEqual([
      ...STATUSES.map((s) => s.key),
      "quote",
      "receipt",
      "sign",
      "share",
      "team",
      "renewal",
      "overdue",
    ]);
    expect(EMAIL_KINDS.filter((k) => !k.editable).map((k) => k.key)).toEqual(["receipt", "sign", "share", "team"]);
    expect(findEmailKind("nope")).toBeUndefined();
  });

  it.each(EMAIL_KINDS.map((k) => [k.key, k] as const))("%s builds subject, html and text from sample data", (_key, kind) => {
    const mail = kind.build(settings, { baseUrl: BASE });
    expect(mail.subject.trim()).not.toBe("");
    expect(mail.subject).not.toMatch(/[\r\n]|\{\{/);
    expect(mail.html).toContain("<!doctype html>");
    expect(mail.html).not.toContain("{{");
    expect(mail.text).not.toContain("{{");
    expect(mail.text.trim().length).toBeGreaterThan(40);
    const fullText = `${mail.subject}\n${mail.text}`;
    expect(fullText).not.toMatch(/Dataflow|dispositivo|pratica|riconsegn|custodia|seriale/i);
    if (kind.audience === "cliente" && kind.key !== "renewal" && kind.key !== "overdue") {
      expect(fullText).toMatch(/Mario Rossi|Gentile|Buongiorno/);
    }
  });

  it("every customer email has its button URL in the html and in the text", () => {
    const expected: Record<string, [string, string]> = {
      brief: ["Segui il progetto", `${BASE}/s/esempio`],
      in_revisione: ["Segui il progetto", `${BASE}/s/esempio`],
      online: ["Segui il progetto", `${BASE}/s/esempio`],
      proposta_inviata: ["Vedi e approva la proposta", `${BASE}/s/esempio`],
      quote: ["Apri il preventivo", `${BASE}/preventivo-esempio`],
      receipt: ["Segui il progetto", `${BASE}/s/esempio`],
      sign: ["Firma la scheda progetto", `${BASE}/firma/esempio`],
      share: ["Scarica i file", `${BASE}/t/esempio`],
      team: ["Apri nel CRM", `${BASE}/progetti/esempio`],
    };
    for (const [key, [label, url]] of Object.entries(expected)) {
      const mail = findEmailKind(key)!.build(settings, { baseUrl: BASE });
      expect(mail.html, key).toContain(`href="${url}"`);
      expect(mail.html, key).toContain(`>${label}</a>`);
      expect(mail.text, key).toContain(url);
    }
  });

  it("the renewal reminder has no button but the agency contacts in the footer", () => {
    const mail = findEmailKind("renewal")!.build(settings, { baseUrl: BASE });
    expect(mail.html).not.toContain("bgcolor=\"#5b2be0\"><a");
    expect(mail.text).toContain("Dominio esempio.it");
    expect(mail.text).toContain("+ IVA");
    expect(mail.text).toContain(settings.company.email);
  });

  it("the share email lists the files and the expiry but never a password", () => {
    const mail = findEmailKind("share")!.build(settings, { baseUrl: BASE });
    expect(mail.text).toContain("Home-bozza.pdf");
    expect(mail.text).toContain("disponibile fino al");
    expect(mail.text).toContain("protetto da password");
  });

  it("the team notification footer says it is automatic", () => {
    const mail = findEmailKind("team")!.build(settings, { baseUrl: BASE });
    expect(mail.text).toContain("Notifica automatica del CRM inKarma");
  });

  it("renders the unsaved draft instead of the saved text", () => {
    const mail = findEmailKind("in_revisione")!.build(settings, {
      baseUrl: BASE,
      draft: { subject: "Prova {{codice}}", body: "Ciao {{cliente}}, <b>nuovo</b> testo" },
    });
    expect(mail.subject).toBe("Prova WEB-2026-0001");
    expect(mail.text).toContain("Ciao Mario Rossi, <b>nuovo</b> testo");
    expect(mail.html).toContain("&lt;b&gt;nuovo&lt;/b&gt;");
    expect(mail.html).not.toContain("<b>nuovo");
    const quote = findEmailKind("quote")!.build(settings, { baseUrl: BASE, draft: { body: "Solo {{importo}}" } });
    expect(quote.text).toContain("Solo 2.400,00");
    expect(quote.subject).toBe("Proposta per «Nuovo sito Rossi Arredamenti» — WEB-2026-0001");
  });
});

describe("default texts", () => {
  it("email defaults follow the design: off only for analisi, approvato, rifiutato", () => {
    const off = STATUSES.filter((s) => !settings.templates[s.key].emailEnabled).map((s) => s.key);
    expect(off).toEqual(["analisi", "approvato", "rifiutato"]);
  });

  it("every default template and the proposal only use known placeholders and have a WhatsApp text", () => {
    for (const s of STATUSES) {
      const t = settings.templates[s.key];
      for (const text of [t.subject, t.body, t.whatsapp]) {
        expect(placeholderError(text, MESSAGE_KEYS), `${s.key}: ${text}`).toBeNull();
      }
      expect(t.whatsapp.trim()).not.toBe("");
      expect(t.body).toMatch(/^Gentile \{\{cliente\}\},/);
      expect(t.body).toMatch(/Il team di \{\{azienda\}\}$/);
      expect(t.whatsapp).toContain("{{azienda}}");
    }
    const q = settings.quoteTemplate;
    // what is saved goes through the same validation as an admin edit
    const db = createTestDb();
    expect(() => updateSettings(db, { templates: settings.templates, quoteTemplate: q, renewals: settings.renewals })).not.toThrow();
    for (const f of [q.subject, q.body, settings.renewals.subject, settings.renewals.body]) {
      expect(f).not.toMatch(/Dataflow|dispositivo|pratica/i);
    }
    expect(placeholderError(settings.renewals.body, RENEWAL_KEYS)).toBeNull();
    expect(settings.renewals.body).toContain("Se ha già provveduto, può ignorare questo messaggio");
  });

  it("rejects unknown placeholders, {{dispositivo}} included, with a clear message", () => {
    expect(placeholderError("Il {{dispositivo}} è pronto", MESSAGE_KEYS)).toMatch(/non esiste più/);
    expect(() => updateSettings(createTestDb(), { quoteTemplate: { subject: "x", body: "Il {{dispositivo}}" } })).toThrow(/dispositivo/);
    expect(placeholderError("Ciao {{nome}}", MESSAGE_KEYS)).toMatch(/nome/);
    expect(placeholderError("Ciao {{cliente}} {{progetto}} {{consegna}}", MESSAGE_KEYS)).toBeNull();
    expect(placeholderError("{{progetto}}", RENEWAL_KEYS)).not.toBeNull();
  });
});
