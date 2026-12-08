import { z } from "zod";
import { MODEL_SLUG } from "./mail/types";
import { isTime } from "./rome-time";
import { TICKET_ANTIBOT_LEVELS, TICKET_CATEGORIES, TICKET_LIMITS } from "./tickets/types";

/** Placeholders available in status/quote messages (filled by `jobMessageContext` in server/status.ts). */
export const MESSAGE_VARS = [
  { key: "cliente", label: "Nome del cliente (o ragione sociale)" },
  { key: "codice", label: "Codice progetto" },
  { key: "progetto", label: "Nome del progetto" },
  { key: "tipo", label: "Servizi del progetto (vuoto se nessuno)" },
  { key: "linea", label: "Categorie del progetto (Siti web, Marketing…)" },
  { key: "link", label: "Link della pagina del preventivo (negli altri messaggi: del progetto)" },
  { key: "link_progetto", label: "Link alla pagina del progetto" },
  { key: "azienda", label: "Nome dell'azienda" },
  { key: "importo", label: "Importo della proposta (azienda: «… + IVA», privato: «… IVA inclusa»)" },
  { key: "preventivo", label: "Descrizione della proposta" },
  { key: "stato", label: "Stato del progetto" },
  { key: "consegna", label: "Consegna prevista (vuoto se non indicata)" },
] as const;

export const RENEWAL_VARS = [
  { key: "cliente", label: "Nome del cliente (o ragione sociale)" },
  { key: "azienda", label: "Nome dell'azienda" },
  { key: "scadenza", label: "Data di scadenza" },
  { key: "giorni", label: "Giorni mancanti alla scadenza" },
  { key: "elenco", label: "Voci in scadenza e relativi importi" },
  { key: "totale", label: "Totale degli importi noti" },
] as const;

export const RENEWAL_KEYS = RENEWAL_VARS.map((v) => v.key);

/** Placeholders available in the conditions printed on the project sheet. */
export const CONDITION_VARS = [{ key: "ragioneSociale", label: "Ragione sociale dell'azienda" }] as const;

export const MESSAGE_KEYS: string[] = MESSAGE_VARS.map((v) => v.key);
export const CONDITION_KEYS: string[] = CONDITION_VARS.map((v) => v.key);

export const CONDITIONS_MAX = 20_000;
export const SUBJECT_MAX = 200;
export const BODY_MAX = 5_000;
export const WHATSAPP_MAX = 1_000;
export const DAYS_LIMITS = {
  staleDays: { min: 1, max: 365 },
} as const;

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Names of the `{{placeholders}}` in `text` that are not in `allowed`, each once, in order. */
export function unknownPlaceholders(text: string, allowed: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1];
    if (!allowed.includes(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** The placeholder of the repair-shop CRM this one descends from: refused with its own message. */
export const REMOVED_PLACEHOLDER_MESSAGE = "Il segnaposto {{dispositivo}} non esiste più: usa {{progetto}}";

/** Italian message for unknown placeholders, or null when all are known. */
export function placeholderError(text: string, allowed: readonly string[]): string | null {
  const bad = unknownPlaceholders(text, allowed);
  if (bad.length === 0) return null;
  if (bad.includes("dispositivo")) return REMOVED_PLACEHOLDER_MESSAGE;
  const list = bad.map((b) => `{{${b}}}`).join(", ");
  return bad.length === 1 ? `Variabile sconosciuta: ${list}` : `Variabili sconosciute: ${list}`;
}

/** A string field that may only use the given placeholders. */
export function templateText(allowed: readonly string[], max: number) {
  return z
    .string()
    .max(max, `Testo troppo lungo (massimo ${max} caratteri)`)
    .superRefine((v, ctx) => {
      const msg = placeholderError(v, allowed);
      if (msg) ctx.addIssue({ code: "custom", message: msg });
    });
}

const trimmed = (max = 200) => z.string().trim().max(max, `Massimo ${max} caratteri`);
const optionalEmail = (msg: string) =>
  trimmed().refine((v) => v === "" || z.email().safeParse(v).success, msg);

/** Company fields: light validation, shared by the form (client) and `updateSettings` (server). */
export const companyFields = {
  name: trimmed(120).min(1, "Inserisci il nome dell'azienda"),
  legalName: trimmed(200),
  vat: trimmed().refine((v) => /^\d{11}$/.test(v), "La partita IVA deve avere 11 cifre"),
  rea: trimmed(60),
  address: trimmed(300),
  phone: trimmed(60),
  email: optionalEmail("Email non valida"),
  pec: optionalEmail("PEC non valida"),
  website: trimmed().refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, "Indirizzo web non valido (es. https://inkarma.it)"),
  privacyUrl: trimmed(300).refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return u.protocol === "https:" && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, "Indirizzo non valido: deve iniziare con https://"),
};

