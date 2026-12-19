import { and, asc, eq, gte, like, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainCheck, domainName, service, type SiteStatus } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { defaultMonitorUrl, normalizeDomainName } from "@/domain/domain-name";
import { daysBetweenKeys, isDateKey } from "@/domain/rome-time";
import { UserError, userError } from "@/server/errors";
import { ref, renderRef, type MessageRef } from "@/i18n/ref";
import type { Params, TextKey } from "@/i18n/translate";
import { assertPerson } from "@/server/mail/drafts";
import type { MailUser } from "@/server/mail/access";
import { z } from "@/lib/zod-it";
import msg from "@/i18n/messages/server-core";
import { vmsg } from "@/i18n/zod";

export type DomainRow = typeof domainName.$inferSelect;

/** Company name for companies, else the person's name (same rule as server/renewals.ts). */
export const customerLabel = (c: { kind: string; name: string; companyName: string | null }) =>
  c.kind === "azienda" && c.companyName ? c.companyName : c.name;

const INVALID_NAME = vmsg(msg, "domains.invalidName");

const httpUrl = z
  .string()
  .trim()
  .max(500, vmsg(msg, "domains.urlTooLong"))
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
    } catch {
      return false;
    }
  }, vmsg(msg, "domains.monitorUrlInvalid"))
  .refine((v) => {
    try {
      const u = new URL(v);
      return !u.username && !u.password;
    } catch {
      return true; // already reported by the check above
    }
  }, vmsg(msg, "domains.urlCredentials"));

/**
 * The customer is optional: empty or null = a domain of nobody. Without a customer no reminder can
 * go out, so `reminderEnabled` is forced to false (whatever was sent).
 */
export const domainInput = z.object({
  name: z
    .string()
    .trim()
    .max(300, INVALID_NAME)
    .transform((v, ctx) => {
      const n = normalizeDomainName(v);
      if (!n) ctx.issues.push({ code: "custom", message: INVALID_NAME, input: v });
      return n ?? "";
    }),
  customerId: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null)),
  managedByUs: z.boolean().default(true),
  /** Cents; null = not set. The action converts the typed euros with parseEuro. */
  renewalPriceCents: z
    .number()
    .int(vmsg(msg, "validation.amountInvalid"))
    .min(0, vmsg(msg, "validation.amountNegative"))
    .max(100_000_000, vmsg(msg, "validation.amountTooHigh"))
    .nullable()
    .default(null),
  reminderEnabled: z.boolean().default(true),
  /** `YYYY-MM-DD` or empty. */
  expiresAtManual: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || isDateKey(v), vmsg(msg, "domains.expiryInvalid"))
    .transform((v) => (v === "" ? null : v)),
  monitorEnabled: z.boolean().default(true),
  monitorUrl: z
    .union([z.literal(""), httpUrl])
    .default("")
    .transform((v) => (v === "" ? null : v)),
  notes: z
    .string()
    .trim()
    .max(2000, vmsg(msg, "validation.notesTooLong"))
    .default("")
    .transform((v) => (v === "" ? null : v)),
}).transform((i) => (i.customerId === null ? { ...i, reminderEnabled: false } : i));
export type DomainInput = z.input<typeof domainInput>;

/** A domain clash (name already registered, services of the current customer linked): typed so callers need not parse the message. */
export class DomainConflictError extends UserError {
  constructor(message: string, readonly kind: "duplicate" | "linked_services", reference?: MessageRef) {
    super(message, reference);
    this.name = "DomainConflictError";
  }
}

function domainConflict(kind: DomainConflictError["kind"], key: TextKey<typeof msg.it>, params?: Params): DomainConflictError {
  const reference = ref(msg, key, params);
  return new DomainConflictError(renderRef(reference, "it"), kind, reference);
}

