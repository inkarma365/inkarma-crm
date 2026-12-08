import type { Locale } from "@/i18n/locales";
import { and, asc, count, desc, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, jobAssignee, jobCategory, jobService, quoteLink, user } from "@/db/schema";
import type { CategoryRef, ServiceRef } from "@/domain/categories";
import { URGENCY_OPTIONS, type Urgency } from "@/domain/intake";
import { STATUSES, type Status } from "@/domain/status";
import { loadJobCatalogs } from "@/server/categories";

export type { Urgency };
const URGENCY_KEYS = URGENCY_OPTIONS.map((o) => o.key);

/** "aperte" = every non-terminal status (the default view); "tutte" = no status filter. */
export type StatusFilter = Status | "aperte" | "tutte";

export type JobListFilter = {
  /** Projects having at least ONE of these categories (OR). */
  categoryIds?: string[];
  customerId?: string;
  /** Language of the category and service names (default Italian). */
  locale?: Locale;
  status?: StatusFilter;
  assigneeId?: string;
  urgency?: Urgency;
  /** Projects having at least ONE of these services (OR). */
  serviceIds?: string[];
  /** Text search on code, title and customer name / company (case-insensitive). */
  q?: string;
};

export type JobListRow = {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  /** The customer's raw fields (short forms such as "Mario R." on the home list). */
  customer: { kind: "privato" | "azienda"; name: string; companyName: string | null };
  title: string;
  /** The project's categories (catalog order; archived ones included). */
  categories: CategoryRef[];
  /** The project's services. */
  services: ServiceRef[];
  /** Expected delivery (Rome day `YYYY-MM-DD`), or null. */
  deadline: string | null;
  status: Status;
  urgency: Urgency;
  assignees: { id: string; name: string }[];
  createdAt: Date;
  statusChangedAt: Date;
  /**
   * Only for status proposta_inviata with a quote link: when the customer first opened it, or null
   * when not yet. Absent for every other row.
   */
  quoteOpenedAt?: Date | null;
};

const TERMINAL: Status[] = ["chiuso", "annullato"];
const STATUS_KEYS = STATUSES.map((s) => s.key) as Status[];
export const LIST_LIMIT = 200;

export function parseStatusFilter(v: unknown): StatusFilter {
  return typeof v === "string" && (v === "tutte" || v === "aperte" || STATUS_KEYS.includes(v as Status))
    ? (v as StatusFilter)
    : "aperte";
}
/**
 * `?categoria=a&categoria=b` / `?servizio=x` value (a string or a list of strings): the known ids, no
 * duplicates; `undefined` when none is left (no filter). `known`: the ids that exist (archived ones too).
 */
export function parseIdList(v: unknown, known: Iterable<string>): string[] | undefined {
  const ok = new Set(known);
  const list = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && ok.has(x));
  return list.length ? [...new Set(list)] : undefined;
}
export function parseUrgency(v: unknown): Urgency | undefined {
  return typeof v === "string" && URGENCY_KEYS.includes(v as Urgency) ? (v as Urgency) : undefined;
}

function baseConds(f: JobListFilter): SQL[] {
  const c: SQL[] = [];
  if (f.categoryIds?.length) {
    c.push(inArray(job.id, sql`(select ${jobCategory.jobId} from ${jobCategory} where ${inArray(jobCategory.categoryId, f.categoryIds)})`));
  }
  if (f.serviceIds?.length) {
    c.push(inArray(job.id, sql`(select ${jobService.jobId} from ${jobService} where ${inArray(jobService.serviceId, f.serviceIds)})`));
  }
  if (f.customerId) c.push(eq(job.customerId, f.customerId));
  if (f.urgency) c.push(eq(job.urgency, f.urgency));
  const q = f.q?.trim().slice(0, 100);
  if (q) {
    const pat = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const like = (col: SQL | typeof job.code) => sql`${col} like ${pat} escape '\\'`;
    c.push(or(like(job.code), like(job.title), like(sql`${customer.name}`), like(sql`${customer.companyName}`))!);
  }
  if (f.assigneeId) {
    c.push(
      inArray(
        job.id,
        // subquery: jobs assigned to that user
        sql`(select ${jobAssignee.jobId} from ${jobAssignee} where ${jobAssignee.userId} = ${f.assigneeId})`,
      ),
    );
  }
  return c;
}

