/**
 * Enums and types of the «Posta» module (docs/posta/DESIGN.md). Pure and import-free: src/db/schema.ts
 * imports this file with a relative `.ts` path (plain node runs the schema in scripts), and client
 * components use it too.
 */

/** OpenRouter model slug `vendor/model[:variant]` (also the `~vendor/model-latest` aliases). */
export const MODEL_SLUG = /^[a-z0-9~][\w.-]*\/[\w.:-]+$/i;

// ── Mailboxes ────────────────────────────────────────────────────────────────────────────────

export const MAILBOX_COLOR_KEYS = [
  "indaco",
  "prugna",
  "rosa",
  "ruggine",
  "ocra",
  "oliva",
  "muschio",
  "mare",
  "ardesia",
  "terra",
] as const;
export type MailboxColor = (typeof MAILBOX_COLOR_KEYS)[number];

export const MAIL_SECURITIES = ["tls", "starttls"] as const;
export type MailSecurity = (typeof MAIL_SECURITIES)[number];
export const MAIL_SECURITY_LABELS: Record<MailSecurity, string> = { tls: "SSL/TLS", starttls: "STARTTLS" };

export const AUTO_DRAFT_MODES = ["mai", "importanti", "da_rispondere"] as const;
export type AutoDraftMode = (typeof AUTO_DRAFT_MODES)[number];
export const AUTO_DRAFT_LABELS: Record<AutoDraftMode, string> = {
  mai: "Mai",
  importanti: "Solo per le email importanti",
  da_rispondere: "Per tutte quelle che chiedono risposta",
};

export const SPAM_ACTIONS = ["etichetta", "sposta"] as const;
export type SpamAction = (typeof SPAM_ACTIONS)[number];
export const SPAM_ACTION_LABELS: Record<SpamAction, string> = {
  etichetta: "Segnala soltanto",
  sposta: "Sposta in Spam",
};

export const NOTIFY_LEVELS = ["nessuna", "urgenti", "importanti", "tutte"] as const;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];
export const NOTIFY_LEVEL_LABELS: Record<NotifyLevel, string> = {
  nessuna: "Nessuna notifica",
  urgenti: "Solo le urgenti",
  importanti: "Importanti e urgenti",
  tutte: "Tutte le email",
};

export const SYNC_STATUSES = ["mai", "ok", "in_corso", "errore"] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

/** `mail_account.syncState`. Times are epoch ms; `error` is an Italian sentence for the user. */
export type SyncState = {
  status: SyncStatus;
  lastSyncAt?: number;
  error?: string;
  errorAt?: number;
  /** Failed rounds in a row (admins are alerted after 3). */
  failures?: number;
  /** True once the admins were alerted of the current failure; cleared by a successful round. */
  alerted?: boolean;
};

// ── Folders and messages ─────────────────────────────────────────────────────────────────────

export const SPECIAL_USES = ["inbox", "sent", "drafts", "junk", "trash", "archive", "altro"] as const;
export type SpecialUse = (typeof SPECIAL_USES)[number];
export const SPECIAL_USE_LABELS: Record<SpecialUse, string> = {
  inbox: "Arrivo",
  sent: "Inviata",
  drafts: "Bozze",
  junk: "Spam",
  trash: "Cestino",
  archive: "Archivio",
  altro: "Altra cartella",
};
/** Order of the special folders in the sidebar (UX.md); `altro` folders follow, by name. */
export const SPECIAL_USE_ORDER: readonly SpecialUse[] = ["inbox", "sent", "drafts", "archive", "junk", "trash", "altro"];

export const BODY_STATES = ["nessuno", "testo", "troncato"] as const;
export type BodyState = (typeof BODY_STATES)[number];

export type Address = { name: string; address: string };

export type AttachmentMeta = {
  partId: string;
  filename: string;
  mime: string;
  size: number;
  /** Content-ID without angle brackets, for `cid:` images. */
  cid?: string;
  inline: boolean;
};

export const AUTH_RESULTS = ["pass", "fail", "softfail", "neutral", "none", "temperror", "permerror", "policy"] as const;
export type AuthResult = (typeof AUTH_RESULTS)[number];
export type AuthResults = { spf?: AuthResult; dkim?: AuthResult; dmarc?: AuthResult };

// ── Triage ───────────────────────────────────────────────────────────────────────────────────

export const CATEGORIES = [
  "cliente",
  "commerciale",
  "amministrazione",
  "fornitore",
  "supporto",
  "notifica",
  "newsletter",
  "promozione",
  "personale",
  "spam",
  "phishing",
  "altro",
] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = {
  cliente: "Cliente",
  commerciale: "Commerciale",
  amministrazione: "Amministrazione",
  fornitore: "Fornitore",
  supporto: "Supporto",
  notifica: "Notifica",
  newsletter: "Newsletter",
  promozione: "Promozione",
  personale: "Personale",
  spam: "Spam",
  phishing: "Phishing",
  altro: "Altro",
};