/** The clash message when `name` is already registered (for the customer who owns it, if any). */
function duplicateError(db: Db, name: string): UserError {
  const found = db
    .select({ customerId: domainName.customerId, c: { kind: customer.kind, name: customer.name, companyName: customer.companyName } })
    .from(domainName)
    .leftJoin(customer, eq(customer.id, domainName.customerId))
    .where(eq(domainName.name, name))
    .get();
  if (found?.c) return domainConflict("duplicate", "domains.duplicate", { name, owner: customerLabel(found.c) });
  if (found && found.customerId === null) return domainConflict("duplicate", "domains.duplicateNoCustomer", { name });
  return domainConflict("duplicate", "domains.duplicateUnknown", { name });
}

function assertCustomer(db: Db, customerId: string | null) {
  if (customerId !== null && !db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) {
    throw userError(msg, "notFound.customer");
  }
}

const isUniqueViolation = (e: unknown) => /UNIQUE constraint failed/i.test((e as Error)?.message ?? String((e as { cause?: unknown })?.cause ?? ""));

/** `byServiceAccount` (external API) suspends the renewal reminders until a person confirms, see `confirmDomainAgentEdit`. */
export type DomainWriteOptions = { byServiceAccount?: boolean };

export function createDomain(db: Db, input: DomainInput, byUserId: string, now: Date = new Date(), opts: DomainWriteOptions = {}): DomainRow {
  const i = domainInput.parse(input);
  assertCustomer(db, i.customerId);
  if (db.select({ id: domainName.id }).from(domainName).where(eq(domainName.name, i.name)).get()) throw duplicateError(db, i.name);
  try {
    return db
      .insert(domainName)
      .values({
        id: crypto.randomUUID(),
        ...i,
        createdById: byUserId,
        createdAt: now,
        updatedAt: now,
        ...(opts.byServiceAccount ? { agentEditedAt: now } : {}),
      })
      .returning()
      .get();
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicateError(db, i.name); // lost a race with another insert
    throw e;
  }
}

/** Called with the stored row inside the write transaction, before writing (the API's If-Match check). */
export type DomainCheck = (current: DomainRow) => void;

const SITE_RESET = {
  siteStatus: null,
  siteHttpStatus: null,
  siteError: null,
  siteResponseMs: null,
  siteCheckedAt: null,
  siteStatusSince: null,
  siteFailures: 0,
  siteAlerted: false,
  sslExpiresAt: null,
  sslIssuer: null,
} as const;

/**
 * Edits a domain (the customer may change, unless services of the current customer are linked to
 * it). A new name clears what was read for the old one (WHOIS, DNS, site status): the caller
 * refreshes them again. A new monitored address clears the site status and failure streak.
 */
export function updateDomain(
  db: Db,
  id: string,
  input: DomainInput,
  now: Date = new Date(),
  check?: DomainCheck,
  opts: DomainWriteOptions = {},
): DomainRow {
  const i = domainInput.parse(input);
  return db.transaction((tx) => writeDomain(tx as unknown as Db, id, i, now, check, opts));
}

/** A person confirms what an agent wrote: the renewal reminders of the domain resume. Service accounts are refused. */
export function confirmDomainAgentEdit(db: Db, id: string, user: MailUser): void {
  assertPerson(db, user);
  if (!db.select({ id: domainName.id }).from(domainName).where(eq(domainName.id, id)).get()) throw userError(msg, "notFound.domain");
  db.update(domainName).set({ agentEditedAt: null }).where(eq(domainName.id, id)).run();
}

