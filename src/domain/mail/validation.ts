/**
 * Zod schemas of what the «Posta» screens send (Italian messages), shared by the forms and the server.
 */
import { z } from "@/lib/zod-it";
import { isHealthHost } from "../settings-validation";
import { isEmailAddress } from "./addresses";
import {
  AUTO_DRAFT_MODES,
  CATEGORIES,
  DRAFT_KINDS,
  DRAFT_TONES,
  KB_SCOPES,
  MAIL_SECURITIES,
  MAILBOX_COLOR_KEYS,
  MODEL_SLUG,
  NOTIFY_LEVELS,
  RULE_ORIGINS,
  SPAM_ACTIONS,
  SPECIAL_USES,
} from "./types";

export const MAIL_LIMITS = {
  accountName: 60,
  displayName: 100,
  purpose: 2000,
  tone: 500,
  signature: 2000,
  syncDaysMin: 7,
  syncDaysMax: 365,
  ruleName: 80,
  kbTitle: 120,
  kbContent: 200_000,
  skillName: 64,
  skillDescription: 1024,
  skillBody: 200_000,
  skillFiles: 100,
  skillFilesBytes: 512 * 1024,
  subject: 998,
  bodyBytes: 100 * 1024,
  recipients: 100,
  instructions: 4000,
} as const;

const utf8Length = (s: string) => new TextEncoder().encode(s).length;
const max = (n: number) => z.string({ error: "Testo non valido" }).max(n, `Massimo ${n} caratteri`);
const required = (n: number, message: string) => z.string({ error: message }).trim().min(1, message).max(n, `Massimo ${n} caratteri`);
const flag = z.boolean({ error: "Valore non valido" });
const idField = z.string({ error: "Identificativo non valido" }).min(1, "Identificativo non valido").max(64, "Identificativo non valido");

// ── Models ───────────────────────────────────────────────────────────────────────────────────

export const modelSlugSchema = z
  .string({ error: "Scegli un modello" })
  .trim()
  .max(200, "Nome del modello troppo lungo")
  .regex(MODEL_SLUG, "Modello non valido: scrivi «produttore/modello» (es. google/gemini-3.5-flash-lite)");

/** null or "" = the default model of the AI settings. */
const optionalModel = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), modelSlugSchema.nullable());

// ── Mailboxes ────────────────────────────────────────────────────────────────────────────────

const mailHost = z
  .string({ error: "Inserisci il nome del server" })
  .trim()
  .toLowerCase()
  .refine(isHealthHost, "Server non valido: scrivi solo il nome (es. imap.example.com), senza http, porta o percorso");
const mailPort = z
  .number({ error: "Inserisci la porta" })
  .int("La porta è un numero intero")
  .min(1, "La porta va da 1 a 65535")
  .max(65535, "La porta va da 1 a 65535");
const security = z.enum(MAIL_SECURITIES, { error: "Scegli il tipo di sicurezza" });
const password = z.string({ error: "Inserisci la password" }).max(500, "Password troppo lunga");
const monogram = z
  .string({ error: "Inserisci il monogramma" })
  .trim()
  .refine((v) => [...v].length >= 1 && [...v].length <= 2, "Il monogramma ha uno o due caratteri");
const emailField = z
  .string({ error: "Inserisci l'indirizzo email" })
  .trim()
  .toLowerCase()
  .refine(isEmailAddress, "Indirizzo email non valido");

const accountFields = {
  name: required(MAIL_LIMITS.accountName, "Inserisci il nome della casella"),
  email: emailField,
  displayName: max(MAIL_LIMITS.displayName).trim(),
  purpose: max(MAIL_LIMITS.purpose).trim(),
  color: z.enum(MAILBOX_COLOR_KEYS, { error: "Scegli un colore" }),
  monogram,
  imapHost: mailHost,
  imapPort: mailPort,
  imapSecurity: security,
  smtpHost: mailHost,
  smtpPort: mailPort,
  smtpSecurity: security,
  username: required(254, "Inserisci il nome utente"),
  signature: max(MAIL_LIMITS.signature),
  syncDays: z
    .number({ error: "Inserisci i giorni da sincronizzare" })
    .int("Inserisci un numero intero di giorni")
    .min(MAIL_LIMITS.syncDaysMin, `Almeno ${MAIL_LIMITS.syncDaysMin} giorni`)
    .max(MAIL_LIMITS.syncDaysMax, `Al massimo ${MAIL_LIMITS.syncDaysMax} giorni`),
  enabled: flag,
  aiEnabled: flag,
  draftModel: optionalModel,
  triageModel: optionalModel,
  autoDraft: z.enum(AUTO_DRAFT_MODES, { error: "Scegli quando preparare le bozze" }),
  spamAction: z.enum(SPAM_ACTIONS, { error: "Scegli cosa fare con lo spam" }),
  tone: max(MAIL_LIMITS.tone).trim(),
  language: z.string({ error: "Scegli la lingua" }).regex(/^[a-z]{2}$/, "Lingua non valida (es. it)"),
  notifyLevel: z.enum(NOTIFY_LEVELS, { error: "Scegli le notifiche" }),
};

