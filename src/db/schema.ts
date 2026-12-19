import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  blob,
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { AddressParts } from "../domain/address.ts";
import {
  type Address,
  AI_RUN_KINDS,
  AI_RUN_STATUSES,
  type AttachmentMeta,
  type AuthResults,
  AUTO_DRAFT_MODES,
  BODY_STATES,
  CATEGORIES,
  DRAFT_KINDS,
  DRAFT_ORIGINS,
  DRAFT_STATUSES,
  type DraftAttachment,
  type DraftTone,
  KB_SCOPES,
  MAIL_SECURITIES,
  MAILBOX_COLOR_KEYS,
  NOTIFY_LEVELS,
  type Priority,
  RULE_ORIGINS,
  type RuleActions,
  type RuleConditions,
  type SkillFile,
  SKILL_MODES,
  SKILL_SOURCES,
  SPAM_ACTIONS,
  SPECIAL_USES,
  SUBSCRIPTION_STATUSES,
  type SyncState,
  type Triage,
  type TriageSnapshot,
  TRIAGE_SOURCES,
  TRIAGE_STATUSES,
  UNSUBSCRIBE_METHODS,
  type UnsubscribeMethods,
} from "../domain/mail/types.ts";
import {
  TICKET_AI_STATUSES,
  TICKET_BLOCK_KINDS,
  TICKET_CATEGORIES,
  TICKET_CHANNELS,
  TICKET_CUSTOMER_MATCHES,
  TICKET_EVENT_ACTORS,
  TICKET_EVENT_TYPES,
  TICKET_MAIL_OUTCOMES,
  TICKET_MESSAGE_KINDS,
  TICKET_MESSAGE_SOURCES,
  TICKET_SENTIMENTS,
  TICKET_STATUSES,
  type TicketEventData,
  type TicketTriage,
  type TicketUpload,
} from "../domain/tickets/types.ts";
import { PAYMENT_METHODS, PAYMENT_STATUSES } from "../domain/payment.ts";
import { deepStripControls } from "./sanitize.ts";

export const STATUSES = [
  "brief",
  "analisi",
  "proposta_inviata",
  "approvato",
  "rifiutato",
  "in_sviluppo",
  "in_revisione",
  "online",
  "chiuso",
  "annullato",
] as const;
export type JobStatus = (typeof STATUSES)[number];

export const URGENCIES = ["standard", "priorita", "emergenza"] as const;
export const ATTACHMENT_KINDS = ["foto", "scansione_firma", "firma"] as const;
export const EMAIL_STATUSES = [
  "inviata",
  "non_inviata_no_email",
  "disattivata",
  "errore",
] as const;
export const EVENT_KINDS = [
  "consegna",
  "appuntamento",
  "scadenza",
  "promemoria",
] as const;

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

/**
 * JSON stored as text (same column type as `text(name, { mode: "json" })`), but the strings inside
 * lose their C0 controls before serialisation: once stringified they are `\u0000`-style escapes
 * that the bound-value choke point (src/db/sanitize.ts) cannot see.
 */
const json = <T>(name: string) =>
  customType<{ data: T; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => JSON.stringify(deepStripControls(value)),
    fromDriver: (value) => JSON.parse(value) as T,
  })(name);

// NOTE: columns referencing users (createdById, authorId, byUserId, userId,
// assignment_rule.userIds) are plain text with no FK: the Better Auth `user`
// table arrives in Task 3 and users are banned, never deleted.

export const customer = sqliteTable("customer", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["privato", "azienda"] }).notNull(),
  name: text("name").notNull(),
  companyName: text("companyName"),
  taxCode: text("taxCode"),
  phone: text("phone"),
  email: text("email"),
  /** Formatted address (`formatAddress(addressParts)` when structured; free text on legacy rows). */
  address: text("address"),
  /** Structured address (null on customers created before shipping: "Da completare" when shipping). */
  addressParts: json<AddressParts>("addressParts"),
  privacyAcceptedAt: ts("privacyAcceptedAt"),
  notes: text("notes"),
  createdAt: ts("createdAt").notNull(),
  /**
   * When a service account (external API) last changed the customer's email: written by the API
   * write path, read by the approvals page ("contact changed via API in the last 7 days"). Null = never.
   */
  contactChangedByServiceAt: ts("contactChangedByServiceAt"),
});

export const SIGNATURE_MODES = ["schermo", "link", "carta"] as const;
export type SignatureMode = (typeof SIGNATURE_MODES)[number];
/**
 * The customer's signature on the intake receipt (JSON column: adding fields needs no migration).
 * - schermo / link: `name` typed by the signer, the PNG both as attachment "firma" (`attachmentId`)
 *   and as `dataUrl` (embedded in the receipt PDF);
 * - carta: signed on the printed receipt, optional scan (attachment "scansione_firma").
 */
export type JobSignature = {
  mode: SignatureMode;
  name?: string;
  dataUrl?: string;
  attachmentId?: string;
  scanAttachmentId?: string;
  signedAt: number;
  /** Operator who recorded it (schermo / carta); null when the customer signed through the link. */
  byUserId?: string | null;
  ip?: string;
  userAgent?: string;
  /**
   * sha256 (base64url) of the sign link that was open when this signature was recorded: the link
   * then answers "already signed" instead of "not found". Never the token itself.
   */
  linkHash?: string;
  /**
   * The conditions text the customer agreed to, as shown at signing time (rendered with the custody /
   * work-copy days). A signed receipt prints this, not the current settings. Absent on signatures
   * recorded before Task 12b.
   */
  conditionsSnapshot?: ConditionsSnapshot;
};
/** Conditions as signed: (legacy) workspace, rendered text, its sha256 (hex) and the time of the snapshot (epoch ms). */
export type ConditionsSnapshot = { workspace?: "web" | "mkt"; text: string; hash: string; at: number };
export const QUOTE_RESPONSE_CHANNELS = ["link", "telefono", "email", "di_persona"] as const;
/** The customer's answer to quote `version` (JSON column: adding fields needs no migration). */
export type QuoteResponse = {
  decision: "approvato" | "rifiutato";
  /** "link": the customer on the public page; otherwise recorded by an operator. */
  channel: (typeof QUOTE_RESPONSE_CHANNELS)[number];
  at: number;
  version: number;
  /** Name typed by the customer (link only). */
  name?: string;
  ip?: string;
  userAgent?: string;
  /** Operator who recorded a telefono / email / di_persona answer. */
  byUserId?: string;
  /** The customer answered on the link after the printed validity ended. */
  afterExpiry?: boolean;
};

/** Macro category of a project (Siti web, Marketing…); editable in Impostazioni › Categorie. */
export const projectCategory = sqliteTable("project_category", {
  /** Slug generated from the label (`siti_web`). */
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  /** Croatian name, when set (otherwise `label`). */
  labelHr: text("label_hr"),
  /** Palette key (`CATEGORY_COLORS` in domain/categories.ts). */
  color: text("color").notNull(),
  position: integer("position").notNull(),
  archivedAt: ts("archivedAt"),
  createdAt: ts("createdAt").notNull(),
});

/** Optional specific service of a category (E-commerce, SEO…). */
export const projectService = sqliteTable(
  "project_service",
  {
    id: text("id").primaryKey(),
    categoryId: text("categoryId")
      .notNull()
      .references(() => projectCategory.id),
    label: text("label").notNull(),
    /** Croatian name, when set (otherwise `label`). */
    labelHr: text("label_hr"),
    position: integer("position").notNull(),
    archivedAt: ts("archivedAt"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("project_service_categoryId_idx").on(t.categoryId)],
);

export const job = sqliteTable(
  "job",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(),
    /** Legacy work line (web/mkt): kept for history, no longer written (see `jobCategory`). */
    workspace: text("workspace", { enum: ["web", "mkt"] }),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    status: text("status", { enum: STATUSES }).notNull(),
    urgency: text("urgency", { enum: URGENCIES }).notNull(),
    /** Project name (max 120), shown wherever the old code showed the devices. */
    title: text("title").notNull(),
    /** Legacy project type key: kept for history, unused (see `jobService`). */
    category: text("category"),
    /** The brief: goals and requests. */
    description: text("description").notNull(),
    /** Expected delivery, a Rome calendar day `YYYY-MM-DD`; optional. */
    deadline: text("deadline"),
    /** The customer's domain this project is about; the server refuses another customer's domain. */
    domainId: text("domainId").references(() => domainName.id, { onDelete: "set null" }),
    linkedJobId: text("linkedJobId").references((): AnySQLiteColumn => job.id),
    publicToken: text("publicToken").notNull().unique(),
    signToken: text("signToken"),
    signTokenExpiresAt: ts("signTokenExpiresAt"),
    signature: json<JobSignature>("signature"),
    quoteAmountCents: integer("quoteAmountCents"),
    quoteDescription: text("quoteDescription"),
    quoteVersion: integer("quoteVersion").notNull().default(0),
    quoteSentAt: ts("quoteSentAt"),
    quoteResponse: json<QuoteResponse>("quoteResponse"),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
    statusChangedAt: ts("statusChangedAt").notNull(),
  },
  (t) => [
    index("job_customerId_idx").on(t.customerId),
    index("job_status_idx").on(t.status),
    index("job_domainId_idx").on(t.domainId),
    index("job_signToken_idx").on(t.signToken),
    // "already signed" lookups of used sign links (server/signature.ts jobSignedWithLink)
    index("job_signature_linkHash_idx").on(sql`json_extract(${t.signature}, '$.linkHash')`),
  ],
);