function writeDomain(db: Db, id: string, i: z.output<typeof domainInput>, now: Date, check?: DomainCheck, opts: DomainWriteOptions = {}): DomainRow {
  const prev = db.select().from(domainName).where(eq(domainName.id, id)).get();
  if (!prev) throw userError(msg, "notFound.domain");
  check?.(prev);
  assertCustomer(db, i.customerId);
  if (db.select({ id: domainName.id }).from(domainName).where(and(eq(domainName.name, i.name), ne(domainName.id, id))).get()) {
    throw duplicateError(db, i.name);
  }
  if (prev.customerId !== i.customerId) {
    // services always belong to a customer: without one, every linked service is of another customer
    const linked = db.select({ id: service.id }).from(service)
      .where(and(eq(service.domainId, id), i.customerId === null ? undefined : ne(service.customerId, i.customerId))).all().length;
    if (linked > 0) {
      throw linked === 1
        ? domainConflict("linked_services", "domains.linkedOne")
        : domainConflict("linked_services", "domains.linkedMany", { count: linked });
    }
  }
  const renamed = prev.name !== i.name;
  const target = (d: { name: string; monitorUrl: string | null }) => d.monitorUrl ?? defaultMonitorUrl(d.name);
  const retargeted = target(prev) !== target({ name: i.name, monitorUrl: i.monitorUrl ?? null });
  try {
    const row = db
      .update(domainName)
      .set({
        ...i,
        updatedAt: now,
        ...(opts.byServiceAccount ? { agentEditedAt: now } : {}),
        ...(renamed
          ? {
              registrar: null,
              registeredAt: null,
              expiresAt: null,
              nameservers: null,
              dnsProvider: null,
              dns: null,
              whoisStatus: null,
              whoisSource: null,
              whoisCheckedAt: null,
              whoisError: null,
              ...SITE_RESET,
            }
          : retargeted
            ? SITE_RESET
            : {}),
      })
      .where(eq(domainName.id, id))
      .returning()
      .get();
    if (!row) throw userError(msg, "notFound.domain");
    if (renamed) db.delete(domainCheck).where(eq(domainCheck.domainId, id)).run();
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicateError(db, i.name);
    throw e;
  }
}

/** `domain_check` rows go with it (cascade); services linked to it keep existing without the link (set null). */
export function deleteDomain(db: Db, id: string): void {
  db.delete(domainName).where(eq(domainName.id, id)).run();
}

/** `customerName` / `customerLabel` are null for a domain without customer. */
export type DomainDetail = DomainRow & {
  customerName: string | null;
  customerLabel: string | null;
  expiryKey: string | null;
};

export function getDomain(db: Db, id: string, todayKey?: string): (DomainDetail & { daysLeft: number | null }) | null {
  const r = db
    .select({ d: domainName, c: customer })
    .from(domainName)
    .leftJoin(customer, eq(customer.id, domainName.customerId))
    .where(eq(domainName.id, id))
    .get();
  if (!r) return null;
  const expiryKey = effectiveExpiryKey(r.d);
  return {
    ...r.d,
    customerName: r.c?.name ?? null,
    customerLabel: r.c ? customerLabel(r.c) : null,
    expiryKey,
    daysLeft: expiryKey && todayKey ? daysBetweenKeys(todayKey, expiryKey) : null,
  };
}

export const DOMAIN_FILTERS = ["tutti", "problemi", "in_scadenza", "non_gestiti"] as const;
export type DomainFilter = (typeof DOMAIN_FILTERS)[number];

/** "In scadenza" window of the list filter and of the badge colour, days. */
export const EXPIRING_DAYS = 60;
export const EXPIRY_WARN_DAYS = 30;

export type DomainListRow = DomainDetail & { daysLeft: number | null; hasProblem: boolean };

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** A monitored site that is not fine right now. */
export const hasSiteProblem = (d: Pick<DomainRow, "monitorEnabled" | "siteStatus">) =>
  d.monitorEnabled && (d.siteStatus === "errore" || d.siteStatus === "offline");

/**
 * Domains with their customer, effective expiry (never `expiresAt` alone) and days left to
 * `todayKey`. Sites with a problem first, then by expiry (no date last), then by name.
 * `q`: part of the domain name or of the customer's name / company.
 */