export const companySchema = z.object(companyFields);

export const COMPANY_LABELS: Record<keyof typeof companyFields, string> = {
  name: "Nome commerciale",
  legalName: "Ragione sociale",
  vat: "Partita IVA",
  rea: "REA",
  address: "Sede",
  phone: "Telefono",
  email: "Email",
  pec: "PEC",
  website: "Sito web",
  privacyUrl: "Informativa privacy (link)",
};

export const daysField = (k: keyof typeof DAYS_LIMITS) =>
  z
    .number({ error: "Inserisci un numero di giorni" })
    .int("Inserisci un numero intero di giorni")
    .min(DAYS_LIMITS[k].min, `Almeno ${DAYS_LIMITS[k].min} giorno`)
    .max(DAYS_LIMITS[k].max, `Al massimo ${DAYS_LIMITS[k].max} giorni`);

const integerBetween = (min: number, max: number) =>
  z.number({ error: "Inserisci un numero" })
    .int("Inserisci un numero intero")
    .min(min, `Inserisci un numero da ${min} a ${max}`)
    .max(max, `Inserisci un numero da ${min} a ${max}`);

export const renewalTemplateSchema = z.strictObject({
  subject: templateText(RENEWAL_KEYS, SUBJECT_MAX).refine((text) => text.trim() !== "", "Inserisci l'oggetto"),
  body: templateText(RENEWAL_KEYS, BODY_MAX).refine((text) => text.trim() !== "", "Inserisci il testo dell'email"),
});

export const renewalSettingsSchema = renewalTemplateSchema.extend({
  enabled: z.boolean({ error: "Indica se inviare i promemoria" }),
  leadDays: z.array(integerBetween(1, 120), { error: "Inserisci i giorni di preavviso" })
    .min(1, "Inserisci almeno un preavviso")
    .max(3, "Inserisci al massimo tre preavvisi")
    .refine((days) => new Set(days).size === days.length, "Inserisci giorni di preavviso diversi tra loro"),
  shortPeriodLeadDays: integerBetween(1, 30),
  sendHour: integerBetween(0, 23),
  bccCompany: z.boolean({ error: "Indica se inviare una copia all'azienda" }),
});

export const monitoringSettingsSchema = z.strictObject({
  alertUserIds: z.array(z.string().min(1, "Utente non valido"), { error: "Seleziona i destinatari degli avvisi" }),
  downAfterFailures: integerBetween(1, 12),
  alertOnRecovery: z.boolean({ error: "Indica se inviare un avviso al ritorno online" }),
});

// ── Server health (Impostazioni › Stato server) ──────────────────────────────────────────────

export const HEALTH_LIMITS = { targets: 20, checksPerTarget: 8 } as const;

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*\.?$/i;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const IPV6 = /^(?=.*:)[0-9a-f:.]{2,45}$/i;

/** True for a plain hostname or an IP literal: no scheme, port, path, credentials or spaces. */
export function isHealthHost(host: string): boolean {
  return IPV4.test(host) || IPV6.test(host) || HOSTNAME.test(host);
}

/** True for an IP literal (IPv4 or IPv6). */
export function isIpLiteral(host: string): boolean {
  return IPV4.test(host) || IPV6.test(host);
}

const healthId = z.string({ error: "Identificativo non valido" }).regex(/^[a-z0-9_-]{1,40}$/i, "Identificativo non valido");

const healthCheckSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    id: healthId,
    kind: z.literal("https"),
    path: z.string({ error: "Inserisci il percorso" }).trim().max(200, "Percorso troppo lungo")
      .regex(/^\/[^\s#]*$/, "Il percorso deve iniziare con / e non contenere spazi"),
    expectStatus: integerBetween(100, 599).optional(),
  }),
  z.strictObject({
    id: healthId,
    kind: z.literal("tcp"),
    port: integerBetween(1, 65535),
    tls: z.boolean({ error: "Indica se la connessione è cifrata" }),
    label: z.string({ error: "Inserisci il nome del controllo" }).trim().min(1, "Inserisci il nome del controllo").max(40, "Massimo 40 caratteri"),
  }),
  z.strictObject({ id: healthId, kind: z.literal("dns") }),
]);

