/**
 * «Contesto cliente» of a sender (docs/posta/DESIGN.md): the CRM customer behind an email address,
 * matched on `customer.email`, else on the domain of one of their domains. Read only. No access
 * check: customers are visible to every user; callers check the access to the message.
 */
import { and, asc, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, job, service } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { domainOf, normalizeEmail } from "@/domain/mail/addresses";
import { projectHref } from "@/domain/paths";
import { addDaysKey, daysBetweenKeys, romeDateKey } from "@/domain/rome-time";
import { STATUS_LABELS, type Status } from "@/domain/status";

/** Renewals shown: expired or expiring within this many days. */
const RENEWAL_WINDOW_DAYS = 60;
const MAX_PROJECTS = 10;

export type CustomerContext = {
  match: "email" | "dominio";
  customer: { id: string; name: string; companyName: string | null; email: string | null; phone: string | null; href: string };
  /** Open projects (not closed nor cancelled), most recently updated first. */
  projects: { id: string; code: string; title: string; status: Status; statusLabel: string; href: string }[];
  /** `expiresOn`: Rome day, null when unknown. */
  domains: { id: string; name: string; expiresOn: string | null }[];
  /** Domains and services expiring within 60 days (or already expired), soonest first. `days` < 0 = expired. */
  renewals: { kind: "dominio" | "servizio"; id: string; name: string; date: string; days: number }[];
};

type CustomerRow = typeof customer.$inferSelect;

function findCustomer(db: Db, address: string): { row: CustomerRow; match: "email" | "dominio" } | null {
  const byEmail = db
    .select()
    .from(customer)
    .where(sql`lower(trim(${customer.email})) = ${address}`)
    .orderBy(desc(customer.createdAt))
    .get();
  if (byEmail) return { row: byEmail, match: "email" };

  // `shop.example.com` matches the customer's `example.com`: try the domain and its parents
  const labels = domainOf(address).split(".");
  for (let i = 0; i + 1 < labels.length; i++) {
    const found = db
      .select({ customer })
      .from(domainName)
      .innerJoin(customer, eq(customer.id, domainName.customerId))
      .where(sql`lower(${domainName.name}) = ${labels.slice(i).join(".")}`)
      .get();
    if (found) return { row: found.customer, match: "dominio" };
  }
  return null;
}

export function getCustomerContext(db: Db, fromAddress: string, now: Date = new Date()): CustomerContext | null {
  const address = normalizeEmail(fromAddress);
  if (!address.includes("@")) return null;
  const found = findCustomer(db, address);
  if (!found) return null;
  const { row, match } = found;

  const projects = db
    .select({ id: job.id, code: job.code, title: job.title, status: job.status })
    .from(job)
    .where(and(eq(job.customerId, row.id), notInArray(job.status, ["chiuso", "annullato"])))
    .orderBy(desc(job.updatedAt))
    .limit(MAX_PROJECTS)
    .all()
    .map((p) => ({ ...p, statusLabel: STATUS_LABELS[p.status], href: projectHref(p.id) }));

  const domains = db
    .select({ id: domainName.id, name: domainName.name, expiresAt: domainName.expiresAt, expiresAtManual: domainName.expiresAtManual })
    .from(domainName)
    .where(eq(domainName.customerId, row.id))
    .orderBy(asc(domainName.name))
    .all()
    .map((d) => ({ id: d.id, name: d.name, expiresOn: effectiveExpiryKey(d) }));

  const today = romeDateKey(now);
  const until = addDaysKey(today, RENEWAL_WINDOW_DAYS);
  const services = db
    .select({ id: service.id, name: service.description, date: service.nextRenewalAt })
    .from(service)
    .where(and(eq(service.customerId, row.id), isNull(service.cancelledAt)))
    .all();
  const renewals = [
    ...domains.flatMap((d) => (d.expiresOn ? [{ kind: "dominio" as const, id: d.id, name: d.name, date: d.expiresOn }] : [])),
    ...services.map((s) => ({ kind: "servizio" as const, ...s })),
  ]
    .filter((r) => r.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => ({ ...r, days: daysBetweenKeys(today, r.date) }));

  return {
    match,
    customer: {
      id: row.id,
      name: row.name,
      companyName: row.companyName,
      email: row.email,
      phone: row.phone,
      href: `/clienti/${row.id}`,
    },
    projects,
    domains,
    renewals,
  };
}