export const jobCategory = sqliteTable(
  "job_category",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id, { onDelete: "cascade" }),
    categoryId: text("categoryId")
      .notNull()
      .references(() => projectCategory.id),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.categoryId] }), index("job_category_categoryId_idx").on(t.categoryId)],
);

export const jobService = sqliteTable(
  "job_service",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id, { onDelete: "cascade" }),
    serviceId: text("serviceId")
      .notNull()
      .references(() => projectService.id),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.serviceId] }), index("job_service_serviceId_idx").on(t.serviceId)],
);

export const jobAssignee = sqliteTable(
  "job_assignee",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    userId: text("userId").notNull(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.userId] })],
);

export const note = sqliteTable(
  "note",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    authorId: text("authorId").notNull(),
    body: text("body").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("note_jobId_idx").on(t.jobId)],
);

export const attachment = sqliteTable(
  "attachment",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    kind: text("kind", { enum: ATTACHMENT_KINDS }).notNull(),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("attachment_jobId_idx").on(t.jobId)],
);

export const statusEvent = sqliteTable(
  "status_event",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    from: text("from", { enum: STATUSES }),
    to: text("to", { enum: STATUSES }).notNull(),
    byUserId: text("byUserId"),
    byCustomer: integer("byCustomer", { mode: "boolean" })
      .notNull()
      .default(false),
    at: ts("at").notNull(),
    emailStatus: text("emailStatus", { enum: EMAIL_STATUSES }).notNull(),
    whatsappClickedAt: ts("whatsappClickedAt"),
  },
  (t) => [index("status_event_jobId_idx").on(t.jobId)],
);

export const event = sqliteTable(
  "event",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    kind: text("kind", { enum: EVENT_KINDS }).notNull(),
    startsAt: ts("startsAt").notNull(),
    endsAt: ts("endsAt"),
    allDay: integer("allDay", { mode: "boolean" }).notNull().default(false),
    /** Legacy: no longer written or read (the category comes from the linked project). */
    workspace: text("workspace", { enum: ["web", "mkt"] }),
    jobId: text("jobId").references(() => job.id),
    notes: text("notes"),
    createdById: text("createdById").notNull(),
  },
  (t) => [index("event_startsAt_idx").on(t.startsAt)],
);

export const eventAssignee = sqliteTable(
  "event_assignee",
  {
    eventId: text("eventId")
      .notNull()
      .references(() => event.id),
    userId: text("userId").notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
);

/** Google Calendar connection, one per user (no FK, like event_assignee). */
export const googleCalendarLink = sqliteTable("google_calendar_link", {
  userId: text("userId").primaryKey(),
  googleEmail: text("googleEmail").notNull(),
  /** encryptSecret(token, SECRETS_KEY, "google-calendar:<userId>") */
  refreshTokenEnc: text("refreshTokenEnc").notNull(),
  /** null until the "inKarma CRM" calendar is created */
  calendarId: text("calendarId"),
  /** nextSyncToken of events.list; null = full sync */
  syncToken: text("syncToken"),
  status: text("status", { enum: ["active", "error", "revoked"] }).notNull().default("active"),
  /** Short Italian message for the UI, never a token */
  lastError: text("lastError"),
  lastSyncAt: ts("lastSyncAt"),
  /** null = no reminder */
  timedReminderMin: integer("timedReminderMin").default(30),
  /** Minutes before the start midnight; 900 = 9:00 of the previous day */
  allDayReminderMin: integer("allDayReminderMin").default(900),
  connectedAt: ts("connectedAt").notNull(),
});

/** CRM event <-> Google event map, per user. No FK on eventId: the row outlives the event so Google can be cleaned. */
export const googleEventLink = sqliteTable(
  "google_event_link",
  {
    userId: text("userId").notNull(),
    eventId: text("eventId").notNull(),
    googleEventId: text("googleEventId").notNull(),
    /** etag of the last version written or read by us */
    etag: text("etag"),
    /** sha256 of the payload last sent; null = to be re-sent */
    hash: text("hash"),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.eventId] }),
    uniqueIndex("google_event_link_gid_idx").on(t.userId, t.googleEventId),
  ],
);

/**
 * To-do item (Task 15b): linked to a job or a free reminder (`jobId` null). `dueDate` is a Rome
 * calendar day `YYYY-MM-DD`. Open while `doneAt` is null.
 */
export const task = sqliteTable(
  "task",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    jobId: text("jobId").references(() => job.id, { onDelete: "cascade" }),
    assigneeId: text("assigneeId").notNull(),
    createdById: text("createdById").notNull(),
    dueDate: text("dueDate"),
    doneAt: ts("doneAt"),
    doneById: text("doneById"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("task_assignee_done_idx").on(t.assigneeId, t.doneAt), index("task_jobId_idx").on(t.jobId)],
);

export const TODO_PIN_KINDS = ["job", "task"] as const;

/** Items a user pinned to the top of their home list, in `position` order. */
export const todoPin = sqliteTable(
  "todo_pin",
  {
    id: text("id").primaryKey(),
    userId: text("userId").notNull(),
    kind: text("kind", { enum: TODO_PIN_KINDS }).notNull(),
    refId: text("refId").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [uniqueIndex("todo_pin_user_kind_ref_uq").on(t.userId, t.kind, t.refId)],
);

/**
 * A user's own order of the "Da fare" list, saved by drag and drop. No rows: automatic priority
 * order. Items without a row (arrived later) are placed by priority among the ordered ones.
 */
export const todoOrder = sqliteTable(
  "todo_order",
  {
    userId: text("userId").notNull(),
    kind: text("kind", { enum: TODO_PIN_KINDS }).notNull(),
    refId: text("refId").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.refId] })],
);

/** "Note": a user's own text notes, each with a name. Private: only the author sees them. */
export const userNote = sqliteTable(
  "user_note",
  {
    id: text("id").primaryKey(),
    userId: text("userId").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [index("user_note_user_updated_idx").on(t.userId, t.updatedAt)],
);

/** The last "Novità" release (src/domain/news.ts) each account has read. No row: none yet. */
export const newsSeen = sqliteTable("news_seen", {
  userId: text("userId").primaryKey(),
  lastSeen: integer("lastSeen").notNull(),
  seenAt: ts("seenAt").notNull(),
});

export const assignmentRule = sqliteTable("assignment_rule", {
  id: text("id").primaryKey(),
  /** null = any category. */
  categoryId: text("categoryId").references(() => projectCategory.id),
  /** null = any service. */
  serviceId: text("serviceId").references(() => projectService.id),
  urgency: text("urgency", { enum: URGENCIES }),
  userIds: json<string[]>("userIds").notNull(),
  position: integer("position").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
});

export const pushSubscription = sqliteTable("push_subscription", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: ts("createdAt").notNull(),
});

export const setting = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: json<unknown>("value").notNull(),
});

/** Brand assets edited from Impostazioni › Logo (one row per kind; only the logo for now). */
export const brandAsset = sqliteTable("brand_asset", {
  kind: text("kind", { enum: ["logo"] }).primaryKey(),
  /** image/png | image/jpeg. */
  mime: text("mime").notNull(),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  /** Hex digest, used as the version in the public URL. */
  sha256: text("sha256").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  originalName: text("originalName").notNull(),
  updatedAt: ts("updatedAt").notNull(),
  updatedById: text("updatedById"),
});

/**
 * One sent quote version, reachable at `/preventivo-<token>`. The amount and description are a
 * snapshot (job.quote* is overwritten by every revision); the counters only count real opens
 * (see server/quote-link.ts).
 */