const healthTargetSchema = z.strictObject({
  id: healthId,
  label: z.string({ error: "Inserisci il nome del server" }).trim().min(1, "Inserisci il nome del server").max(60, "Massimo 60 caratteri"),
  host: z.string({ error: "Inserisci l'indirizzo del server" }).trim()
    .refine(isHealthHost, "Indirizzo non valido: scrivi solo il nome del server (es. server.example.com) o un indirizzo IP"),
  checks: z.array(healthCheckSchema, { error: "Controlli non validi" })
    .min(1, "Aggiungi almeno un controllo")
    .max(HEALTH_LIMITS.checksPerTarget, `Al massimo ${HEALTH_LIMITS.checksPerTarget} controlli per server`)
    .refine((checks) => new Set(checks.map((c) => c.id)).size === checks.length, "Controlli duplicati"),
});

export { healthTargetSchema };

export const healthSettingsSchema = z.strictObject({
  targets: z.array(healthTargetSchema, { error: "Server non validi" })
    .max(HEALTH_LIMITS.targets, `Al massimo ${HEALTH_LIMITS.targets} server`)
    .refine((targets) => new Set(targets.map((t) => t.id)).size === targets.length, "Server duplicati"),
  checkEveryMinutes: integerBetween(1, 60),
  downAfterFailures: integerBetween(1, 12),
  alertUserIds: z.array(z.string().min(1, "Utente non valido"), { error: "Seleziona i destinatari degli avvisi" }),
  alertOnRecovery: z.boolean({ error: "Indica se inviare un avviso al ritorno in linea" }),
});

// ── Posta (Posta › Impostazioni) ─────────────────────────────────────────────────────────────

export const BASE_INSTRUCTIONS_MAX = 8_000;

const modelSetting = z.string({ error: "Scegli un modello" }).trim().max(200, "Nome del modello troppo lungo")
  .regex(MODEL_SLUG, "Modello non valido: scrivi «produttore/modello»");

export const aiSettingsSchema = z.strictObject({
  defaultDraftModel: modelSetting,
  defaultTriageModel: modelSetting,
  monthlyBudgetUsd: z.number({ error: "Inserisci il budget mensile" })
    .min(0, "Il budget non può essere negativo")
    .max(10_000, "Il budget massimo è 10.000 dollari"),
  triageBackfillDays: integerBetween(0, 30),
  baseInstructions: z.string({ error: "Scrivi le istruzioni di base" })
    .max(BASE_INSTRUCTIONS_MAX, `Testo troppo lungo (massimo ${BASE_INSTRUCTIONS_MAX} caratteri)`)
    .refine((v) => v.trim() !== "", "Scrivi le istruzioni di base"),
});

export const mailSettingsSchema = z.strictObject({
  undoSeconds: integerBetween(0, 30),
  showSummaries: z.boolean({ error: "Indica se mostrare i riassunti" }),
  followUpDays: integerBetween(1, 60),
  maxAttachmentsMb: integerBetween(1, 25),
  presetHost: z.string({ error: "Indirizzo non valido" }).trim()
    .refine((v) => v === "" || isHealthHost(v), "Indirizzo non valido: scrivi solo il nome del server (es. mail.example.com)"),
});

// ── Link rapidi (Impostazioni › Link) ────────────────────────────────────────────────────────

export const QUICK_LINK_LIMITS = { count: 20, label: 40, url: 500 } as const;

/** Only http(s): the address becomes an href, so `javascript:` and `data:` must never get through. */
export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export const quickLinkSchema = z.strictObject({
  label: z.string({ error: "Inserisci il nome del link" }).trim()
    .min(1, "Inserisci il nome del link")
    .max(QUICK_LINK_LIMITS.label, `Massimo ${QUICK_LINK_LIMITS.label} caratteri`),
  url: z.string({ error: "Inserisci l'indirizzo del link" }).trim()
    .min(1, "Inserisci l'indirizzo del link")
    .max(QUICK_LINK_LIMITS.url, `Massimo ${QUICK_LINK_LIMITS.url} caratteri`)
    .refine(isHttpUrl, "Indirizzo non valido: deve iniziare con http:// o https://"),
  adminOnly: z.boolean({ error: "Indica se il link è solo per gli amministratori" }),
});

