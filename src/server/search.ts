import type { Locale } from "@/i18n/locales";
import { and, asc, desc, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, job, service } from "@/db/schema";
import type { CategoryRef } from "@/domain/categories";
import { normalizeDomainName } from "@/domain/domain-name";
import { phoneDigits } from "@/domain/phone";
import type { Status } from "@/domain/status";
import { loadJobCatalogs } from "@/server/categories";
import { customerIdsByPhone } from "@/server/customers";

export type SearchJob = {
  id: string;
  code: string;
  customer: string;
  status: Status;
  /** The project's categories (the first one gives the colour). */
  categories: CategoryRef[];
  /** Project name. */
  title: string;
};
/** `customer` null: a domain without customer. */
export type SearchDomain = { id: string; name: string; customer: string | null };
/** Support requests (only for who may use the support desk; added by the route, see `/api/search`). */
export type SearchTicket = { id: string; code: string; subject: string; requester: string };
/** `domains` is absent when the query is too short (and for callers that only read `jobs`). */
export type SearchResult = { jobs: SearchJob[]; customers: { id: string; name: string }[]; domains?: SearchDomain[]; tickets?: SearchTicket[] };

export const SEARCH_MAX = 20;
const MAX_CUSTOMERS = 5;
const MAX_DOMAINS = 5;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const like = (col: SQL | typeof job.code, term: string) => sql`${col} like ${`%${escapeLike(term)}%`} escape '\\'`;

/**
 * Global search (⌘K): project code and title, customer name, company, email and phone digits (only
 * for phone-like queries with at least 4 digits).
 * Projects matched directly come first, then the projects of matching customers. At most 20 results.
 * Domains (by name, ASCII or Unicode form) are an extra group of at most 5, outside that cap; not
 * returned with `openOnly` (the project picker wants projects only).
 */
const CLOSED: Status[] = ["chiuso", "annullato"];

/**
 * `openOnly`: only non-terminal jobs, filtered in SQL before the cap (a customer with many closed
 * projects must not hide the open one), e.g. the job picker of "+ Attività".
 */
export function searchAll(db: Db, rawQ: string, opts: { openOnly?: boolean; directOnly?: boolean; locale?: Locale } = {}): SearchResult {
  const open = opts.openOnly ? notInArray(job.status, CLOSED) : undefined;
  const q = (rawQ ?? "").trim().slice(0, 100);
  if (q.length < 2) return { jobs: [], customers: [] };

  // customers (`directOnly`: no customer data is matched at all; projects by their own code and title only)
  const custConds: SQL[] = [
    like(sql`${customer.name}`, q),
    like(sql`${customer.companyName}`, q),
    like(sql`${customer.email}`, q),
  ];
  if (/^[\d\s+\-/.()]+$/.test(q) && phoneDigits(q).length >= 4) {
    const ids = customerIdsByPhone(db, q);
    if (ids.length) custConds.push(inArray(customer.id, ids));
  }
  const custRows = opts.directOnly
    ? []
    : db
        .select({ id: customer.id, name: customer.name })
        .from(customer)
        .where(or(...custConds))
        .orderBy(asc(customer.name))
        .limit(50)
        .all();

  // projects: by code or title
  const direct = db
    .select({ id: job.id })
    .from(job)
    .where(and(or(like(job.code, q), like(job.title, q)), open))
    .orderBy(desc(job.createdAt))
    .limit(SEARCH_MAX)
    .all()
    .map((r) => r.id);
  const viaCustomer = custRows.length
    ? db
        .select({ id: job.id })
        .from(job)
        .where(
          and(
            inArray(
              job.customerId,
              custRows.map((c) => c.id),
            ),
            open,
          ),
        )
        .orderBy(desc(job.createdAt))
        .limit(SEARCH_MAX)
        .all()
        .map((r) => r.id)
    : [];

  const customers = custRows.slice(0, MAX_CUSTOMERS);
  const jobIds = [...new Set([...direct, ...viaCustomer])].slice(0, SEARCH_MAX - customers.length);
  const domains = opts.openOnly ? undefined : searchDomains(db, q);
  if (jobIds.length === 0) return { jobs: [], customers, ...(domains && { domains }) };

  const rows = db
    .select({ id: job.id, code: job.code, title: job.title, status: job.status, customer: customer.name })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(inArray(job.id, jobIds))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const catalogs = loadJobCatalogs(db, jobIds, opts.locale);
  const jobs = jobIds.map((id) => ({ ...byId.get(id)!, categories: catalogs.get(id)?.categories ?? [] }));
  return { jobs, customers, ...(domains && { domains }) };
}

export type SearchService = { id: string; description: string; customerId: string; customer: string; cancelled: boolean };

const MAX_SERVICES = 5;

/** Services (external API search) whose description, supplier or customer matches the term; at most 5. `directOnly`: not the customer. */
export function searchServices(db: Db, rawQ: string, opts: { directOnly?: boolean } = {}): SearchService[] {
  const q = (rawQ ?? "").trim().slice(0, 100);
  if (q.length < 2) return [];
  return db
    .select({ id: service.id, description: service.description, cancelledAt: service.cancelledAt, c: customer })
    .from(service)
    .innerJoin(customer, eq(customer.id, service.customerId))
    .where(
      or(
        like(sql`${service.description}`, q),
        like(sql`${service.provider}`, q),
        ...(opts.directOnly ? [] : [like(sql`${customer.name}`, q), like(sql`${customer.companyName}`, q)]),
      ),
    )
    .orderBy(asc(service.description), asc(service.id))
    .limit(MAX_SERVICES)
    .all()
    .map((r) => ({
      id: r.id,
      description: r.description,
      customerId: r.c.id,
      customer: r.c.kind === "azienda" && r.c.companyName ? r.c.companyName : r.c.name,
      cancelled: r.cancelledAt !== null,
    }));
}

/** Domains whose name contains the term (as typed, or as its punycode form for "perché.it"). */
function searchDomains(db: Db, q: string): SearchDomain[] {
  const pats = new Set([q.toLowerCase().replace(/^www\./, ""), normalizeDomainName(q) ?? ""].filter(Boolean));
  return db
    .select({ id: domainName.id, name: domainName.name, c: customer })
    .from(domainName)
    .leftJoin(customer, eq(customer.id, domainName.customerId))
    .where(or(...[...pats].map((p) => like(sql`${domainName.name}`, p))))
    .orderBy(asc(domainName.name))
    .limit(MAX_DOMAINS)
    .all()
    .map((r) => ({ id: r.id, name: r.name, customer: r.c ? (r.c.kind === "azienda" && r.c.companyName ? r.c.companyName : r.c.name) : null }));
}