export const PRIORITIES = [0, 1, 2, 3] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = {
  0: "Bassa",
  1: "Normale",
  2: "Importante",
  3: "Urgente",
};

export const TRIAGE_STATUSES = ["da_fare", "in_corso", "fatto", "saltato", "errore"] as const;
export type TriageStatus = (typeof TRIAGE_STATUSES)[number];
export const TRIAGE_SOURCES = ["regola", "euristica", "ai", "utente"] as const;
export type TriageSource = (typeof TRIAGE_SOURCES)[number];

export const SUGGESTED_ACTIONS = ["rispondi", "leggi", "archivia", "disiscriviti", "segnala_spam", "nessuna"] as const;
export type SuggestedAction = (typeof SUGGESTED_ACTIONS)[number];

/** A catalog text by namespace name, for texts the code (not the model) wrote: see `src/i18n/messages/mailsrv-reasons.ts`. */
export type ReasonRef = { ns: string; key: string; params?: Record<string, string | number> };

/** The Croatian version of the model's texts (`Triage.i18n.hr`); `keyPoints` has the order and length of `Triage.keyPoints`. */
export type TriageHr = { summary: string; keyPoints: string[]; reason: string };

/** Structured output of the triage model (`mail_message.triage`). */
export type Triage = {
  category: Category;
  priority: Priority;
  needsReply: boolean;
  isSpam: boolean;
  isPhishing: boolean;
  /** 0..1 */
  confidence: number;
  /** ≤ 200 characters, Italian. */
  summary: string;
  /** ≤ 4 */
  keyPoints: string[];
  /** `YYYY-MM-DD` when the text asks for one. */
  deadline: string | null;
  suggestedAction: SuggestedAction;
  /** ≤ 160 characters: why this priority. */
  reason: string;
  /** ISO 639-1 */
  language: string;
  /** Why, when the code decided (rule, heuristic): translatable; `reason` stays the Italian text. */
  reasonRef?: ReasonRef;
  /** Croatian texts, only when someone with access to the mailbox reads Croatian at triage time. */
  i18n?: { hr?: TriageHr };
};

/** `mail_feedback.before` / `.after`. */
export type TriageSnapshot = { category: Category | null; priority: Priority | null; isSpam: boolean };

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────

export const DRAFT_KINDS = ["nuova", "risposta", "risposta_tutti", "inoltro"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  nuova: "Nuova email",
  risposta: "Risposta",
  risposta_tutti: "Risposta a tutti",
  inoltro: "Inoltro",
};

export const DRAFT_STATUSES = [
  "generazione",
  "da_approvare",
  "bozza",
  "programmata",
  "in_invio",
  "inviata",
  "errore",
  "scartata",
] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
export const DRAFT_STATUS_LABELS: Record<DraftStatus, string> = {
  generazione: "In scrittura",
  da_approvare: "Da approvare",
  bozza: "Bozza",
  programmata: "Programmata",
  in_invio: "Invio in corso",
  inviata: "Inviata",
  errore: "Invio non riuscito",
  scartata: "Scartata",
};

/** `api`: proposed by an external agent (service account); a person still approves it. */
export const DRAFT_ORIGINS = ["ai", "manuale", "api"] as const;
export type DraftOrigin = (typeof DRAFT_ORIGINS)[number];

/** `mail_draft.attachments`: an upload (`path`) or a part of a synced message (`messageId` + `partId`). */
export type DraftAttachment = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  source: "upload" | "inoltro";
  path?: string;
  messageId?: string;
  partId?: string;
};

/** Tone asked for one draft; `casella` = the mailbox's own `tone`. */
export const DRAFT_TONES = ["casella", "formale", "cordiale", "sintetico"] as const;
export type DraftTone = (typeof DRAFT_TONES)[number];
export const DRAFT_TONE_LABELS: Record<DraftTone, string> = {
  casella: "Come da casella",
  formale: "Formale",
  cordiale: "Cordiale",
  sintetico: "Sintetico",
};

/** Structured output of the drafting model. */
export type DraftOut = {
  subject: string | null;
  body: string;
  notes: string[];
  /** The notes in Croatian, same order and length as `notes`; only when the mailbox has a Croatian reader. */
  notesHr?: string[];
};

// ── Subscriptions ────────────────────────────────────────────────────────────────────────────

export const SUBSCRIPTION_STATUSES = [
  "attiva",
  "in_corso",
  "disiscritta",
  "da_confermare",
  "bloccata",
  "tenuta",
  "errore",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  attiva: "Attiva",
  in_corso: "Disiscrizione inviata",
  disiscritta: "Disiscritto",
  da_confermare: "Da confermare",
  bloccata: "Bloccata",
  tenuta: "Tenuta",
  errore: "Non riuscita",
};

