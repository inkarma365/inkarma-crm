import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  customType,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { AddressParts } from "../domain/address.ts";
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
/** Conditions as signed: workspace, rendered text, its sha256 (hex) and the time of the snapshot (epoch ms). */
export type ConditionsSnapshot = { workspace: "web" | "mkt"; text: string; hash: string; at: number };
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
};

export const job = sqliteTable(
  "job",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(),
    workspace: text("workspace", { enum: ["web", "mkt"] }).notNull(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    status: text("status", { enum: STATUSES }).notNull(),
    urgency: text("urgency", { enum: URGENCIES }).notNull(),
    /** Project name (max 120), shown wherever the old code showed the devices. */
    title: text("title").notNull(),
    /** Project type key (`PROJECT_TYPES` in domain/catalog.ts). */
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

/** The last "Novità" release (src/domain/news.ts) each account has read. No row: none yet. */
export const newsSeen = sqliteTable("news_seen", {
  userId: text("userId").primaryKey(),
  lastSeen: integer("lastSeen").notNull(),
  seenAt: ts("seenAt").notNull(),
});

export const assignmentRule = sqliteTable("assignment_rule", {
  id: text("id").primaryKey(),
  workspace: text("workspace", { enum: ["web", "mkt"] }).notNull(),
  projectType: text("projectType"),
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
 * A customer's domain. `name` is the registrable domain, lowercase ASCII (punycode for IDN), no
 * trailing dot, unique. WHOIS/RDAP columns are written only by server/domain-lookup; monitor
 * columns (`site*`, `ssl*`) only by server/uptime. `expiresAtManual` (a Rome day) wins over
 * `expiresAt` when the registry does not answer (see effectiveExpiry in domain/domain-expiry.ts).
 */
export const domainName = sqliteTable(
  "domain_name",
  {
    id: text("id").primaryKey(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    name: text("name").notNull().unique(),
    /** Registration renewed by us (reminders to the customer, renewal price). */
    managedByUs: integer("managedByUs", { mode: "boolean" }).notNull().default(true),
    /** Yearly price charged to the customer for the renewal, cents (VAT excluded). */
    renewalPriceCents: integer("renewalPriceCents"),
    reminderEnabled: integer("reminderEnabled", { mode: "boolean" }).notNull().default(true),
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