function statusCond(s: StatusFilter | undefined): SQL | undefined {
  if (!s || s === "tutte") return undefined;
  if (s === "aperte") return notInArray(job.status, TERMINAL);
  return eq(job.status, s);
}

const URGENCY_RANK = sql`case ${job.urgency} when 'emergenza' then 0 when 'priorita' then 1 else 2 end`;

/**
 * Jobs for a list (at most `limit`; null = all of them). Open work (default) is sorted as a queue: urgency first, then the
 * longest-waiting status change; closed/all views show the most recent changes first.
 */
export function listJobs(db: Db, f: JobListFilter, limit: number | null = LIST_LIMIT): JobListRow[] {
  const conds = [...baseConds(f), statusCond(f.status)].filter(Boolean) as SQL[];
  const s = f.status ?? "aperte";
  const queue = s === "aperte" || (s !== "tutte" && !TERMINAL.includes(s));
  const order = queue ? [URGENCY_RANK, asc(job.statusChangedAt)] : [desc(job.statusChangedAt)];
  const rows = db
    .select({
      id: job.id,
      code: job.code,
      customerId: job.customerId,
      customerName: customer.name,
      companyName: customer.companyName,
      customerKind: customer.kind,
      title: job.title,
      deadline: job.deadline,
      status: job.status,
      urgency: job.urgency,
      createdAt: job.createdAt,
      statusChangedAt: job.statusChangedAt,
    })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(...order)
    .limit(limit ?? -1) // SQLite: a negative LIMIT means no limit
    .all();
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const assignees = db
    .select({ jobId: jobAssignee.jobId, id: user.id, name: user.name })
    .from(jobAssignee)
    .innerJoin(user, eq(user.id, jobAssignee.userId))
    .where(inArray(jobAssignee.jobId, ids))
    .orderBy(asc(user.name))
    .all();
  const catalogs = loadJobCatalogs(db, ids, f.locale);
  // first open of the current quote link, for the rows waiting on an answer
  const waiting = rows.filter((r) => r.status === "proposta_inviata").map((r) => r.id);
  const opened = new Map(
    waiting.length === 0
      ? []
      : db
          .select({ jobId: job.id, at: quoteLink.firstOpenedAt })
          .from(quoteLink)
          .innerJoin(job, and(eq(job.id, quoteLink.jobId), eq(job.quoteVersion, quoteLink.version)))
          .where(inArray(job.id, waiting))
          .all()
          .map((q) => [q.jobId, q.at] as const),
  );
  return rows.map(({ companyName, customerKind, ...r }) => ({
    ...r,
    ...(opened.has(r.id) ? { quoteOpenedAt: opened.get(r.id) ?? null } : {}),
    categories: catalogs.get(r.id)?.categories ?? [],
    services: catalogs.get(r.id)?.services ?? [],
    customerName: companyName ? `${companyName} · ${r.customerName}` : r.customerName,
    customer: { kind: customerKind, name: r.customerName, companyName },
    assignees: assignees.filter((a) => a.jobId === r.id).map(({ id, name }) => ({ id, name })),
  }));
}

/** Count per status with the other filters applied (for the status chips). */
export function statusCounts(db: Db, f: Omit<JobListFilter, "status">): Record<Status, number> {
  const conds = baseConds(f);
  const rows = db
    .select({ status: job.status, n: count() })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(job.status)
    .all();
  const out = Object.fromEntries(STATUS_KEYS.map((k) => [k, 0])) as Record<Status, number>;
  for (const r of rows) out[r.status] = r.n;
  return out;
}

/** Active users (for the assignee filter), by name. */
export function listUsers(db: Db): { id: string; name: string }[] {
  return db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(sql`coalesce(${user.banned}, 0) = 0 and ${user.isService} = 0`)
    .orderBy(asc(user.name))
    .all();
}

/** Number of projects per category with the other filters applied (the category chips; a project counts once per category). */
export function categoryCounts(db: Db, f: Omit<JobListFilter, "categoryIds">): Record<string, number> {
  const conds = [...baseConds(f), statusCond(f.status)].filter(Boolean) as SQL[];
  const rows = db
    .select({ id: jobCategory.categoryId, n: count() })
    .from(jobCategory)
    .innerJoin(job, eq(job.id, jobCategory.jobId))
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(jobCategory.categoryId)
    .all();
  return Object.fromEntries(rows.map((r) => [r.id, r.n]));
}