export const UNSUBSCRIBE_METHODS = ["one_click", "mailto", "link"] as const;
export type UnsubscribeMethod = (typeof UNSUBSCRIBE_METHODS)[number];
export const UNSUBSCRIBE_METHOD_LABELS: Record<UnsubscribeMethod, string> = {
  one_click: "Un clic",
  mailto: "Via email",
  link: "Sul sito",
};

export type UnsubscribeMailto = { to: string; subject?: string; body?: string };
/** `mail_subscription.methods`. `oneClickUrl` is always https. */
export type UnsubscribeMethods = { oneClickUrl?: string; httpUrl?: string; mailto?: UnsubscribeMailto };

// ── Rules ────────────────────────────────────────────────────────────────────────────────────

export const RULE_ORIGINS = ["utente", "blocco", "suggerita"] as const;
export type RuleOrigin = (typeof RULE_ORIGINS)[number];

/** All conditions that are set must match (AND), case-insensitively. */
export type RuleConditions = {
  /** Exact sender address (blocks and suggestions use this: «ann@x.it» must not catch «joann@x.it»). */
  fromAddress?: string;
  fromContains?: string;
  fromDomain?: string;
  toContains?: string;
  subjectContains?: string;
  listId?: string;
  category?: Category;
};

export type RuleActions = {
  /** A `SpecialUse` (except "altro") or a `mail_folder.id`. */
  moveTo?: string;
  markRead?: boolean;
  setCategory?: Category;
  setPriority?: Priority;
  skipAi?: boolean;
  noAutoDraft?: boolean;
  notify?: boolean;
};

/** The part of a `mail_rule` row that `matchRules` needs (a row is assignable to it). */
export type MailRule = {
  id: string;
  accountId: string | null;
  name: string;
  enabled: boolean;
  sortOrder: number;
  conditions: RuleConditions;
  actions: RuleActions;
};

// ── Knowledge base, skills, AI runs ──────────────────────────────────────────────────────────

export const KB_SCOPES = ["globale", "caselle"] as const;
export type KbScope = (typeof KB_SCOPES)[number];

export const SKILL_SOURCES = ["caricata", "scritta"] as const;
export type SkillSource = (typeof SKILL_SOURCES)[number];
export const SKILL_MODES = ["sempre", "su_richiesta"] as const;
export type SkillMode = (typeof SKILL_MODES)[number];
export const SKILL_MODE_LABELS: Record<SkillMode, string> = { sempre: "Sempre", su_richiesta: "Quando serve" };
export type SkillFile = { path: string; content: string };

export const AI_RUN_KINDS = ["smistamento", "bozza", "revisione", "prova"] as const;
export type AiRunKind = (typeof AI_RUN_KINDS)[number];
export const AI_RUN_KIND_LABELS: Record<AiRunKind, string> = {
  smistamento: "Smistamento",
  bozza: "Bozza",
  revisione: "Revisione",
  prova: "Prova",
};
export const AI_RUN_STATUSES = ["ok", "errore"] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

// ── Views and live events ────────────────────────────────────────────────────────────────────

// i18n: data (Italian source constants; the UI translates by `slug`)
export const MAIL_VIEWS = [
  { slug: "arrivo", label: "Tutte le caselle" },
  { slug: "approvare", label: "Da approvare" },
  { slug: "bozze", label: "Bozze e programmate" },
  { slug: "importanti", label: "Importanti" },
  { slug: "rispondere", label: "Da rispondere" },
  { slug: "attesa", label: "In attesa di risposta" },
  { slug: "stella", label: "Con stella" },
  { slug: "rimandate", label: "Rimandate" },
  { slug: "newsletter", label: "Newsletter" },
  { slug: "spam", label: "Spam sospetto" },
] as const;
export type MailView = (typeof MAIL_VIEWS)[number]["slug"];

export function isMailView(v: unknown): v is MailView {
  return MAIL_VIEWS.some((view) => view.slug === v);
}

/** URL of a view: `/posta`, `/posta/approvare` and `/posta/bozze` (own screens), `/posta/vista/<slug>`. */
export function mailViewHref(view: MailView): string {
  if (view === "arrivo") return "/posta";
  if (view === "approvare") return "/posta/approvare";
  if (view === "bozze") return "/posta/bozze";
  return `/posta/vista/${view}`;
}

export const MAIL_EVENT_TYPES = [
  "message:new",
  "message:update",
  "message:remove",
  "folder:counts",
  "draft:update",
  "account:sync",
] as const;
export type MailEventType = (typeof MAIL_EVENT_TYPES)[number];
/** `ids`: message ids (`message:*`), folder ids (`folder:counts`), draft ids (`draft:update`). */
export type MailEvent = { type: MailEventType; accountId: string; ids?: string[] };