export const accountCreateSchema = z.strictObject({
  ...accountFields,
  password: password.min(1, "Inserisci la password"),
  displayName: accountFields.displayName.default(""),
  purpose: accountFields.purpose.default(""),
  /** Omitted = `defaultMonogram(name)`. */
  monogram: monogram.optional(),
  signature: accountFields.signature.default(""),
  syncDays: accountFields.syncDays.default(60),
  enabled: flag.default(true),
  aiEnabled: flag.default(true),
  draftModel: optionalModel.default(null),
  triageModel: optionalModel.default(null),
  autoDraft: accountFields.autoDraft.default("importanti"),
  spamAction: accountFields.spamAction.default("etichetta"),
  tone: accountFields.tone.default(""),
  language: accountFields.language.default("it"),
  notifyLevel: accountFields.notifyLevel.default("importanti"),
});
export type AccountCreateInput = z.input<typeof accountCreateSchema>;

/** Only the fields present change; an empty or missing password keeps the stored one. */
export const accountUpdateSchema = z.strictObject({ ...accountFields, password }).partial();
export type AccountUpdateInput = z.input<typeof accountUpdateSchema>;

// ── Rules ────────────────────────────────────────────────────────────────────────────────────

const optionalText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  max(200).trim().optional(),
);

export const ruleConditionsSchema = z
  .strictObject({
    fromAddress: optionalText,
    fromContains: optionalText,
    fromDomain: optionalText,
    toContains: optionalText,
    subjectContains: optionalText,
    listId: optionalText,
    category: z.enum(CATEGORIES, { error: "Categoria non valida" }).optional(),
  })
  .refine((c) => Object.values(c).some(Boolean), "Aggiungi almeno una condizione");

export const ruleActionsSchema = z
  .strictObject({
    moveTo: idField.refine((v) => v !== "altro", "Scegli la cartella di destinazione").optional(),
    markRead: flag.optional(),
    setCategory: z.enum(CATEGORIES, { error: "Categoria non valida" }).optional(),
    setPriority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)], { error: "Importanza non valida" }).optional(),
    skipAi: flag.optional(),
    noAutoDraft: flag.optional(),
    notify: flag.optional(),
  })
  .refine((a) => Object.values(a).some((v) => v !== undefined), "Scegli almeno un'azione");

export const ruleSchema = z
  .strictObject({
    /** null = every mailbox. */
    accountId: idField.nullable().default(null),
    name: required(MAIL_LIMITS.ruleName, "Dai un nome alla regola"),
    enabled: flag.default(true),
    conditions: ruleConditionsSchema,
    actions: ruleActionsSchema,
    origin: z.enum(RULE_ORIGINS).default("utente"),
  })
  .refine(
    (r) => r.accountId !== null || !r.actions.moveTo || (SPECIAL_USES as readonly string[]).includes(r.actions.moveTo),
    { message: "Per spostare in una cartella precisa scegli la casella", path: ["actions", "moveTo"] },
  );
export type RuleInput = z.input<typeof ruleSchema>;

// ── Knowledge base and skills ────────────────────────────────────────────────────────────────

export const kbDocSchema = z.strictObject({
  title: required(MAIL_LIMITS.kbTitle, "Dai un titolo al documento"),
  content: z
    .string({ error: "Scrivi il contenuto" })
    .max(MAIL_LIMITS.kbContent, "Documento troppo lungo (massimo 200.000 caratteri)")
    .refine((v) => v.trim() !== "", "Scrivi il contenuto"),
  scope: z.enum(KB_SCOPES, { error: "Scegli dove vale il documento" }).default("globale"),
  /** Mailboxes of a `caselle` document. */
  accountIds: z.array(idField).default([]),
  enabled: flag.default(true),
});
export type KbDocInput = z.input<typeof kbDocSchema>;

const SKILL_FILE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\\u0000-\u001F]+\.(?:md|txt|json|csv|yaml|yml)$/i;

