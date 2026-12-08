/**
 * Zod schemas of what the «Posta» screens send (Italian messages, translatable with
 * `localizeZodIssue`), shared by the forms and the server.
 */
import { z } from "@/lib/zod-it";
import msg from "../../i18n/messages/mailsrv-validation.ts";
import { vmsg } from "../../i18n/zod.ts";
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
const max = (n: number) => z.string({ error: vmsg(msg, "invalidText") }).max(n, vmsg(msg, "maxChars", { max: n }));
const required = (n: number, message: string) => z.string({ error: message }).trim().min(1, message).max(n, vmsg(msg, "maxChars", { max: n }));
const flag = z.boolean({ error: vmsg(msg, "invalidValue") });
const idField = z.string({ error: vmsg(msg, "invalidId") }).min(1, vmsg(msg, "invalidId")).max(64, vmsg(msg, "invalidId"));

// ── Models ───────────────────────────────────────────────────────────────────────────────────

export const modelSlugSchema = z
  .string({ error: vmsg(msg, "model.pick") })
  .trim()
  .max(200, vmsg(msg, "model.tooLong"))
  .regex(MODEL_SLUG, vmsg(msg, "model.invalid"));

/** null or "" = the default model of the AI settings. */
const optionalModel = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), modelSlugSchema.nullable());

// ── Mailboxes ────────────────────────────────────────────────────────────────────────────────

const mailHost = z
  .string({ error: vmsg(msg, "server.required") })
  .trim()
  .toLowerCase()
  .refine(isHealthHost, vmsg(msg, "server.invalid"));
const mailPort = z
  .number({ error: vmsg(msg, "port.required") })
  .int(vmsg(msg, "port.integer"))
  .min(1, vmsg(msg, "port.range"))
  .max(65535, vmsg(msg, "port.range"));
const security = z.enum(MAIL_SECURITIES, { error: vmsg(msg, "security.pick") });
const password = z.string({ error: vmsg(msg, "password.required") }).max(500, vmsg(msg, "password.tooLong"));
const monogram = z
  .string({ error: vmsg(msg, "monogram.required") })
  .trim()
  .refine((v) => [...v].length >= 1 && [...v].length <= 2, vmsg(msg, "monogram.length"));
const emailField = z
  .string({ error: vmsg(msg, "email.required") })
  .trim()
  .toLowerCase()
  .refine(isEmailAddress, vmsg(msg, "email.invalid"));

const accountFields = {
  name: required(MAIL_LIMITS.accountName, vmsg(msg, "account.name")),
  email: emailField,
  displayName: max(MAIL_LIMITS.displayName).trim(),
  purpose: max(MAIL_LIMITS.purpose).trim(),
  color: z.enum(MAILBOX_COLOR_KEYS, { error: vmsg(msg, "account.color") }),
  monogram,
  imapHost: mailHost,
  imapPort: mailPort,
  imapSecurity: security,
  smtpHost: mailHost,
  smtpPort: mailPort,
  smtpSecurity: security,
  username: required(254, vmsg(msg, "account.username")),
  signature: max(MAIL_LIMITS.signature),
  syncDays: z
    .number({ error: vmsg(msg, "account.syncDaysRequired") })
    .int(vmsg(msg, "account.syncDaysInteger"))
    .min(MAIL_LIMITS.syncDaysMin, vmsg(msg, "account.syncDaysMin", { min: MAIL_LIMITS.syncDaysMin }))
    .max(MAIL_LIMITS.syncDaysMax, vmsg(msg, "account.syncDaysMax", { max: MAIL_LIMITS.syncDaysMax })),
  enabled: flag,
  aiEnabled: flag,
  draftModel: optionalModel,
  triageModel: optionalModel,
  autoDraft: z.enum(AUTO_DRAFT_MODES, { error: vmsg(msg, "account.autoDraft") }),
  spamAction: z.enum(SPAM_ACTIONS, { error: vmsg(msg, "account.spamAction") }),
  tone: max(MAIL_LIMITS.tone).trim(),
  language: z.string({ error: vmsg(msg, "account.language") }).regex(/^[a-z]{2}$/, vmsg(msg, "account.languageInvalid")),
  notifyLevel: z.enum(NOTIFY_LEVELS, { error: vmsg(msg, "account.notify") }),
};

export const accountCreateSchema = z.strictObject({
  ...accountFields,
  password: password.min(1, vmsg(msg, "password.required")),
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
    category: z.enum(CATEGORIES, { error: vmsg(msg, "rule.category") }).optional(),
  })
  .refine((c) => Object.values(c).some(Boolean), vmsg(msg, "rule.condition"));

export const ruleActionsSchema = z
  .strictObject({
    moveTo: idField.refine((v) => v !== "altro", vmsg(msg, "rule.folder")).optional(),
    markRead: flag.optional(),
    setCategory: z.enum(CATEGORIES, { error: vmsg(msg, "rule.category") }).optional(),
    setPriority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)], { error: vmsg(msg, "rule.priority") }).optional(),
    skipAi: flag.optional(),
    noAutoDraft: flag.optional(),
    notify: flag.optional(),
  })
  .refine((a) => Object.values(a).some((v) => v !== undefined), vmsg(msg, "rule.action"));

