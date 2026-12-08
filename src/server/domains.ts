import { and, asc, eq, gte, like, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainCheck, domainName, service, type SiteStatus } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { defaultMonitorUrl, normalizeDomainName } from "@/domain/domain-name";
import { daysBetweenKeys, isDateKey } from "@/domain/rome-time";
import { UserError } from "@/server/errors";
import { assertPerson } from "@/server/mail/drafts";
import type { MailUser } from "@/server/mail/access";
import { z } from "@/lib/zod-it";

export type DomainRow = typeof domainName.$inferSelect;

/** Company name for companies, else the person's name (same rule as server/renewals.ts). */
export const customerLabel = (c: { kind: string; name: string; companyName: string | null }) =>
  c.kind === "azienda" && c.companyName ? c.companyName : c.name;

const INVALID_NAME = "Dominio non valido: scrivi ad esempio esempio.it";

const httpUrl = z
  .string()
  .trim()
  .max(500, "L'indirizzo è troppo lungo (massimo 500 caratteri)")
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
    } catch {
      return false;
    }
  }, "Indirizzo da controllare non valido: scrivi ad esempio https://esempio.it/")
  .refine((v) => {
    try {
      const u = new URL(v);
      return !u.username && !u.password;
    } catch {
      return true; // already reported by the check above
    }
  }, "L'indirizzo da controllare non può contenere nome utente o password");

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
  customerId: z.string().trim().min(1, "Scegli il cliente"),
  managedByUs: z.boolean().default(true),
  /** Cents; null = not set. The action converts the typed euros with parseEuro. */
  renewalPriceCents: z
    .number()
    .int("Importo non valido")
    .min(0, "L'importo non può essere negativo")
    .max(100_000_000, "Importo troppo alto")
    .nullable()
    .default(null),
  reminderEnabled: z.boolean().default(true),
  /** `YYYY-MM-DD` or empty. */
  expiresAtManual: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || isDateKey(v), "Data di scadenza non valida")
    .transform((v) => (v === "" ? null : v)),
  monitorEnabled: z.boolean().default(true),
  monitorUrl: z
    .union([z.literal(""), httpUrl])
    .default("")
    .transform((v) => (v === "" ? null : v)),
  notes: z
    .string()
    .trim()
    .max(2000, "Le note sono troppo lunghe (massimo 2000 caratteri)")
    .default("")
    .transform((v) => (v === "" ? null : v)),
});
export type DomainInput = z.input<typeof domainInput>;

/** A domain clash (name already registered, services of the current customer linked): typed so callers need not parse the message. */
export class DomainConflictError extends UserError {
  constructor(message: string, readonly kind: "duplicate" | "linked_services") {
    super(message);
    this.name = "DomainConflictError";
  }
}

/** The clash message when `name` is already registered (for the customer who owns it). */
function duplicateError(db: Db, name: string): UserError {
  const owner = db
    .select({ kind: customer.kind, name: customer.name, companyName: customer.companyName })
    .from(domainName)
    .innerJoin(customer, eq(customer.id, domainName.customerId))
    .where(eq(domainName.name, name))
    .get();
  return new DomainConflictError(`Il dominio ${name} è già registrato per il cliente ${owner ? customerLabel(owner) : "sconosciuto"}`, "duplicate");
}

function assertCustomer(db: Db, customerId: string) {
  if (!db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).get()) {
    throw new UserError("Cliente non trovato");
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
  if (!db.select({ id: domainName.id }).from(domainName).where(eq(domainName.id, id)).get()) throw new UserError("Dominio non trovato");
  db.update(domainName).set({ agentEditedAt: null }).where(eq(domainName.id, id)).run();
}

function writeDomain(db: Db, id: string, i: z.output<typeof domainInput>, now: Date, check?: DomainCheck, opts: DomainWriteOptions = {}): DomainRow {
  const prev = db.select().from(domainName).where(eq(domainName.id, id)).get();
  if (!prev) throw new UserError("Dominio non trovato");
  check?.(prev);
  assertCustomer(db, i.customerId);
  if (db.select({ id: domainName.id }).from(domainName).where(and(eq(domainName.name, i.name), ne(domainName.id, id))).get()) {
    throw duplicateError(db, i.name);
  }
  if (prev.customerId !== i.customerId) {
    const linked = db.select({ id: service.id }).from(service)
      .where(and(eq(service.domainId, id), ne(service.customerId, i.customerId))).all().length;
    if (linked > 0) {
      throw new DomainConflictError(
        `Il dominio è collegato a ${linked === 1 ? "un servizio" : `${linked} servizi`} del cliente attuale: scollegali o eliminali prima di cambiare cliente`,
        "linked_services",
      );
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
    if (!row) throw new UserError("Dominio non trovato");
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

export type DomainDetail = DomainRow & {
  customerName: string;
  customerLabel: string;
  expiryKey: string | null;
};

export function getDomain(db: Db, id: string, todayKey?: string): (DomainDetail & { daysLeft: number | null }) | null {
  const r = db
    .select({ d: domainName, c: customer })
    .from(domainName)
    .innerJoin(customer, eq(customer.id, domainName.customerId))
    .where(eq(domainName.id, id))
    .get();
  if (!r) return null;
  const expiryKey = effectiveExpiryKey(r.d);
  return {
    ...r.d,
    customerName: r.c.name,
    customerLabel: customerLabel(r.c),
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
    .innerJoin(customer, eq(customer.id, domainName.customerId))
    .where(and(...conds))
    .orderBy(asc(domainName.name))
    .all();

  let list: DomainListRow[] = rows.map(({ d, c }) => {
    const expiryKey = effectiveExpiryKey(d);
    return {
      ...d,
      customerName: c.name,
      customerLabel: customerLabel(c),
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
