import { desc, eq, and, ne } from "drizzle-orm";
import { ZodError, type z } from "zod";
import type { Db } from "@/db/client";
import type { Locale } from "@/i18n/locales";
import coreMessages from "@/i18n/messages/server-core";
import { renderRef } from "@/i18n/ref";
import { tFor } from "@/i18n/translate";
import { localizeZodIssue } from "@/i18n/zod";
import { domainName, job } from "@/db/schema";
import {
  fieldErrorsFromIssues,
  intakeTarget,
  isIntakeId,
  type CustomerOption,
  type DomainOption,
  type FieldErrors,
  type IntakeAfter,
  type LinkableJob,
} from "@/domain/intake";
import { createCustomer, customerInput, type Customer } from "@/server/customers";
import type { Deps } from "@/server/deps";
import { createJob, IntakeFieldError, intakeInput } from "@/server/jobs";

/** Server glue for the "Nuovo progetto" form: maps service results/errors to plain, Italian, JSON-safe results. */

export type IntakeResult =
  | { ok: true; jobId: string; code: string; url: string }
  | { ok: false; fieldErrors?: FieldErrors; formError?: string };

export type CustomerResult = { ok: true; customer: CustomerOption } | { ok: false; fieldErrors: FieldErrors };

const localizedFieldErrors = (issues: z.core.$ZodIssue[], locale: Locale) =>
  fieldErrorsFromIssues(issues.map((i) => ({ path: i.path, message: localizeZodIssue(i, locale) })));

export function toCustomerOption(c: Customer): CustomerOption {
  return {
    id: c.id,
    kind: c.kind,
    name: c.name,
    companyName: c.companyName,
    phone: c.phone,
    email: c.email,
    addressParts: c.addressParts ?? null,
    addressText: c.address ?? null,
  };
}

/**
 * Submit idempotency without a schema change: the projects created for recent client intakeIds
 * (per user), kept in memory for ~10 minutes; past 500 entries the oldest are dropped.
 * A save whose response got lost is retried with the same intakeId (it lives in the draft) and
 * gets the project already created back, never a second one.
 * Assumes the single-process deploy (pm2, one instance): with several processes, or across a
 * restart, the memory isn't shared and a retry could still create a duplicate.
 */
const RECENT_TTL_MS = 10 * 60_000;
const RECENT_MAX = 500;
const recentIntakes = new Map<string, { jobId: string; code: string; at: number }>();

function recentIntake(db: Db, key: string, now: number): { jobId: string; code: string } | null {
  for (const [k, v] of recentIntakes) {
    if (now - v.at <= RECENT_TTL_MS) break; // insertion order ≈ age: the rest is newer
    recentIntakes.delete(k);
  }
  const hit = recentIntakes.get(key);
  if (!hit || now - hit.at > RECENT_TTL_MS) return null;
  if (!db.select({ id: job.id }).from(job).where(eq(job.id, hit.jobId)).get()) {
    recentIntakes.delete(key);
    return null;
  }
  return hit;
}

function rememberIntake(key: string, jobId: string, code: string, now: number) {
  recentIntakes.delete(key);
  recentIntakes.set(key, { jobId, code, at: now });
  while (recentIntakes.size > RECENT_MAX) recentIntakes.delete(recentIntakes.keys().next().value!);
}

/**
 * Validates and creates the project; never throws for user errors. With an `intakeId` already used
 * by the same user in the last ~10 minutes, returns that project instead of creating a second one.
 */
export function submitIntake(
  db: Db,
  raw: unknown,
  after: IntakeAfter,
  byUserId: string,
  deps: Deps,
  intakeId?: unknown,
  locale: Locale = "it",
): IntakeResult {
  const key = isIntakeId(intakeId) ? `${byUserId}:${intakeId.toLowerCase()}` : null;
  const now = deps.now().getTime();
  const done = key ? recentIntake(db, key, now) : null;
  if (done) return { ok: true, jobId: done.jobId, code: done.code, url: intakeTarget(done.jobId, after) };
  const parsed = intakeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: localizedFieldErrors(parsed.error.issues, locale) };
  try {
    const { job: row } = createJob(db, parsed.data, byUserId, deps);
    if (key) rememberIntake(key, row.id, row.code, now);
    return { ok: true, jobId: row.id, code: row.code, url: intakeTarget(row.id, after) };
  } catch (e) {
    if (e instanceof IntakeFieldError) {
      const message = e.ref ? renderRef(e.ref, locale) : e.message;
      return e.field ? { ok: false, fieldErrors: { [e.field]: message } } : { ok: false, formError: message };
    }
    if (e instanceof ZodError) return { ok: false, fieldErrors: localizedFieldErrors(e.issues, locale) };
    console.error("[intake] createJob failed", e);
    return { ok: false, formError: tFor(coreMessages, locale)("intake.saveFailed") };
  }
}

export function submitCustomer(db: Db, raw: unknown, now: Date, locale: Locale = "it"): CustomerResult {
  const parsed = customerInput.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: localizedFieldErrors(parsed.error.issues, locale) };
  return { ok: true, customer: toCustomerOption(createCustomer(db, parsed.data, now)) };
}

/**
 * Other projects of a customer, newest first, for "Progetto collegato". `exceptJobId`: the project
 * being edited (it cannot link to itself).
 */
export function linkableJobs(db: Db, customerId: string, opts: { exceptJobId?: string; limit?: number } = {}): LinkableJob[] {
  return db
    .select({ id: job.id, code: job.code, title: job.title, createdAt: job.createdAt, status: job.status })
    .from(job)
    .where(and(eq(job.customerId, customerId), opts.exceptJobId ? ne(job.id, opts.exceptJobId) : undefined))
    .orderBy(desc(job.createdAt))
    .limit(opts.limit ?? 30)
    .all()
    .map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** Domains of a customer, by name, for the project's "Dominio" field. */
export function customerDomainOptions(db: Db, customerId: string): DomainOption[] {
  return db
    .select({ id: domainName.id, name: domainName.name })
    .from(domainName)
    .where(eq(domainName.customerId, customerId))
    .orderBy(domainName.name)
    .all();
}