export const quoteLink = sqliteTable(
  "quote_link",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id, { onDelete: "cascade" }),
    /** job.quoteVersion at the time of sending. */
    version: integer("version").notNull(),
    /** 26 chars [a-z0-9] (newQuoteToken); backfilled rows carry 26 hex chars. */
    token: text("token").notNull().unique(),
    amountCents: integer("amountCents").notNull(),
    description: text("description").notNull(),
    sentAt: ts("sentAt").notNull(),
    sentById: text("sentById"),
    pdfAttached: integer("pdfAttached", { mode: "boolean" }).notNull().default(false),
    firstOpenedAt: ts("firstOpenedAt"),
    lastOpenedAt: ts("lastOpenedAt"),
    openCount: integer("openCount").notNull().default(0),
    pdfDownloadCount: integer("pdfDownloadCount").notNull().default(0),
  },
  (t) => [uniqueIndex("quote_link_job_version").on(t.jobId, t.version)],
);

/** Raw visit log of a quote link: `fetch` = server GET (possibly a scanner), `open` = JS beacon, `pdf` = PDF download. */
export const quoteView = sqliteTable(
  "quote_view",
  {
    id: text("id").primaryKey(),
    quoteLinkId: text("quoteLinkId")
      .notNull()
      .references(() => quoteLink.id, { onDelete: "cascade" }),
    at: ts("at").notNull(),
    kind: text("kind", { enum: ["fetch", "open", "pdf"] }).notNull(),
    /** `/preventivo-…` or `/s/…`. */
    source: text("source", { enum: ["preventivo", "progetto"] }).notNull(),
    bot: integer("bot", { mode: "boolean" }).notNull().default(false),
    ip: text("ip"),
    userAgent: text("userAgent"),
  },
  (t) => [index("quote_view_link_at").on(t.quoteLinkId, t.at)],
);

export const sequence = sqliteTable("sequence", {
  name: text("name").primaryKey(),
  value: integer("value").notNull(),
});

// ---------------------------------------------------------------------------
// Better Auth tables (hand-written following the Better Auth drizzle schema,
// with the admin plugin fields and our user.additionalFields).
// ---------------------------------------------------------------------------

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
  // admin plugin
  role: text("role").default("user"),
  banned: integer("banned", { mode: "boolean" }).default(false),
  banReason: text("ban_reason"),
  banExpires: ts("ban_expires"),
  // additionalFields
  notifyPush: integer("notify_push", { mode: "boolean" }).notNull().default(true),
  notifyEmail: integer("notify_email", { mode: "boolean" }).notNull().default(true),
  icalToken: text("ical_token"),
  /** Interface language (`it` | `hr`), see src/i18n. */
  locale: text("locale").notNull().default("it"),
  /** Service account of the external API: never signs in, never approves, is never notified or proposed as assignee. */
  isService: integer("is_service", { mode: "boolean" }).notNull().default(false),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
    updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
    updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
    updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ---------------------------------------------------------------------------
// Domini, monitoraggio, servizi ricorrenti, promemoria di rinnovo, documenti del cliente.
// Design: docs/domini-servizi/DESIGN.md (read it before changing these tables).
// ---------------------------------------------------------------------------