export const skillFileSchema = z.strictObject({
  path: z
    .string({ error: "Nome del file non valido" })
    .max(200, "Nome del file troppo lungo")
    .regex(SKILL_FILE_PATH, "File non ammesso: solo .md, .txt, .json, .csv, .yaml, senza «..»"),
  content: z.string({ error: "File non leggibile" }),
});

export const skillNameSchema = z
  .string({ error: "Inserisci il nome della skill" })
  .trim()
  .max(MAIL_LIMITS.skillName, `Massimo ${MAIL_LIMITS.skillName} caratteri`)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Nome non valido: solo lettere minuscole, numeri e trattini (es. preventivi-siti)");

export const skillSchema = z.strictObject({
  name: skillNameSchema,
  title: max(120).trim().default(""),
  description: required(MAIL_LIMITS.skillDescription, "Scrivi quando usare la skill"),
  body: z
    .string({ error: "Scrivi le istruzioni" })
    .max(MAIL_LIMITS.skillBody, "Istruzioni troppo lunghe")
    .refine((v) => v.trim() !== "", "Scrivi le istruzioni"),
  files: z
    .array(skillFileSchema)
    .max(MAIL_LIMITS.skillFiles, `Al massimo ${MAIL_LIMITS.skillFiles} file`)
    .refine((files) => new Set(files.map((f) => f.path)).size === files.length, "File duplicati")
    .refine(
      (files) => files.reduce((n, f) => n + utf8Length(f.content), 0) <= MAIL_LIMITS.skillFilesBytes,
      "I file della skill superano 512 KB in totale",
    )
    .default([]),
  enabled: flag.default(true),
});
export type SkillInput = z.input<typeof skillSchema>;

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────

export const addressSchema = z.strictObject({
  name: max(200)
    .default("")
    .transform((v) => v.replace(/[\u0000-\u001F\u007F]+/g, " ").trim()),
  address: emailField,
});

const recipients = z.array(addressSchema).max(MAIL_LIMITS.recipients, `Al massimo ${MAIL_LIMITS.recipients} destinatari`);
const subjectField = z
  .string({ error: "Oggetto non valido" })
  .max(MAIL_LIMITS.subject, "Oggetto troppo lungo")
  .transform((v) => v.replace(/[\r\n\t]+/g, " ").trim());
const bodyField = z
  .string({ error: "Testo non valido" })
  .refine((v) => utf8Length(v) <= MAIL_LIMITS.bodyBytes, "Messaggio troppo lungo (massimo 100 KB)");
const kind = z.enum(DRAFT_KINDS, { error: "Tipo di messaggio non valido" });

export const draftCreateSchema = z.strictObject({
  accountId: idField,
  kind,
  replyToMessageId: idField.nullable().default(null),
  to: recipients.default([]),
  cc: recipients.default([]),
  bcc: recipients.default([]),
  subject: subjectField.default(""),
  body: bodyField.default(""),
});
export type DraftCreateInput = z.input<typeof draftCreateSchema>;

/** `version` is the one the editor loaded (optimistic concurrency); `accountId` changes «Da». */
export const draftUpdateSchema = z.strictObject({
  version: z.number({ error: "Versione non valida" }).int().min(0),
  accountId: idField.optional(),
  to: recipients.optional(),
  cc: recipients.optional(),
  bcc: recipients.optional(),
  subject: subjectField.optional(),
  body: bodyField.optional(),
});
export type DraftUpdateInput = z.input<typeof draftUpdateSchema>;

/** Body of `POST /api/posta/bozze/genera`. */
export const draftGenerateSchema = z
  .strictObject({
    messageId: idField.optional(),
    draftId: idField.optional(),
    /** Only for a new message without `messageId` and `draftId`. */
    accountId: idField.optional(),
    kind,
    instructions: max(MAIL_LIMITS.instructions).trim().default(""),
    tone: z.enum(DRAFT_TONES, { error: "Tono non valido" }).default("casella"),
    model: modelSlugSchema.optional(),
    /** Skills for this draft only; omitted = the mailbox's skills. */
    skillIds: z.array(idField).max(50).optional(),
    /** Rewrite the current text of `draftId` following `instructions` (quick revisions). */
    revise: flag.default(false),
  })
  .refine((r) => r.messageId || r.draftId || (r.kind === "nuova" && r.accountId), "Scegli l'email a cui rispondere")
  .refine((r) => !r.revise || r.draftId, "Non c'è una bozza da riscrivere");
export type DraftGenerateInput = z.input<typeof draftGenerateSchema>;