export function listDomains(
  db: Db,
  opts: { q?: string; filter?: DomainFilter; customerId?: string; /** `q` matches the domain name only, not the customer's data */ nameOnly?: boolean } = {},
  todayKey: string,
): DomainListRow[] {
  const conds = [];
  const q = (opts.q ?? "").trim().slice(0, 100);
  if (q) {
    const pats = new Set([q.toLowerCase(), normalizeDomainName(q) ?? ""].filter(Boolean));
    const nameConds = [...pats].map((p) => like(domainName.name, `%${escapeLike(p)}%`) as ReturnType<typeof like>);
    const cp = `%${escapeLike(q)}%`;
    conds.push(
      opts.nameOnly
        ? or(...nameConds)
        : or(
            ...nameConds,
            sql`${customer.name} like ${cp} escape '\\'`,
            sql`${customer.companyName} like ${cp} escape '\\'`,
          ),
    );
  }
  if (opts.customerId) conds.push(eq(domainName.customerId, opts.customerId));
  if (opts.filter === "non_gestiti") conds.push(eq(domainName.managedByUs, false));

  const rows = db
    .select({ d: domainName, c: customer })
    .from(domainName)
    .leftJoin(customer, eq(customer.id, domainName.customerId))
    .where(and(...conds))
    .orderBy(asc(domainName.name))
    .all();

  let list: DomainListRow[] = rows.map(({ d, c }) => {
    const expiryKey = effectiveExpiryKey(d);
    return {
      ...d,
      customerName: c?.name ?? null,
      customerLabel: c ? customerLabel(c) : null,
      expiryKey,
      daysLeft: expiryKey ? daysBetweenKeys(todayKey, expiryKey) : null,
      hasProblem: hasSiteProblem(d),
    };
  });
  if (opts.filter === "problemi") list = list.filter((d) => d.hasProblem);
  if (opts.filter === "in_scadenza") list = list.filter((d) => d.daysLeft !== null && d.daysLeft <= EXPIRING_DAYS);
  return list.sort(
    (a, b) =>
      Number(b.hasProblem) - Number(a.hasProblem) ||
      (a.expiryKey ?? "9999-99-99").localeCompare(b.expiryKey ?? "9999-99-99") ||
      a.name.localeCompare(b.name),
  );
}

export type DomainKpis = { total: number; problems: number; expiring: number; expired: number };

/** Numbers on top of the page, over all domains (not the filtered list). */
export function domainKpis(rows: DomainListRow[]): DomainKpis {
  return {
    total: rows.length,
    problems: rows.filter((d) => d.hasProblem).length,
    expiring: rows.filter((d) => d.daysLeft !== null && d.daysLeft >= 0 && d.daysLeft <= EXPIRY_WARN_DAYS).length,
    expired: rows.filter((d) => d.daysLeft !== null && d.daysLeft < 0).length,
  };
}

export type UptimeBar = { start: Date; status: SiteStatus | null };
export type DomainUptime = { pct24h: number | null; pct7d: number | null; pct30d: number | null; bars: UptimeBar[] };

const BAR_MS = 30 * 60_000;
const BARS = 48;
const DAY_MS = 86_400_000;
const SEVERITY: Record<SiteStatus, number> = { online: 0, errore: 1, offline: 2 };

/**
 * Uptime of one domain from its stored checks: share of "online" checks over 24 h / 7 d / 30 d
 * (null without checks) and 48 half-hour bars for the last 24 h, each with the worst status of
 * its period (null = no data).
 */
export function domainUptime(db: Db, id: string, now: Date): DomainUptime {
  const t0 = now.getTime();
  const rows = db
    .select({ at: domainCheck.at, status: domainCheck.status })
    .from(domainCheck)
    .where(and(eq(domainCheck.domainId, id), gte(domainCheck.at, new Date(t0 - 30 * DAY_MS))))
    .all()
    .filter((r) => r.at.getTime() <= t0);
  const pct = (days: number) => {
    const from = t0 - days * DAY_MS;
    const sel = rows.filter((r) => r.at.getTime() >= from);
    if (sel.length === 0) return null;
    return Math.round((sel.filter((r) => r.status === "online").length / sel.length) * 1000) / 10;
  };
  const first = t0 - BARS * BAR_MS;
  const worst: (SiteStatus | null)[] = Array.from({ length: BARS }, () => null);
  for (const r of rows) {
    const i = Math.floor((r.at.getTime() - first) / BAR_MS);
    if (i < 0 || i >= BARS) continue;
    const cur = worst[i];
    if (cur === null || SEVERITY[r.status] > SEVERITY[cur]) worst[i] = r.status;
  }
  return {
    pct24h: pct(1),
    pct7d: pct(7),
    pct30d: pct(30),
    bars: worst.map((status, i) => ({ start: new Date(first + i * BAR_MS), status })),
  };
}