export const SITE_STATUSES = ["online", "errore", "offline"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const WHOIS_SOURCES = ["rdap", "whois", "manuale"] as const;
export type WhoisSource = (typeof WHOIS_SOURCES)[number];

/** DNS records read with node:dns at the last lookup (absent key = not read / lookup failed). */
export type DomainDnsSnapshot = { a?: string[]; aaaa?: string[]; mx?: { exchange: string; priority: number }[] };

/**
 * A domain, of a customer or of nobody (`customerId` null). `name` is the registrable domain, lowercase ASCII (punycode for IDN), no
 * trailing dot, unique. WHOIS/RDAP columns are written only by server/domain-lookup; monitor
 * columns (`site*`, `ssl*`) only by server/uptime. `expiresAtManual` (a Rome day) wins over
 * `expiresAt` when the registry does not answer (see effectiveExpiry in domain/domain-expiry.ts).
 */
export const domainName = sqliteTable(
  "domain_name",
  {
    id: text("id").primaryKey(),
    /** Null = no customer: no reminder to anyone (`reminderEnabled` stays false) and no renewal row. */
    customerId: text("customerId").references(() => customer.id),
    name: text("name").notNull().unique(),
    /** Registration renewed by us (reminders to the customer, renewal price). */
    managedByUs: integer("managedByUs", { mode: "boolean" }).notNull().default(true),
    /** Yearly price charged to the customer for the renewal, cents (VAT excluded). */
    renewalPriceCents: integer("renewalPriceCents"),
    reminderEnabled: integer("reminderEnabled", { mode: "boolean" }).notNull().default(true),
    /** Set when a service account (external API) created or edited it: reminders stay suspended until a person confirms. */
    agentEditedAt: ts("agentEditedAt"),
    notes: text("notes"),
    // WHOIS / RDAP
    registrar: text("registrar"),
    registeredAt: ts("registeredAt"),
    expiresAt: ts("expiresAt"),
    /** `YYYY-MM-DD` typed by an operator; wins over `expiresAt` when set. */
    expiresAtManual: text("expiresAtManual"),
    nameservers: json<string[]>("nameservers"),
    /** Who runs the DNS, guessed from the nameservers ("Cloudflare", "Aruba"…), null when unknown. */
    dnsProvider: text("dnsProvider"),
    dns: json<DomainDnsSnapshot>("dns"),
    whoisStatus: json<string[]>("whoisStatus"),
    whoisSource: text("whoisSource", { enum: WHOIS_SOURCES }),
    whoisCheckedAt: ts("whoisCheckedAt"),
    /** Italian message of the last failed lookup; null after a successful one. */
    whoisError: text("whoisError"),
    // Uptime monitor
    monitorEnabled: integer("monitorEnabled", { mode: "boolean" }).notNull().default(true),
    /** URL checked every 5 minutes; null = `https://<name>/`. */
    monitorUrl: text("monitorUrl"),
    siteStatus: text("siteStatus", { enum: SITE_STATUSES }),
    siteHttpStatus: integer("siteHttpStatus"),
    siteError: text("siteError"),
    siteResponseMs: integer("siteResponseMs"),
    siteCheckedAt: ts("siteCheckedAt"),
    /** Since when `siteStatus` has its current value. */
    siteStatusSince: ts("siteStatusSince"),
    siteFailures: integer("siteFailures").notNull().default(0),
    /** True once the team was alerted of the current outage (reset when back online). */
    siteAlerted: integer("siteAlerted", { mode: "boolean" }).notNull().default(false),
    sslExpiresAt: ts("sslExpiresAt"),
    sslIssuer: text("sslIssuer"),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [
    index("domain_name_customerId_idx").on(t.customerId),
    index("domain_name_expiresAt_idx").on(t.expiresAt),
  ],
);

/** One uptime check (every 5 minutes per monitored domain). Kept 30 days. */
export const domainCheck = sqliteTable(
  "domain_check",
  {
    id: text("id").primaryKey(),
    domainId: text("domainId")
      .notNull()
      .references(() => domainName.id, { onDelete: "cascade" }),
    at: ts("at").notNull(),
    status: text("status", { enum: SITE_STATUSES }).notNull(),
    httpStatus: integer("httpStatus"),
    responseMs: integer("responseMs"),
    error: text("error"),
  },
  (t) => [index("domain_check_domain_at_idx").on(t.domainId, t.at), index("domain_check_at_idx").on(t.at)],
);

/**
 * One result of one check of one monitored server (Impostazioni › Stato server), one row per check per
 * round. `targetId`/`checkKey` point into the settings JSON (no FK). `detail` is admin-only text
 * (error, status line, resolved addresses): never shown on the public /health page. Kept 30 days.
 */
export const healthCheck = sqliteTable(
  "health_check",
  {
    id: text("id").primaryKey(),
    targetId: text("targetId").notNull(),
    checkKey: text("checkKey").notNull(),
    at: ts("at").notNull(),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    latencyMs: integer("latencyMs"),
    detail: text("detail"),
    certDaysLeft: integer("certDaysLeft"),
  },
  (t) => [index("health_check_target_check_at_idx").on(t.targetId, t.checkKey, t.at),
    // rounds of one target by time (GROUP BY at): alerts, admin details, public page
    index("health_check_target_at_idx").on(t.targetId, t.at),
    index("health_check_at_idx").on(t.at),
  ],
);

export const SERVICE_KINDS = [
  "hosting",
  "email",
  "spazio_aggiuntivo",
  "ssl",
  "backup",
  "manutenzione",
  "seo",
  "marketing",
  "licenza",
  "altro",
] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const BILLING_PERIODS = [
  "mensile",
  "bimestrale",
  "trimestrale",
  "semestrale",
  "annuale",
  "biennale",
  "triennale",
] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];


/**
 * A recurring service sold to a customer (hosting, email boxes, extra space…). Domain renewals
 * are NOT services: they live on `domain_name` (one source of truth for the expiry date).
 * `nextRenewalAt` is a Rome day `YYYY-MM-DD`; "Rinnovato" moves it forward by one period.
 */
export const service = sqliteTable(
  "service",
  {
    id: text("id").primaryKey(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    /** Optional: the domain this service is for (display only). */
    domainId: text("domainId").references(() => domainName.id, { onDelete: "set null" }),
    kind: text("kind", { enum: SERVICE_KINDS }).notNull(),
    description: text("description").notNull(),
    /** Supplier we buy it from (Aruba, SiteGround…), free text. */
    provider: text("provider"),
    /** Price charged to the customer per period, cents, VAT excluded. */
    priceCents: integer("priceCents").notNull(),
    /** What it costs us per period, cents, VAT excluded (margin). */
    costCents: integer("costCents"),
    period: text("period", { enum: BILLING_PERIODS }).notNull(),
    startedAt: text("startedAt"),
    nextRenewalAt: text("nextRenewalAt").notNull(),
    /**
     * Day of month (1–31) the renewals stick to, set when the date is chosen by hand (see
     * anchorDayFor); null on older rows: nextRenewalKey derives it from `startedAt`.
     */
    renewalAnchorDay: integer("renewalAnchorDay"),
    autoRenew: integer("autoRenew", { mode: "boolean" }).notNull().default(true),
    reminderEnabled: integer("reminderEnabled", { mode: "boolean" }).notNull().default(true),
    /** Set when a service account (external API) created or edited it: reminders stay suspended until a person confirms. */
    agentEditedAt: ts("agentEditedAt"),
    /** Set when the service is ended: no reminders, not in totals. */
    cancelledAt: ts("cancelledAt"),
    /**
     * Add-on service: the main service it belongs to (same customer, one level only, checked in
     * server/services.ts). Deleting the main service leaves the add-on on its own.
     */
    parentServiceId: text("parentServiceId").references((): AnySQLiteColumn => service.id, { onDelete: "set null" }),
    /** null = not stated. */
    paymentMethod: text("paymentMethod", { enum: PAYMENT_METHODS }),
    /** This service's own notice days before the due date, descending; null = the global settings. */
    reminderDays: json<number[]>("reminderDays"),
    notes: text("notes"),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [
    index("service_customerId_idx").on(t.customerId),
    index("service_nextRenewalAt_idx").on(t.nextRenewalAt),
    index("service_parent_idx").on(t.parentServiceId),
  ],
);

export const RENEWAL_ITEM_KINDS = ["dominio", "servizio"] as const;
export type RenewalItemKind = (typeof RENEWAL_ITEM_KINDS)[number];

/**
 * History of renewals recorded by an operator and of expiry changes seen on domains, with the
 * payment of each one.
 */
export const renewalLog = sqliteTable(
  "renewal_log",
  {
    id: text("id").primaryKey(),
    itemKind: text("itemKind", { enum: RENEWAL_ITEM_KINDS }).notNull(),
    /** service.id or domain_name.id (no FK: the log survives deletions). */
    itemId: text("itemId").notNull(),
    customerId: text("customerId").notNull(),
    fromDate: text("fromDate"),
    toDate: text("toDate").notNull(),
    amountCents: integer("amountCents"),
    byUserId: text("byUserId"),
    at: ts("at").notNull(),
    /** null = nothing recorded about the payment (rows older than this column): never «to collect». */
    paymentStatus: text("paymentStatus", { enum: PAYMENT_STATUSES }),
    paymentMethod: text("paymentMethod", { enum: PAYMENT_METHODS }),
    /** Rome day `YYYY-MM-DD`, only when `pagato`. */
    paidAt: text("paidAt"),
    paidById: text("paidById"),
    /** Invoice number, bank reference… */
    paymentNote: text("paymentNote"),
  },
  (t) => [
    index("renewal_log_item_idx").on(t.itemKind, t.itemId),
    index("renewal_log_payment_idx").on(t.paymentStatus),
  ],
);

export const REMINDER_STATUSES = ["in_invio", "inviata", "errore", "non_inviata_no_email"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/**
 * One renewal reminder email to a customer. The unique key (customer, due date, effective lead
 * days, itemsKey) is the idempotency claim: the row is inserted (`in_invio`) BEFORE sending, so two
 * processes (pm2 reload) or two ticks never send the same reminder twice. `items`: what the email
 * listed; `itemsKey`: their sorted `kind:id` list joined by "," (an item added later to the same
 * due date gets its own email instead of being swallowed by an already-claimed one).
 */
export const renewalReminder = sqliteTable(
  "renewal_reminder",
  {
    id: text("id").primaryKey(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    /** Rome day the items expire / renew. */
    dueDate: text("dueDate").notNull(),
    /** Effective lead days of this reminder (see effectiveLeadDays), e.g. 30 or 7. */
    leadDays: integer("leadDays").notNull(),
    items: json<{ kind: RenewalItemKind; id: string; label: string; amountCents: number | null }[]>("items").notNull(),
    itemsKey: text("itemsKey").notNull(),
    to: text("to"),
    status: text("status", { enum: REMINDER_STATUSES }).notNull(),
    error: text("error"),
    /** Send attempts (an `errore` row is retried by later ticks while attempts < 3). */
    attempts: integer("attempts").notNull().default(0),
    createdAt: ts("createdAt").notNull(),
    sentAt: ts("sentAt"),
  },
  (t) => [
    uniqueIndex("renewal_reminder_claim_uq").on(t.customerId, t.dueDate, t.leadDays, t.itemsKey),
    index("renewal_reminder_customer_idx").on(t.customerId),
  ],
);

export const DOCUMENT_CATEGORIES = ["preventivo", "contratto", "offerta", "fattura", "altro"] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export const QUOTE_DOC_STATUSES = ["bozza", "inviato", "accettato", "rifiutato"] as const;
export type QuoteDocStatus = (typeof QUOTE_DOC_STATUSES)[number];

/** A file uploaded on the customer page (quotes, contracts…), in `${DATA_DIR}/uploads/customers/<customerId>/`. */
export const customerDocument = sqliteTable(
  "customer_document",
  {
    id: text("id").primaryKey(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    category: text("category", { enum: DOCUMENT_CATEGORIES }).notNull(),
    title: text("title").notNull(),
    /** Document date, Rome day `YYYY-MM-DD`. */
    docDate: text("docDate"),
    /** Amount (quotes, offers, invoices), cents. */
    amountCents: integer("amountCents"),
    /** Quotes and offers only. */
    quoteStatus: text("quoteStatus", { enum: QUOTE_DOC_STATUSES }),
    notes: text("notes"),
    /** Relative to the uploads dir: `customers/<customerId>/<uuid>.<ext>`. */
    path: text("path").notNull(),
    originalName: text("originalName").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("customer_document_customerId_idx").on(t.customerId)],
);

// ---------------------------------------------------------------------------
// File e trasferimenti (Dropbox / WeTransfer interno). Design: docs/domini-servizi/DESIGN-FILE.md.
// Files live on a storage (server disk or Hetzner Storage Box over WebDAV), addressed by a
// normalized relative POSIX path ("Clienti/Rossi/logo.pdf", "" = root): the storage is the source
// of truth for the tree, these tables only hold shares, recipients and downloads.
// ---------------------------------------------------------------------------

export const STORAGE_IDS = ["locale", "hetzner"] as const;
export type StorageId = (typeof STORAGE_IDS)[number];
export const SHARE_KINDS = ["link", "trasferimento"] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

/**
 * A public link to files: "link" = existing drive items shared as they are; "trasferimento" =
 * files uploaded for this transfer into their own folder (deleted at expiry when
 * `deleteFilesOnExpiry`). The token is stored hashed (lookup) and encrypted with SECRETS_KEY
 * (so the team can copy the link again); never in clear.
 */
export const fileShare = sqliteTable(
  "file_share",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: SHARE_KINDS }).notNull(),
    storage: text("storage", { enum: STORAGE_IDS }).notNull(),
    title: text("title").notNull(),
    message: text("message"),
    /** Shared items (files or folders), normalized relative paths. */
    paths: json<string[]>("paths").notNull(),
    /** sha256 (base64url) of the generic link token. */
    tokenHash: text("tokenHash").notNull().unique(),
    tokenEnc: text("tokenEnc").notNull(),
    /** scrypt hash (`scrypt$N$r$p$salt$hash`), null = no password. */
    passwordHash: text("passwordHash"),
    expiresAt: ts("expiresAt"),
    deleteFilesOnExpiry: integer("deleteFilesOnExpiry", { mode: "boolean" }).notNull().default(false),
    notifyOnDownload: integer("notifyOnDownload", { mode: "boolean" }).notNull().default(true),
    customerId: text("customerId").references(() => customer.id),
    downloadCount: integer("downloadCount").notNull().default(0),
    lastDownloadAt: ts("lastDownloadAt"),
    /** Last download notification sent for the generic link (throttle). */
    lastNotifiedAt: ts("lastNotifiedAt"),
    revokedAt: ts("revokedAt"),
    /** Set by the maintenance step once the expiry was processed. */
    expiredAt: ts("expiredAt"),
    filesDeletedAt: ts("filesDeletedAt"),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    /** The `api_action` of an agent's proposal this share was created from (null: made by a person). */
    proposedByActionId: text("proposedByActionId"),
  },
  (t) => [index("file_share_expiresAt_idx").on(t.expiresAt), index("file_share_customerId_idx").on(t.customerId)],
);

export const SHARE_EMAIL_STATUSES = ["in_invio", "inviata", "errore"] as const;

/** A person the share was emailed to, with a personal link (so "who downloaded" is known). */
export const fileShareRecipient = sqliteTable(
  "file_share_recipient",
  {
    id: text("id").primaryKey(),
    shareId: text("shareId")
      .notNull()
      .references(() => fileShare.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("tokenHash").notNull().unique(),
    tokenEnc: text("tokenEnc").notNull(),
    emailStatus: text("emailStatus", { enum: SHARE_EMAIL_STATUSES }).notNull(),
    emailError: text("emailError"),
    sentAt: ts("sentAt"),
    firstDownloadAt: ts("firstDownloadAt"),
    downloadCount: integer("downloadCount").notNull().default(0),
  },
  (t) => [index("file_share_recipient_shareId_idx").on(t.shareId)],
);

/** One download from a public link (`path` null = everything as a zip). */
export const fileShareDownload = sqliteTable(
  "file_share_download",
  {
    id: text("id").primaryKey(),
    shareId: text("shareId")
      .notNull()
      .references(() => fileShare.id, { onDelete: "cascade" }),
    recipientId: text("recipientId").references(() => fileShareRecipient.id, { onDelete: "set null" }),
    path: text("path"),
    at: ts("at").notNull(),
    ip: text("ip"),
    userAgent: text("userAgent"),
  },
  (t) => [index("file_share_download_shareId_idx").on(t.shareId, t.at)],
);

/** What an automatic email of the CRM is about (labels in src/domain/email-log.ts). */
export const EMAIL_LOG_KINDS = [
  "stato_progetto",
  "preventivo",
  "firma",
  "scheda_progetto",
  "rinnovo",
  "sollecito",
  "condivisione_file",
  "notifica_team",
  "prova",
  "reinvio",
  "altro",
] as const;
export type EmailLogKind = (typeof EMAIL_LOG_KINDS)[number];
/** `sconosciuto`: the send was interrupted (process stopped), it may or may not have left. */
export const EMAIL_LOG_STATUSES = ["in_invio", "inviata", "errore", "sconosciuto"] as const;
export type EmailLogStatus = (typeof EMAIL_LOG_STATUSES)[number];
/** `outbox`: development and tests, nothing was really sent. */
export const EMAIL_TRANSPORTS = ["smtp", "outbox"] as const;
export type EmailTransport = (typeof EMAIL_TRANSPORTS)[number];

/**
 * One attempt to send an email (server/email-log.ts). No foreign keys: the history survives the
 * deletion of customers, projects and services. Bodies are truncated, attachments are metadata only.
 */
export const emailLog = sqliteTable(
  "email_log",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: EMAIL_LOG_KINDS }).notNull(),
    /** Recipients, comma separated. */
    to: text("to").notNull(),
    bcc: text("bcc"),
    subject: text("subject").notNull(),
    /** `text` and `html` are emptied after EMAIL_LOG_BODY_RETENTION_DAYS (both null). */
    text: text("text"),
    html: text("html"),
    /** Text or html was cut to fit: the row cannot be sent again. */
    truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
    attachments: json<{ filename: string; size: number }[]>("attachments"),
    status: text("status", { enum: EMAIL_LOG_STATUSES }).notNull(),
    transport: text("transport", { enum: EMAIL_TRANSPORTS }).notNull(),
    messageId: text("messageId"),
    accepted: json<string[]>("accepted"),
    rejected: json<string[]>("rejected"),
    /** Cleaned of credentials, max 1000 characters. */
    error: text("error"),
    customerId: text("customerId"),
    jobId: text("jobId"),
    serviceId: text("serviceId"),
    /** e.g. `renewal_reminder:<id>`, `share:<id>`, `status_event:<id>`. */
    ref: text("ref"),
    resendOfId: text("resendOfId"),
    /** Claim of «Reinvia»: set once, atomically, before this row is sent again. */
    resentAt: ts("resentAt"),
    /** null = sent automatically. */
    byUserId: text("byUserId"),
    createdAt: ts("createdAt").notNull(),
    sentAt: ts("sentAt"),
  },
  (t) => [
    index("email_log_createdAt_idx").on(t.createdAt),
    index("email_log_status_idx").on(t.status, t.createdAt),
    index("email_log_kind_idx").on(t.kind, t.createdAt),
    index("email_log_customerId_idx").on(t.customerId),
    index("email_log_jobId_idx").on(t.jobId),
  ],
);

// ---------------------------------------------------------------------------
// Posta: mailboxes, messages, drafts, rules, AI. Design: docs/posta/DESIGN.md (read it before
// changing these tables). The full-text table `mail_message_fts` and its triggers are hand-written
// at the end of the `posta` migration: drizzle does not know them.
// ---------------------------------------------------------------------------

const bool = (name: string) => integer(name, { mode: "boolean" });

/** A mailbox. `passwordEnc`: encryptSecret with aad `mail_account:<id>`; never leaves the server. */
export const mailAccount = sqliteTable("mail_account", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  displayName: text("displayName").notNull().default(""),
  /** What the mailbox is for, in words: part of every AI prompt. */
  purpose: text("purpose").notNull().default(""),
  color: text("color", { enum: MAILBOX_COLOR_KEYS }).notNull(),
  monogram: text("monogram").notNull(),
  imapHost: text("imapHost").notNull(),
  imapPort: integer("imapPort").notNull(),
  imapSecurity: text("imapSecurity", { enum: MAIL_SECURITIES }).notNull(),
  smtpHost: text("smtpHost").notNull(),
  smtpPort: integer("smtpPort").notNull(),
  smtpSecurity: text("smtpSecurity", { enum: MAIL_SECURITIES }).notNull(),
  username: text("username").notNull(),
  passwordEnc: text("passwordEnc").notNull(),
  signature: text("signature").notNull().default(""),
  syncDays: integer("syncDays").notNull().default(60),
  enabled: bool("enabled").notNull().default(true),
  /** false = nothing of this mailbox is ever sent to the AI. */
  aiEnabled: bool("aiEnabled").notNull().default(true),
  /** null = the default model of the AI settings. */
  draftModel: text("draftModel"),
  triageModel: text("triageModel"),
  autoDraft: text("autoDraft", { enum: AUTO_DRAFT_MODES }).notNull().default("importanti"),
  spamAction: text("spamAction", { enum: SPAM_ACTIONS }).notNull().default("etichetta"),
  tone: text("tone").notNull().default(""),
  language: text("language").notNull().default("it"),
  notifyLevel: text("notifyLevel", { enum: NOTIFY_LEVELS }).notNull().default("importanti"),
  sortOrder: integer("sortOrder").notNull().default(0),
  syncState: json<SyncState>("syncState").notNull().$defaultFn((): SyncState => ({ status: "mai" })),
  /** Lease against two processes syncing at once (pm2 reload). */
  syncLeaseUntil: ts("syncLeaseUntil"),
  syncLeaseOwner: text("syncLeaseOwner"),
  createdAt: ts("createdAt").notNull(),
  updatedAt: ts("updatedAt").notNull(),
});

