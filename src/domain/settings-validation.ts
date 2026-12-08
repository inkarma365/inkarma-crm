import { PAYMENT_INSTRUCTIONS_MAX, PAYMENT_METHODS, type PaymentMethod } from "./payment";
import { z } from "zod";
import { vmsg } from "../i18n/zod.ts";
import msgs from "../i18n/messages/server-settings-validation.ts";
import type { Params, TextKey } from "../i18n/translate.ts";
import { MODEL_SLUG } from "./mail/types";
import { isTime } from "./rome-time";
import { TICKET_ANTIBOT_LEVELS, TICKET_CATEGORIES, TICKET_LIMITS } from "./tickets/types";

const m = (key: TextKey<typeof msgs.it>, params?: Params) => vmsg(msgs, key, params);

/** Placeholders available in status/quote messages (filled by `jobMessageContext` in server/status.ts). */
export const MESSAGE_VARS = [
 
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "cliente", label: "Nome del cliente (o ragione sociale)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "codice", label: "Codice progetto" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "progetto", label: "Nome del progetto" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "tipo", label: "Servizi del progetto (vuoto se nessuno)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "linea", label: "Categorie del progetto (Siti web, Marketing…)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "link", label: "Link della pagina del preventivo (negli altri messaggi: del progetto)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "link_progetto", label: "Link alla pagina del progetto" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "azienda", label: "Nome dell'azienda" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "importo", label: "Importo della proposta (azienda: «… + IVA», privato: «… IVA inclusa»)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "preventivo", label: "Descrizione della proposta" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "stato", label: "Stato del progetto" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "consegna", label: "Consegna prevista (vuoto se non indicata)" },
] as const;

export const RENEWAL_VARS = [
 
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "cliente", label: "Nome del cliente (o ragione sociale)" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "azienda", label: "Nome dell'azienda" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "scadenza", label: "Data di scadenza" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "giorni", label: "Giorni mancanti alla scadenza" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "elenco", label: "Voci in scadenza e relativi importi" },
  // i18n: data (variable labels: translated in the settings catalogs)
  { key: "totale", label: "Totale degli importi noti" },
  { key: "pagamento", label: "Istruzioni di pagamento dei metodi usati dalle voci" },
] as const;

export const RENEWAL_KEYS = RENEWAL_VARS.map((v) => v.key);

/** Placeholders available in the conditions printed on the project sheet. */
// i18n: data (variable labels: translated in the settings catalogs)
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
export const REMOVED_PLACEHOLDER_MESSAGE = m("placeholder.removed");

/** Italian message for unknown placeholders, or null when all are known. */
export function placeholderError(text: string, allowed: readonly string[]): string | null {
  const bad = unknownPlaceholders(text, allowed);
  if (bad.length === 0) return null;
  if (bad.includes("dispositivo")) return REMOVED_PLACEHOLDER_MESSAGE;
  const list = bad.map((b) => `{{${b}}}`).join(", ");
  return bad.length === 1 ? m("placeholder.unknownOne", { list }) : m("placeholder.unknownMany", { list });
}

/** A string field that may only use the given placeholders. */
export function templateText(allowed: readonly string[], max: number) {
  return z
    .string()
    .max(max, m("text.tooLong", { max }))
    .superRefine((v, ctx) => {
      const msg = placeholderError(v, allowed);
      if (msg) ctx.addIssue({ code: "custom", message: msg });
    });
}

const trimmed = (max = 200) => z.string().trim().max(max, m("max", { max }));
const optionalEmail = (msg: string) =>
  trimmed().refine((v) => v === "" || z.email().safeParse(v).success, msg);

/** Company fields: light validation, shared by the form (client) and `updateSettings` (server). */
export const companyFields = {
  name: trimmed(120).min(1, m("company.nameRequired")),
  legalName: trimmed(200),
  vat: trimmed().refine((v) => /^\d{11}$/.test(v), m("company.vatDigits")),
  rea: trimmed(60),
  address: trimmed(300),
  phone: trimmed(60),
  email: optionalEmail(m("emailInvalid")),
  pec: optionalEmail(m("company.pecInvalid")),
  website: trimmed().refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, m("company.websiteInvalid")),
  privacyUrl: trimmed(300).refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return u.protocol === "https:" && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, m("company.privacyUrlInvalid")),
};