export const quickLinksSchema = z.array(quickLinkSchema, { error: "Link non validi" })
  .max(QUICK_LINK_LIMITS.count, `Al massimo ${QUICK_LINK_LIMITS.count} link`);

// ── Preventivi (Impostazioni › Preventivi) ───────────────────────────────────────────────────

export const QUOTE_NOTE_MAX = 120;
export const QUOTE_VALIDITY_MAX = 365;
export const VAT_RATE_MAX = 30;

export const quoteSettingsSchema = z.strictObject({
  amountNote: z.string({ error: "Inserisci la nota sull'importo" }).trim().max(QUOTE_NOTE_MAX, `Massimo ${QUOTE_NOTE_MAX} caratteri`),
  vatRate: integerBetween(0, VAT_RATE_MAX),
  validityDays: integerBetween(0, QUOTE_VALIDITY_MAX),
  attachPdfByDefault: z.boolean({ error: "Valore non valido" }),
});

/** The `api` block (Impostazioni › API): the kill switch of the external API (env API_DISABLED=1 always wins). */
export const apiSettingsSchema = z.strictObject({
  enabled: z.boolean({ error: "Indica se attivare l'API esterna" }),
});

// ── Assistenza (Impostazioni › Assistenza) ───────────────────────────────────────────────────

const slaHours = z
  .tuple(
    [integerBetween(1, 2000), integerBetween(1, 2000), integerBetween(1, 2000), integerBetween(1, 2000)],
    { error: "Inserisci le ore per le quattro priorità" },
  );

/**
 * The `tickets` block. `intakeSince` is accepted only so a form can send back the whole block: the
 * server ignores it and sets it itself (when the email intake is turned on or the mailbox changes).
 * `businessHours` and `sla` are always sent whole; `assignment` replaces the stored one.
 */
export const ticketSettingsSchema = z.strictObject({
  enabled: z.boolean({ error: "Indica se attivare l'assistenza" }),
  accountId: z.string({ error: "Scegli la casella di supporto" }).min(1, "Scegli la casella di supporto").max(100).nullable(),
  emailIntake: z.boolean({ error: "Indica se le email diventano richieste" }),
  intakeSince: z.string().max(40).nullable(),
  emailAck: z.boolean({ error: "Indica se inviare la ricevuta" }),
  aiTriage: z.boolean({ error: "Indica se usare lo smistamento AI" }),
  aiAutoDraft: z.boolean({ error: "Indica se preparare la bozza AI" }),
  csat: z.boolean({ error: "Indica se chiedere il voto" }),
  antiBot: z.enum(TICKET_ANTIBOT_LEVELS, { error: "Scegli il livello antispam" }),
  privacyUrl: z.string({ error: "Indirizzo non valido" }).trim().max(500, "Massimo 500 caratteri")
    .refine((v) => v === "" || isHttpUrl(v), "Indirizzo non valido: deve iniziare con http:// o https://"),
  intro: z.string({ error: "Testo non valido" }).max(TICKET_LIMITS.intro, `Massimo ${TICKET_LIMITS.intro} caratteri`),
  assignment: z.partialRecord(z.enum(TICKET_CATEGORIES), z.string().min(1, "Utente non valido").max(100), { error: "Assegnazioni non valide" }),
  businessHours: z
    .strictObject({
      days: z.array(integerBetween(0, 6), { error: "Scegli i giorni lavorativi" })
        .min(1, "Scegli almeno un giorno lavorativo")
        .refine((d) => new Set(d).size === d.length, "Giorni duplicati"),
      start: z.string({ error: "Orario non valido" }).refine(isTime, "Orario non valido (formato HH:MM)"),
      end: z.string({ error: "Orario non valido" }).refine(isTime, "Orario non valido (formato HH:MM)"),
      holidays: z.boolean({ error: "Indica se escludere i festivi" }),
    })
    .refine((h) => !isTime(h.start) || !isTime(h.end) || h.start < h.end, "L'orario di chiusura deve essere dopo quello di apertura"),
  sla: z.strictObject({
    firstResponseHours: slaHours,
    resolutionHours: slaHours,
    urgent24x7: z.boolean({ error: "Indica se le urgenze contano le ore solari" }),
  }),
  autoResolveDays: integerBetween(0, 60),
  autoCloseDays: integerBetween(1, 60),
  reopenDays: integerBetween(1, 365),
});