/** Which operators see a mailbox (administrators see all of them without a row). */
export const mailAccountAccess = sqliteTable(
  "mail_account_access",
  {
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    userId: text("userId").notNull(),
    notify: bool("notify").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.userId] }), index("mail_account_access_userId_idx").on(t.userId)],
);

export const mailFolder = sqliteTable(
  "mail_folder",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    /** IMAP path as the server names it; `name` is the readable (UTF-7 decoded) last segment. */
    path: text("path").notNull(),
    name: text("name").notNull(),
    delimiter: text("delimiter").notNull().default("/"),
    specialUse: text("specialUse", { enum: SPECIAL_USES }).notNull().default("altro"),
    uidValidity: integer("uidValidity"),
    uidNext: integer("uidNext"),
    /** CONDSTORE modseq, a bigint kept as a string. */
    highestModseq: text("highestModseq"),
    total: integer("total").notNull().default(0),
    unread: integer("unread").notNull().default(0),
    syncEnabled: bool("syncEnabled").notNull().default(true),
    lastSyncAt: ts("lastSyncAt"),
  },
  (t) => [uniqueIndex("mail_folder_account_path_uq").on(t.accountId, t.path)],
);

/**
 * A message in a folder (one row per folder). Headers and truncated text only: HTML and attachments
 * stay on the IMAP server. NEVER write it with `INSERT OR REPLACE` (the search triggers would not
 * see the replaced row): use onConflictDoNothing / onConflictDoUpdate.
 */