export const companySchema = z.object(companyFields);

export const COMPANY_LABELS: Record<keyof typeof companyFields, string> = {
  // i18n: data (company labels: translated in the labels catalog)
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
    .number({ error: m("days.number") })
    .int(m("days.integer"))
    .min(DAYS_LIMITS[k].min, m("days.min", { min: DAYS_LIMITS[k].min }))
    .max(DAYS_LIMITS[k].max, m("days.max", { max: DAYS_LIMITS[k].max }));

const integerBetween = (min: number, max: number) =>
  z.number({ error: m("number.required") })
    .int(m("number.integer"))
    .min(min, m("number.range", { min, max }))
    .max(max, m("number.range", { min, max }));

export const renewalTemplateSchema = z.strictObject({
  subject: templateText(RENEWAL_KEYS, SUBJECT_MAX).refine((text) => text.trim() !== "", m("renewal.subject")),
  body: templateText(RENEWAL_KEYS, BODY_MAX).refine((text) => text.trim() !== "", m("renewal.body")),
});

export const OVERDUE_LIMITS = { min: 1, max: 90, count: 3 } as const;

export const renewalSettingsSchema = renewalTemplateSchema.extend({
  overdueEnabled: z.boolean({ error: "Indica se inviare i solleciti" }),
  overdueDays: z.array(integerBetween(OVERDUE_LIMITS.min, OVERDUE_LIMITS.max), { error: "Inserisci i giorni dei solleciti" })
    .min(1, "Inserisci almeno un sollecito")
    .max(OVERDUE_LIMITS.count, "Inserisci al massimo tre solleciti")
    .refine((days) => new Set(days).size === days.length, "Inserisci giorni dei solleciti diversi tra loro"),
  overdueSubject: templateText(RENEWAL_KEYS, SUBJECT_MAX).refine((text) => text.trim() !== "", "Inserisci l'oggetto del sollecito"),
  overdueBody: templateText(RENEWAL_KEYS, BODY_MAX).refine((text) => text.trim() !== "", "Inserisci il testo del sollecito"),
  enabled: z.boolean({ error: m("renewal.enabled") }),
  leadDays: z.array(integerBetween(1, 120), { error: m("renewal.leadDays") })
    .min(1, m("renewal.leadMin"))
    .max(3, m("renewal.leadMax"))
    .refine((days) => new Set(days).size === days.length, m("renewal.leadDistinct")),
  shortPeriodLeadDays: integerBetween(1, 30),
  sendHour: integerBetween(0, 23),
  bccCompany: z.boolean({ error: m("renewal.bcc") }),
});

const instruction = z.string().max(PAYMENT_INSTRUCTIONS_MAX, `Al massimo ${PAYMENT_INSTRUCTIONS_MAX} caratteri per metodo`).optional();

/** An empty string clears the instructions of a method (a missing key keeps the stored one). */
export const paymentSettingsSchema = z.strictObject({
  instructions: z.strictObject(
    Object.fromEntries(PAYMENT_METHODS.map((m) => [m, instruction])) as Record<PaymentMethod, typeof instruction>,
  ),
});

export const monitoringSettingsSchema = z.strictObject({
  alertUserIds: z.array(z.string().min(1, m("userInvalid")), { error: m("alertRecipients") }),
  downAfterFailures: integerBetween(1, 12),
  alertOnRecovery: z.boolean({ error: m("monitoring.recovery") }),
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

const healthId = z.string({ error: m("health.id") }).regex(/^[a-z0-9_-]{1,40}$/i, m("health.id"));

const healthCheckSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    id: healthId,
    kind: z.literal("https"),
    path: z.string({ error: m("health.path") }).trim().max(200, m("health.pathLong"))
      .regex(/^\/[^\s#]*$/, m("health.pathFormat")),
    expectStatus: integerBetween(100, 599).optional(),
  }),
  z.strictObject({
    id: healthId,
    kind: z.literal("tcp"),
    port: integerBetween(1, 65535),
    tls: z.boolean({ error: m("health.tls") }),
    label: z.string({ error: m("health.checkName") }).trim().min(1, m("health.checkName")).max(40, m("max", { max: 40 })),
  }),
  z.strictObject({ id: healthId, kind: z.literal("dns") }),
]);

const healthTargetSchema = z.strictObject({
  id: healthId,
  label: z.string({ error: m("health.serverName") }).trim().min(1, m("health.serverName")).max(60, m("max", { max: 60 })),
  host: z.string({ error: m("health.serverHost") }).trim()
    .refine(isHealthHost, m("health.hostInvalid")),
  checks: z.array(healthCheckSchema, { error: m("health.checksInvalid") })
    .min(1, m("health.checkMin"))
    .max(HEALTH_LIMITS.checksPerTarget, m("health.checkMax", { max: HEALTH_LIMITS.checksPerTarget }))
    .refine((checks) => new Set(checks.map((c) => c.id)).size === checks.length, m("health.checkDup")),
});

export { healthTargetSchema };

export const healthSettingsSchema = z.strictObject({
  targets: z.array(healthTargetSchema, { error: m("health.serversInvalid") })
    .max(HEALTH_LIMITS.targets, m("health.serversMax", { max: HEALTH_LIMITS.targets }))
    .refine((targets) => new Set(targets.map((t) => t.id)).size === targets.length, m("health.serversDup")),
  checkEveryMinutes: integerBetween(1, 60),
  downAfterFailures: integerBetween(1, 12),
  alertUserIds: z.array(z.string().min(1, m("userInvalid")), { error: m("alertRecipients") }),
  alertOnRecovery: z.boolean({ error: m("health.recovery") }),
});

// ── Posta (Posta › Impostazioni) ─────────────────────────────────────────────────────────────

export const BASE_INSTRUCTIONS_MAX = 8_000;

const modelSetting = z.string({ error: m("ai.modelRequired") }).trim().max(200, m("ai.modelLong"))
  .regex(MODEL_SLUG, m("ai.modelInvalid"));

export const aiSettingsSchema = z.strictObject({
  defaultDraftModel: modelSetting,
  defaultTriageModel: modelSetting,
  monthlyBudgetUsd: z.number({ error: m("ai.budgetRequired") })
    .min(0, m("ai.budgetNegative"))
    .max(10_000, m("ai.budgetMax")),
  triageBackfillDays: integerBetween(0, 30),
  baseInstructions: z.string({ error: m("ai.instructions") })
    .max(BASE_INSTRUCTIONS_MAX, m("text.tooLong", { max: BASE_INSTRUCTIONS_MAX }))
    .refine((v) => v.trim() !== "", m("ai.instructions")),
});

export const mailSettingsSchema = z.strictObject({
  undoSeconds: integerBetween(0, 30),
  showSummaries: z.boolean({ error: m("mail.summaries") }),
  followUpDays: integerBetween(1, 60),
  maxAttachmentsMb: integerBetween(1, 25),
  presetHost: z.string({ error: m("addressInvalid") }).trim()
    .refine((v) => v === "" || isHealthHost(v), m("mail.hostInvalid")),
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
  label: z.string({ error: m("links.label") }).trim()
    .min(1, m("links.label"))
    .max(QUICK_LINK_LIMITS.label, m("max", { max: QUICK_LINK_LIMITS.label })),
  url: z.string({ error: m("links.url") }).trim()
    .min(1, m("links.url"))
    .max(QUICK_LINK_LIMITS.url, m("max", { max: QUICK_LINK_LIMITS.url }))
    .refine(isHttpUrl, m("links.urlInvalid")),
  adminOnly: z.boolean({ error: m("links.adminOnly") }),
});

export const quickLinksSchema = z.array(quickLinkSchema, { error: m("links.invalid") })
  .max(QUICK_LINK_LIMITS.count, m("links.max", { max: QUICK_LINK_LIMITS.count }));

// ── Preventivi (Impostazioni › Preventivi) ───────────────────────────────────────────────────

export const QUOTE_NOTE_MAX = 120;
export const QUOTE_VALIDITY_MAX = 365;
export const VAT_RATE_MAX = 30;

export const quoteSettingsSchema = z.strictObject({
  amountNote: z.string({ error: m("quote.note") }).trim().max(QUOTE_NOTE_MAX, m("max", { max: QUOTE_NOTE_MAX })),
  vatRate: integerBetween(0, VAT_RATE_MAX),
  validityDays: integerBetween(0, QUOTE_VALIDITY_MAX),
  attachPdfByDefault: z.boolean({ error: m("quote.value") }),
});

/** The `api` block (Impostazioni › API): the kill switch of the external API (env API_DISABLED=1 always wins). */
export const apiSettingsSchema = z.strictObject({
  enabled: z.boolean({ error: "Indica se attivare l'API esterna" }),
});

// ── Assistenza (Impostazioni › Assistenza) ───────────────────────────────────────────────────

const slaHours = z
  .tuple(
    [integerBetween(1, 2000), integerBetween(1, 2000), integerBetween(1, 2000), integerBetween(1, 2000)],
    { error: m("tickets.sla") },
  );

/**
 * The `tickets` block. `intakeSince` is accepted only so a form can send back the whole block: the
 * server ignores it and sets it itself (when the email intake is turned on or the mailbox changes).
 * `businessHours` and `sla` are always sent whole; `assignment` replaces the stored one.
 */
export const ticketSettingsSchema = z.strictObject({
  enabled: z.boolean({ error: m("tickets.enabled") }),
  accountId: z.string({ error: m("tickets.account") }).min(1, m("tickets.account")).max(100).nullable(),
  emailIntake: z.boolean({ error: m("tickets.emailIntake") }),
  intakeSince: z.string().max(40).nullable(),
  emailAck: z.boolean({ error: m("tickets.ack") }),
  aiTriage: z.boolean({ error: m("tickets.aiTriage") }),
  aiAutoDraft: z.boolean({ error: m("tickets.aiDraft") }),
  csat: z.boolean({ error: m("tickets.csat") }),
  antiBot: z.enum(TICKET_ANTIBOT_LEVELS, { error: m("tickets.antiBot") }),
  privacyUrl: z.string({ error: m("addressInvalid") }).trim().max(500, m("max", { max: 500 }))
    .refine((v) => v === "" || isHttpUrl(v), m("links.urlInvalid")),
  intro: z.string({ error: m("tickets.text") }).max(TICKET_LIMITS.intro, m("max", { max: TICKET_LIMITS.intro })),
  assignment: z.partialRecord(z.enum(TICKET_CATEGORIES), z.string().min(1, m("userInvalid")).max(100), { error: m("tickets.assignments") }),
  businessHours: z
    .strictObject({
      days: z.array(integerBetween(0, 6), { error: m("tickets.days") })
        .min(1, m("tickets.daysMin"))
        .refine((d) => new Set(d).size === d.length, m("tickets.daysDup")),
      start: z.string({ error: m("tickets.timeInvalid") }).refine(isTime, m("tickets.timeFormat")),
      end: z.string({ error: m("tickets.timeInvalid") }).refine(isTime, m("tickets.timeFormat")),
      holidays: z.boolean({ error: m("tickets.holidays") }),
    })
    .refine((h) => !isTime(h.start) || !isTime(h.end) || h.start < h.end, m("tickets.hours")),
  sla: z.strictObject({
    firstResponseHours: slaHours,
    resolutionHours: slaHours,
    urgent24x7: z.boolean({ error: m("tickets.urgent24x7") }),
  }),
  autoResolveDays: integerBetween(0, 60),
  autoCloseDays: integerBetween(1, 60),
  reopenDays: integerBetween(1, 365),
});
