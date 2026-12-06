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
import { deepStripControls } from "./sanitize.ts";

export const STATUSES = [
  "preso_in_carico",
  "in_diagnosi",
  "preventivo_inviato",
  "approvato",
  "rifiutato",
  "in_lavorazione",
  "pronto",
  "riconsegnato",
  "annullato",
] as const;
export type JobStatus = (typeof STATUSES)[number];

export const URGENCIES = ["standard", "priorita", "emergenza"] as const;
export const INTAKE_MODES = ["banco", "corriere"] as const;
export const ATTACHMENT_KINDS = ["foto", "scansione_firma", "firma"] as const;
export const EMAIL_STATUSES = [
  "inviata",
  "non_inviata_no_email",
  "disattivata",
  "errore",
] as const;
export const EVENT_KINDS = [
  "consegna",
  "ritiro",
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

export const device = sqliteTable(
  "device",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    brand: text("brand"),
    model: text("model"),
    capacity: text("capacity"),
    serial: text("serial").notNull().unique(),
    serialGenerated: integer("serialGenerated", { mode: "boolean" })
      .notNull()
      .default(false),
    printedSerial: text("printedSerial"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("device_printedSerial_idx").on(t.printedSerial)],
);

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
export type ConditionsSnapshot = { workspace: "rd" | "re"; text: string; hash: string; at: number };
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
    workspace: text("workspace", { enum: ["rd", "re"] }).notNull(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    status: text("status", { enum: STATUSES }).notNull(),
    urgency: text("urgency", { enum: URGENCIES }).notNull(),
    category: text("category"),
    symptoms: json<string[]>("symptoms").notNull(),
    description: text("description").notNull(),
    priorityData: text("priorityData"),
    secretEnc: text("secretEnc"),
    destinationMedia: text("destinationMedia"),
    accessories: text("accessories"),
    visualCondition: text("visualCondition"),
    intakeMode: text("intakeMode", { enum: INTAKE_MODES }).notNull(),
    tracking: text("tracking"),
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
    index("job_signToken_idx").on(t.signToken),
    // "already signed" lookups of used sign links (server/signature.ts jobSignedWithLink)
    index("job_signature_linkHash_idx").on(sql`json_extract(${t.signature}, '$.linkHash')`),
  ],
);

export const jobDevice = sqliteTable(
  "job_device",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    deviceId: text("deviceId")
      .notNull()
      .references(() => device.id),
    position: integer("position"),
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.deviceId] }),
    index("job_device_deviceId_idx").on(t.deviceId),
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
    workspace: text("workspace", { enum: ["rd", "re"] }),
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
  workspace: text("workspace", { enum: ["rd", "re"] }).notNull(),
  deviceType: text("deviceType"),
  category: text("category"),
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

export const secretReveal = sqliteTable(
  "secret_reveal",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    userId: text("userId").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("secret_reveal_jobId_idx").on(t.jobId)],
);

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