export const mailMessage = sqliteTable(
  "mail_message",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    folderId: text("folderId")
      .notNull()
      .references(() => mailFolder.id, { onDelete: "cascade" }),
    uid: integer("uid").notNull(),
    uidValidity: integer("uidValidity").notNull(),
    // headers
    messageId: text("messageId"),
    inReplyTo: text("inReplyTo"),
    references: json<string[]>("references").notNull().$defaultFn(() => []),
    threadId: text("threadId").notNull(),
    subject: text("subject").notNull().default(""),
    fromName: text("fromName").notNull().default(""),
    /** Lowercase. */
    fromAddress: text("fromAddress").notNull().default(""),
    to: json<Address[]>("to").notNull().$defaultFn(() => []),
    cc: json<Address[]>("cc").notNull().$defaultFn(() => []),
    replyTo: json<Address[]>("replyTo").notNull().$defaultFn(() => []),
    date: ts("date").notNull(),
    receivedAt: ts("receivedAt").notNull(),
    // flags
    seen: bool("seen").notNull().default(false),
    flagged: bool("flagged").notNull().default(false),
    answered: bool("answered").notNull().default(false),
    draft: bool("draft").notNull().default(false),
    // content
    size: integer("size").notNull().default(0),
    snippet: text("snippet").notNull().default(""),
    hasAttachments: bool("hasAttachments").notNull().default(false),
    attachments: json<AttachmentMeta[]>("attachments").notNull().$defaultFn(() => []),
    /** ≤ 32 KB; null until downloaded. */
    bodyText: text("bodyText"),
    bodyState: text("bodyState", { enum: BODY_STATES }).notNull().default("nessuno"),
    // mass mail and authentication
    listId: text("listId"),
    /** Raw header, ≤ 2000 characters. */
    listUnsubscribe: text("listUnsubscribe"),
    listUnsubscribePost: bool("listUnsubscribePost").notNull().default(false),
    isBulk: bool("isBulk").notNull().default(false),
    /** Auto-Submitted / X-Autoreply / Precedence auto_reply…: auto-replies, never answered by the Assistenza intake. */
    isAutomated: bool("isAutomated").notNull().default(false),
    auth: json<AuthResults>("auth"),
    spamScore: real("spamScore"),
    // triage
    category: text("category", { enum: CATEGORIES }),
    /** 0–3; null = not decided yet. */
    priority: integer("priority").$type<Priority>(),
    needsReply: bool("needsReply").notNull().default(false),
    summary: text("summary"),
    triage: json<Triage>("triage"),
    /** `saltato` unless the sync puts a new INBOX message in the queue (`da_fare`). */
    triageStatus: text("triageStatus", { enum: TRIAGE_STATUSES }).notNull().default("saltato"),
    triageSource: text("triageSource", { enum: TRIAGE_SOURCES }),
    triagedAt: ts("triagedAt"),
    triageAttempts: integer("triageAttempts").notNull().default(0),
    /** `da_fare`: not before this time (backoff). `in_corso`: the claim expires at this time. */
    triageRetryAt: ts("triageRetryAt"),
    // local state
    snoozedUntil: ts("snoozedUntil"),
    /** Set when a snooze ends (`snoozedUntil` back to null): the list sorts by it, if present. */
    wokeAt: ts("wokeAt"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [
    uniqueIndex("mail_message_folder_uid_uq").on(t.folderId, t.uidValidity, t.uid),
    index("mail_message_account_folder_received_idx").on(t.accountId, t.folderId, t.receivedAt),
    index("mail_message_threadId_idx").on(t.threadId),
    index("mail_message_messageId_idx").on(t.messageId),
    index("mail_message_fromAddress_idx").on(t.fromAddress),
    index("mail_message_listId_idx").on(t.listId),
    index("mail_message_triageStatus_idx").on(t.triageStatus),
    index("mail_message_snoozedUntil_idx").on(t.snoozedUntil),
    index("mail_message_priority_received_idx").on(t.priority, t.receivedAt),
  ],
);

/**
 * Drafts and sends. The only way to `programmata` is `approveDraft`; the worker sends only
 * `programmata` rows with `approvedById` set (DESIGN «Regola di ferro»).
 */
export const mailDraft = sqliteTable(
  "mail_draft",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: DRAFT_KINDS }).notNull(),
    replyToMessageId: text("replyToMessageId").references(() => mailMessage.id, { onDelete: "set null" }),
    threadId: text("threadId"),
    to: json<Address[]>("to").notNull().$defaultFn(() => []),
    cc: json<Address[]>("cc").notNull().$defaultFn(() => []),
    bcc: json<Address[]>("bcc").notNull().$defaultFn(() => []),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    attachments: json<DraftAttachment[]>("attachments").notNull().$defaultFn(() => []),
    status: text("status", { enum: DRAFT_STATUSES }).notNull().default("bozza"),
    origin: text("origin", { enum: DRAFT_ORIGINS }).notNull().default("manuale"),
    instructions: text("instructions").notNull().default(""),
    tone: text("tone").$type<DraftTone>(),
    aiNotes: json<string[]>("aiNotes").notNull().$defaultFn(() => []),
    aiRunId: text("aiRunId"),
    model: text("model"),
    skillsUsed: json<string[]>("skillsUsed").notNull().$defaultFn(() => []),
    kbHash: text("kbHash"),
    version: integer("version").notNull().default(1),
    /** null = prepared automatically by the assistant. */
    createdById: text("createdById"),
    approvedById: text("approvedById"),
    approvedAt: ts("approvedAt"),
    sendAt: ts("sendAt"),
    sentAt: ts("sentAt"),
    sentMessageId: text("sentMessageId"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    /** Assistenza: the ticket this reply belongs to (no FK; null for ordinary mail). */
    ticketId: text("ticketId"),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [
    index("mail_draft_ticketId_idx").on(t.ticketId),
    index("mail_draft_status_sendAt_idx").on(t.status, t.sendAt),
    index("mail_draft_account_status_idx").on(t.accountId, t.status),
    index("mail_draft_replyToMessageId_idx").on(t.replyToMessageId),
    index("mail_draft_threadId_idx").on(t.threadId),
    // one open reply draft per ticket (same statuses as `openReplyDraft` in tickets/replies.ts)
    uniqueIndex("mail_draft_ticket_open_uq")
      .on(t.ticketId)
      .where(
        sql`${t.ticketId} IS NOT NULL AND ${t.status} IN ('generazione','bozza','da_approvare','errore','programmata','in_invio')`,
      ),
  ],
);

export const mailSubscription = sqliteTable(
  "mail_subscription",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    /** The List-Id, else `from:<address>`. */
    key: text("key").notNull(),
    fromName: text("fromName").notNull().default(""),
    fromAddress: text("fromAddress").notNull(),
    listId: text("listId"),
    methods: json<UnsubscribeMethods>("methods").notNull().$defaultFn(() => ({})),
    status: text("status", { enum: SUBSCRIPTION_STATUSES }).notNull().default("attiva"),
    actedAt: ts("actedAt"),
    actedById: text("actedById"),
    method: text("method", { enum: UNSUBSCRIBE_METHODS }),
    error: text("error"),
    /** Last email received after unsubscribing. */
    seenAfterAt: ts("seenAfterAt"),
  },
  (t) => [uniqueIndex("mail_subscription_account_key_uq").on(t.accountId, t.key)],
);