export const ruleSchema = z
  .strictObject({
    /** null = every mailbox. */
    accountId: idField.nullable().default(null),
    name: required(MAIL_LIMITS.ruleName, vmsg(msg, "rule.name")),
    enabled: flag.default(true),
    conditions: ruleConditionsSchema,
    actions: ruleActionsSchema,
    origin: z.enum(RULE_ORIGINS).default("utente"),
  })
  .refine(
    (r) => r.accountId !== null || !r.actions.moveTo || (SPECIAL_USES as readonly string[]).includes(r.actions.moveTo),
    { message: vmsg(msg, "rule.folderNeedsAccount"), path: ["actions", "moveTo"] },
  );
export type RuleInput = z.input<typeof ruleSchema>;

// ── Knowledge base and skills ────────────────────────────────────────────────────────────────

export const kbDocSchema = z.strictObject({
  title: required(MAIL_LIMITS.kbTitle, vmsg(msg, "kb.title")),
  content: z
    .string({ error: vmsg(msg, "kb.content") })
    .max(MAIL_LIMITS.kbContent, vmsg(msg, "kb.tooLong"))
    .refine((v) => v.trim() !== "", vmsg(msg, "kb.content")),
  scope: z.enum(KB_SCOPES, { error: vmsg(msg, "kb.scope") }).default("globale"),
  /** Mailboxes of a `caselle` document. */
  accountIds: z.array(idField).default([]),
  enabled: flag.default(true),
});
export type KbDocInput = z.input<typeof kbDocSchema>;

const SKILL_FILE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\\u0000-\u001F]+\.(?:md|txt|json|csv|yaml|yml)$/i;

export const skillFileSchema = z.strictObject({
  path: z
    .string({ error: vmsg(msg, "skill.fileName") })
    .max(200, vmsg(msg, "skill.fileNameTooLong"))
    .regex(SKILL_FILE_PATH, vmsg(msg, "skill.fileType")),
  content: z.string({ error: vmsg(msg, "skill.fileUnreadable") }),
});

export const skillNameSchema = z
  .string({ error: vmsg(msg, "skill.name") })
  .trim()
  .max(MAIL_LIMITS.skillName, vmsg(msg, "maxChars", { max: MAIL_LIMITS.skillName }))
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, vmsg(msg, "skill.nameInvalid"));

export const skillSchema = z.strictObject({
  name: skillNameSchema,
  title: max(120).trim().default(""),
  description: required(MAIL_LIMITS.skillDescription, vmsg(msg, "skill.description")),
  body: z
    .string({ error: vmsg(msg, "skill.body") })
    .max(MAIL_LIMITS.skillBody, vmsg(msg, "skill.bodyTooLong"))
    .refine((v) => v.trim() !== "", vmsg(msg, "skill.body")),
  files: z
    .array(skillFileSchema)
    .max(MAIL_LIMITS.skillFiles, vmsg(msg, "skill.tooManyFiles", { max: MAIL_LIMITS.skillFiles }))
    .refine((files) => new Set(files.map((f) => f.path)).size === files.length, vmsg(msg, "skill.duplicateFiles"))
    .refine(
      (files) => files.reduce((n, f) => n + utf8Length(f.content), 0) <= MAIL_LIMITS.skillFilesBytes,
      vmsg(msg, "skill.filesTooBig"),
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

const recipients = z.array(addressSchema).max(MAIL_LIMITS.recipients, vmsg(msg, "draft.tooManyRecipients", { max: MAIL_LIMITS.recipients }));
const subjectField = z
  .string({ error: vmsg(msg, "draft.subject") })
  .max(MAIL_LIMITS.subject, vmsg(msg, "draft.subjectTooLong"))
  .transform((v) => v.replace(/[\r\n\t]+/g, " ").trim());
const bodyField = z
  .string({ error: vmsg(msg, "invalidText") })
  .refine((v) => utf8Length(v) <= MAIL_LIMITS.bodyBytes, vmsg(msg, "draft.bodyTooLong"));
const kind = z.enum(DRAFT_KINDS, { error: vmsg(msg, "draft.kind") });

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
  version: z.number({ error: vmsg(msg, "draft.version") }).int().min(0),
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
    tone: z.enum(DRAFT_TONES, { error: vmsg(msg, "draft.tone") }).default("casella"),
    model: modelSlugSchema.optional(),
    /** Skills for this draft only; omitted = the mailbox's skills. */
    skillIds: z.array(idField).max(50).optional(),
    /** Rewrite the current text of `draftId` following `instructions` (quick revisions). */
    revise: flag.default(false),
  })
  .refine((r) => r.messageId || r.draftId || (r.kind === "nuova" && r.accountId), vmsg(msg, "draft.pickMessage"))
  .refine((r) => !r.revise || r.draftId, vmsg(msg, "draft.nothingToRevise"));
export type DraftGenerateInput = z.input<typeof draftGenerateSchema>;