export const mailRule = sqliteTable(
  "mail_rule",
  {
    id: text("id").primaryKey(),
    /** null = every mailbox. */
    accountId: text("accountId").references(() => mailAccount.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: bool("enabled").notNull().default(true),
    sortOrder: integer("sortOrder").notNull().default(0),
    conditions: json<RuleConditions>("conditions").notNull(),
    actions: json<RuleActions>("actions").notNull(),
    origin: text("origin", { enum: RULE_ORIGINS }).notNull().default("utente"),
    hits: integer("hits").notNull().default(0),
    lastHitAt: ts("lastHitAt"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("mail_rule_accountId_idx").on(t.accountId)],
);

/** «Always show the images from this sender». */
export const mailSenderPref = sqliteTable("mail_sender_pref", {
  address: text("address").primaryKey(),
  showImages: bool("showImages").notNull().default(false),
});

/** Corrections of the triage: the latest of a mailbox go into the prompt as examples. */
export const mailFeedback = sqliteTable(
  "mail_feedback",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    messageId: text("messageId").references(() => mailMessage.id, { onDelete: "set null" }),
    fromAddress: text("fromAddress").notNull(),
    subject: text("subject").notNull().default(""),
    before: json<TriageSnapshot>("before").notNull(),
    after: json<TriageSnapshot>("after").notNull(),
    userId: text("userId").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [
    index("mail_feedback_account_createdAt_idx").on(t.accountId, t.createdAt),
    index("mail_feedback_messageId_idx").on(t.messageId),
    index("mail_feedback_fromAddress_idx").on(t.fromAddress),
  ],
);

/** A knowledge-base document (markdown): read before every draft. */
export const aiKbDoc = sqliteTable("ai_kb_doc", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  scope: text("scope", { enum: KB_SCOPES }).notNull().default("globale"),
  enabled: bool("enabled").notNull().default(true),
  sortOrder: integer("sortOrder").notNull().default(0),
  updatedById: text("updatedById"),
  createdAt: ts("createdAt").notNull(),
  updatedAt: ts("updatedAt").notNull(),
});

/** Documents of scope `caselle` assigned to a mailbox. */
export const mailAccountKb = sqliteTable(
  "mail_account_kb",
  {
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    docId: text("docId")
      .notNull()
      .references(() => aiKbDoc.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.docId] }), index("mail_account_kb_docId_idx").on(t.docId)],
);

export const aiSkill = sqliteTable("ai_skill", {
  id: text("id").primaryKey(),
  /** Slug from the SKILL.md frontmatter. */
  name: text("name").notNull().unique(),
  title: text("title").notNull().default(""),
  description: text("description").notNull(),
  /** SKILL.md without the frontmatter. */
  body: text("body").notNull(),
  files: json<SkillFile[]>("files").notNull().$defaultFn(() => []),
  source: text("source", { enum: SKILL_SOURCES }).notNull(),
  enabled: bool("enabled").notNull().default(true),
  version: integer("version").notNull().default(1),
  createdAt: ts("createdAt").notNull(),
  updatedAt: ts("updatedAt").notNull(),
});

export const mailAccountSkill = sqliteTable(
  "mail_account_skill",
  {
    accountId: text("accountId")
      .notNull()
      .references(() => mailAccount.id, { onDelete: "cascade" }),
    skillId: text("skillId")
      .notNull()
      .references(() => aiSkill.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: SKILL_MODES }).notNull().default("su_richiesta"),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.skillId] }), index("mail_account_skill_skillId_idx").on(t.skillId)],
);

/**
 * One call to OpenRouter, kept 180 days. No foreign keys: deleting a mailbox or a draft must not
 * change what was spent this month.
 */
export const aiRun = sqliteTable(
  "ai_run",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: AI_RUN_KINDS }).notNull(),
    accountId: text("accountId"),
    messageId: text("messageId"),
    draftId: text("draftId"),
    userId: text("userId"),
    model: text("model").notNull(),
    status: text("status", { enum: AI_RUN_STATUSES }).notNull(),
    promptTokens: integer("promptTokens").notNull().default(0),
    completionTokens: integer("completionTokens").notNull().default(0),
    cachedTokens: integer("cachedTokens").notNull().default(0),
    costUsd: real("costUsd").notNull().default(0),
    durationMs: integer("durationMs").notNull().default(0),
    error: text("error"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("ai_run_createdAt_idx").on(t.createdAt), index("ai_run_account_createdAt_idx").on(t.accountId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Assistenza: support tickets. Design: docs/assistenza/DESIGN.md. The full-text table
// `ticket_message_fts` and its triggers are hand-written at the end of the `assistenza` migration.
// ---------------------------------------------------------------------------

export const ticket = sqliteTable(
  "ticket",
  {
    id: text("id").primaryKey(),
    /** Code `T-<number>`; the first is 1000. */
    number: integer("number").notNull().unique(),
    /** 32 random bytes base64url (43 chars): the only key to the public portal. */
    publicToken: text("publicToken").notNull().unique(),
    status: text("status", { enum: TICKET_STATUSES }).notNull().default("nuovo"),
    channel: text("channel", { enum: TICKET_CHANNELS }).notNull(),
    category: text("category", { enum: TICKET_CATEGORIES }).notNull().default("altro"),
    /** true once staff set it by hand: the AI no longer touches it. */
    categoryLocked: bool("categoryLocked").notNull().default(false),
    priorityLocked: bool("priorityLocked").notNull().default(false),
    priority: integer("priority").notNull().default(1),
    subject: text("subject").notNull(),
    requesterName: text("requesterName").notNull(),
    requesterEmail: text("requesterEmail").notNull(),
    requesterPhone: text("requesterPhone"),
    requesterCompany: text("requesterCompany"),
    customerId: text("customerId").references(() => customer.id, { onDelete: "set null" }),
    customerMatch: text("customerMatch", { enum: TICKET_CUSTOMER_MATCHES }),
    jobId: text("jobId").references(() => job.id, { onDelete: "set null" }),
    /** Site or domain named by the customer: normalized, lowercase, no scheme. */
    domain: text("domain"),
    assigneeId: text("assigneeId").references(() => user.id, { onDelete: "set null" }),
    tags: json<string[]>("tags").notNull().$defaultFn(() => []),
    /** The customer said the problem blocks their work. */
    blocking: bool("blocking").notNull().default(false),
    language: text("language"),
    sentiment: text("sentiment", { enum: TICKET_SENTIMENTS }),
    aiSummary: text("aiSummary"),
    aiTriage: json<TicketTriage>("aiTriage"),
    aiStatus: text("aiStatus", { enum: TICKET_AI_STATUSES }).notNull().default("saltato"),
    aiAttempts: integer("aiAttempts").notNull().default(0),
    aiRetryAt: ts("aiRetryAt"),
    aiDraftedAt: ts("aiDraftedAt"),
    possibleDuplicateOfId: text("possibleDuplicateOfId"),
    mergedIntoId: text("mergedIntoId"),
    previousTicketId: text("previousTicketId"),
    firstResponseDueAt: ts("firstResponseDueAt"),
    firstResponseAt: ts("firstResponseAt"),
    resolutionDueAt: ts("resolutionDueAt"),
    /** Start of the current `in_attesa_cliente` (pauses the resolution SLA). */
    waitingSince: ts("waitingSince"),
    slaWarnedAt: ts("slaWarnedAt"),
    slaBreachedAt: ts("slaBreachedAt"),
    lastCustomerAt: ts("lastCustomerAt"),
    lastStaffAt: ts("lastStaffAt"),
    confirmedAt: ts("confirmedAt"),
    resolvedAt: ts("resolvedAt"),
    closedAt: ts("closedAt"),
    /** Acknowledgement sent (or not due: set without sending). Sent by the worker. */
    ackSentAt: ts("ackSentAt"),
    /** «Resolved + rating» email sent or not due. Sent by the worker; reset on reopen. */
    resolvedNoticeAt: ts("resolvedNoticeAt"),
    /** Failed attempts of the automatic email in progress (ack or resolved). */
    noticeAttempts: integer("noticeAttempts").notNull().default(0),
    csatRating: integer("csatRating"),
    csatComment: text("csatComment"),
    csatAt: ts("csatAt"),
    /** HMAC of the IP of whoever opened it from the web: never the IP itself. */
    ipHash: text("ipHash"),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
  },
  (t) => [
    index("ticket_status_idx").on(t.status),
    index("ticket_status_updatedAt_idx").on(t.status, t.updatedAt),
    index("ticket_assigneeId_idx").on(t.assigneeId),
    index("ticket_customerId_idx").on(t.customerId),
    index("ticket_requesterEmail_idx").on(t.requesterEmail),
    index("ticket_aiStatus_idx").on(t.aiStatus),
    index("ticket_firstResponseDueAt_idx").on(t.firstResponseDueAt),
    index("ticket_resolutionDueAt_idx").on(t.resolutionDueAt),
    index("ticket_mergedIntoId_idx").on(t.mergedIntoId),
  ],
);

export const ticketMessage = sqliteTable(
  "ticket_message",
  {
    id: text("id").primaryKey(),
    ticketId: text("ticketId")
      .notNull()
      .references(() => ticket.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: TICKET_MESSAGE_KINDS }).notNull(),
    source: text("source", { enum: TICKET_MESSAGE_SOURCES }).notNull(),
    authorUserId: text("authorUserId"),
    /** Snapshot of the displayed name. */
    authorName: text("authorName").notNull().default(""),
    body: text("body").notNull(),
    /** Received email: unique when set (a mail is linked once). */
    mailMessageId: text("mailMessageId")
      .unique()
      .references(() => mailMessage.id, { onDelete: "set null" }),
    /** Message-ID header, kept after the `mail_message` row is gone. */
    emailMessageId: text("emailMessageId"),
    /** Staff reply: the Posta draft that carries it; unique when set. */
    mailDraftId: text("mailDraftId")
      .unique()
      .references(() => mailDraft.id, { onDelete: "set null" }),
    attachments: json<TicketUpload[]>("attachments").notNull().$defaultFn(() => []),
    /** Arrived from an address other than the requester. */
    foreignSender: bool("foreignSender").notNull().default(false),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [
    index("ticket_message_ticketId_createdAt_idx").on(t.ticketId, t.createdAt),
    index("ticket_message_emailMessageId_idx").on(t.emailMessageId),
  ],
);

export const ticketEvent = sqliteTable(
  "ticket_event",
  {
    id: text("id").primaryKey(),
    ticketId: text("ticketId")
      .notNull()
      .references(() => ticket.id, { onDelete: "cascade" }),
    type: text("type", { enum: TICKET_EVENT_TYPES }).notNull(),
    data: json<TicketEventData>("data").notNull().$defaultFn(() => ({})),
    actor: text("actor", { enum: TICKET_EVENT_ACTORS }).notNull(),
    userId: text("userId"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("ticket_event_ticketId_createdAt_idx").on(t.ticketId, t.createdAt)],
);

/** One row per examined mail of the support mailbox; no FK: it must outlive the message. */
export const ticketMailLink = sqliteTable("ticket_mail_link", {
  mailMessageId: text("mailMessageId").primaryKey(),
  ticketId: text("ticketId"),
  outcome: text("outcome", { enum: TICKET_MAIL_OUTCOMES }).notNull(),
  reason: text("reason"),
  processedAt: ts("processedAt").notNull(),
});

export const ticketCanned = sqliteTable("ticket_canned", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  category: text("category", { enum: TICKET_CATEGORIES }),
  sortOrder: integer("sortOrder").notNull().default(0),
  createdAt: ts("createdAt").notNull(),
  updatedAt: ts("updatedAt").notNull(),
});

export const ticketBlock = sqliteTable(
  "ticket_block",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: TICKET_BLOCK_KINDS }).notNull(),
    /** Lowercase address or domain. */
    value: text("value").notNull(),
    note: text("note").notNull().default(""),
    createdById: text("createdById"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [uniqueIndex("ticket_block_kind_value_uq").on(t.kind, t.value)],
);

/** Rate-limit events shared across processes; the worker deletes rows older than 2 days. */
export const ticketRate = sqliteTable(
  "ticket_rate",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    bucket: text("bucket").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("ticket_rate_bucket_at_idx").on(t.bucket, t.at)],
);

/** Proof-of-work challenges already redeemed. */
export const ticketPowUsed = sqliteTable("ticket_pow_used", {
  id: text("id").primaryKey(),
  expiresAt: ts("expiresAt").notNull(),
});

// ---------------------------------------------------------------------------
// External API for AI agents (docs/api/DESIGN.md). Columns that reference users are plain text
// (no FK), as everywhere else: users are banned, never deleted.
// ---------------------------------------------------------------------------

export const API_QUOTA_BUCKETS = ["approvals", "drafts", "ai_tokens", "upload_bytes", "download_bytes", "costly"] as const;
export type ApiQuotaBucket = (typeof API_QUOTA_BUCKETS)[number];
/** Daily limits of a key, one per bucket (DESIGN §6). */
export type ApiQuotas = Record<ApiQuotaBucket, number>;

export const API_ACTION_KINDS = ["quote.send", "receipt.send", "status.notify", "share.create"] as const;
export const API_ACTION_STATUSES = ["pending", "approved", "done", "failed", "rejected", "cancelled", "expired"] as const;
export const API_IDEMPOTENCY_STATES = ["pending", "done", "unknown"] as const;
export const API_AUDIT_AGG_KINDS = ["auth_fail", "rate_limited", "forbidden"] as const;

/** An API key. The secret is never stored: `secretHash` = HMAC-SHA256(pepper[pepperVersion], secret), hex. */
export const apiKey = sqliteTable(
  "api_key",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    note: text("note").notNull().default(""),
    /** Public part of the key (12 chars base32), looked up on every request. */
    keyId: text("keyId").notNull().unique(),
    secretHash: text("secretHash").notNull(),
    pepperVersion: integer("pepperVersion").notNull().default(1),
    /** The service account (user.isService) the key acts as. */
    userId: text("userId").notNull(),
    scopes: json<string[]>("scopes").notNull(),
    /** Allowed CIDRs (IPv4/IPv6); null = any address. */
    allowedCidrs: json<string[] | null>("allowedCidrs"),
    quotas: json<ApiQuotas>("quotas").notNull(),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    expiresAt: ts("expiresAt").notNull(),
    lastUsedAt: ts("lastUsedAt"),
    lastUsedIp: text("lastUsedIp"),
    revokedAt: ts("revokedAt"),
    revokedById: text("revokedById"),
    /** Set when the admins were told the key expires soon (once per key). */
    expiryWarnedAt: ts("expiryWarnedAt"),
  },
  (t) => [index("api_key_userId_idx").on(t.userId)],
);

/** One row per authenticated request, after the rate limit. Never bodies, queries or authorization headers. */
export const apiAudit = sqliteTable(
  "api_audit",
  {
    id: text("id").primaryKey(),
    apiKeyId: text("apiKeyId").notNull(),
    userId: text("userId").notNull(),
    requestId: text("requestId").notNull(),
    method: text("method").notNull(),
    operationId: text("operationId"),
    resourceType: text("resourceType"),
    resourceId: text("resourceId"),
    status: integer("status").notNull(),
    errorCode: text("errorCode"),
    ip: text("ip"),
    userAgent: text("userAgent"),
    durationMs: integer("durationMs").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("api_audit_apiKeyId_at_idx").on(t.apiKeyId, t.at), index("api_audit_at_idx").on(t.at)],
);

/**
 * Failures aggregated per minute (401 / 429 / 403), flushed from memory every minute.
 * `subject` is `key:<apiKeyId>` or `ip:<address>`; `bucketMinute` is the start of the minute.
 */
export const apiAuditAgg = sqliteTable(
  "api_audit_agg",
  {
    bucketMinute: ts("bucketMinute").notNull(),
    kind: text("kind", { enum: API_AUDIT_AGG_KINDS }).notNull(),
    subject: text("subject").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucketMinute, t.kind, t.subject] })],
);

/** Reservation and stored outcome of a mutation, for `Idempotency-Key` (kept 7 days). */
export const apiIdempotency = sqliteTable(
  "api_idempotency",
  {
    apiKeyId: text("apiKeyId").notNull(),
    key: text("key").notNull(),
    method: text("method").notNull(),
    /** Route template, not the concrete path. */
    route: text("route").notNull(),
    /** sha256(method, route template, canonical body). */
    requestHash: text("requestHash").notNull(),
    state: text("state", { enum: API_IDEMPOTENCY_STATES }).notNull().default("pending"),
    status: integer("status"),
    responseJson: text("responseJson"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [uniqueIndex("api_idempotency_key_uq").on(t.apiKeyId, t.key), index("api_idempotency_createdAt_idx").on(t.createdAt)],
);

/** Daily usage of a quota bucket per key. `day` is YYYY-MM-DD in Europe/Rome. */
export const apiQuota = sqliteTable(
  "api_quota",
  {
    apiKeyId: text("apiKeyId").notNull(),
    day: text("day").notNull(),
    bucket: text("bucket", { enum: API_QUOTA_BUCKETS }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.apiKeyId, t.day, t.bucket] })],
);

/** A request of an agent that needs a person's approval before anything reaches a third party. */
export const apiAction = sqliteTable(
  "api_action",
  {
    id: text("id").primaryKey(),
    apiKeyId: text("apiKeyId").notNull(),
    /** The service account that proposed it. */
    userId: text("userId").notNull(),
    kind: text("kind", { enum: API_ACTION_KINDS }).notNull(),
    status: text("status", { enum: API_ACTION_STATUSES }).notNull().default("pending"),
    targetType: text("targetType").notNull(),
    targetId: text("targetId").notNull(),
    payload: json<Record<string, unknown>>("payload").notNull(),
    /** Recipients resolved when the request was proposed. */
    recipients: json<string[]>("recipients").notNull(),
    /** Outcome after approval: no tokens, no public URLs. */
    result: json<Record<string, unknown> | null>("result"),
    error: text("error"),
    createdAt: ts("createdAt").notNull(),
    decidedById: text("decidedById"),
    decidedAt: ts("decidedAt"),
    /** The customer's email was changed by a service account in the 7 days before the request. */
    contactChangedWarning: bool("contactChangedWarning").notNull().default(false),
  },
  (t) => [index("api_action_status_createdAt_idx").on(t.status, t.createdAt), index("api_action_apiKeyId_idx").on(t.apiKeyId)],
);
