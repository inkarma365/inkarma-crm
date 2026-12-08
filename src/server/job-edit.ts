import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, domainName, job, jobAssignee, note, user } from "@/db/schema";
import type { CategoryRef } from "@/domain/categories";
import { describeJobChanges, type EditableJobFields } from "@/domain/job-changes";
import { isTerminal, type Status } from "@/domain/status";
import { catalogLabels, currentSelection, loadJobCatalogs } from "@/server/categories";
import type { Deps, NotifyPayload } from "@/server/deps";
import notifyErrors from "@/i18n/messages/notify-errors";
import { UserError, userError } from "@/server/errors";
import { assignmentNotice, fireNotify, getActiveUserIds, IntakeFieldError, jobPatch, updateJobDetails, type Job } from "@/server/jobs";

/**
 * Project page edits (Task 12b, I4): "Modifica progetto" and the "Assegnatari" card. Closed
 * projects (isTerminal) are frozen.
 */

export const ASSIGNEE_LAST = notifyErrors.it.user.lastAssignee;
export const ASSIGNEE_INACTIVE = notifyErrors.it.user.inactive;
/** Chiuso / annullato: no edits, no (re)assignment, no notifications. */
export const JOB_CLOSED = notifyErrors.it.job.closed;

/**
 * Fields "Modifica progetto" may send (strict). `categoryIds` / `serviceIds` replace the project's
 * categories (at least one) and services, `deadline` a
 * Rome day `YYYY-MM-DD` (null removes it), `domainId` a domain of the same customer (null removes it).
 */
export const jobEditPatch = jobPatch;
export type JobEditPatch = z.input<typeof jobEditPatch>;

type Tx = Db;
const asTx = (t: unknown) => t as Tx;

function userName(tx: Tx, id: string): string {
  // i18n: data (name used in stored timeline notes)
  return tx.select({ name: user.name }).from(user).where(eq(user.id, id)).get()?.name ?? "utente rimosso";
}

/**
 * Edits the job (via updateJobDetails) only if `expectedUpdatedAt` is still the job's updatedAt:
 * check and write happen in one synchronous transaction, otherwise STALE_STATUS and nothing is
 * written. updatedAt then strictly increases. A timeline note lists the changes ("Urgenza:
 * Normale → Urgente", …, "Assegnato a … (regole di assegnazione)"). Re-evaluating the rules
 * follows updateJobDetails; its notifications go out only after commit.
 */
export function editJob(
  db: Db,
  jobId: string,
  rawPatch: JobEditPatch,
  opts: {
    byUserId: string;
    /** The project page's guard. Omit it when `check` guards the write instead (the API's If-Match). */
    expectedUpdatedAt?: number;
    /** Runs inside the transaction on the stored job, before anything else; it may throw to refuse (nothing is written). */
    check?: (tx: Db, stored: Job) => void;
  },
  deps: Deps,
): { job: Job; addedAssigneeIds: string[]; changes: string[] } {
  const patch = jobEditPatch.parse(rawPatch);
  const queued: NotifyPayload[] = [];
  const out = db.transaction((t) => {
    const tx = asTx(t);
    const prev = tx.select().from(job).where(eq(job.id, jobId)).get();
    if (!prev) throw userError(notifyErrors, "job.notFound");
    opts.check?.(tx, prev);
    if (isTerminal(prev.status)) throw userError(notifyErrors, "job.closed");
    if (opts.expectedUpdatedAt !== undefined && prev.updatedAt.getTime() !== opts.expectedUpdatedAt) throw userError(notifyErrors, "job.stale");
    const prevFields: EditableJobFields = { ...prev, ...currentSelection(tx, jobId) };
    const at = new Date(Math.max(deps.now().getTime(), prev.updatedAt.getTime() + 1));
    let r: ReturnType<typeof updateJobDetails>;
    try {
      // nested call: a savepoint inside this transaction; notify deferred until commit
      r = updateJobDetails(tx, jobId, patch, opts.byUserId, {
        ...deps,
        now: () => at,
        notify: async (p) => {
          queued.push(p);
        },
      });
    } catch (e) {
      if (e instanceof IntakeFieldError) throw new UserError(e.message, e.ref);
      throw e;
    }
    const codeOf = (id: string) => tx.select({ code: job.code }).from(job).where(eq(job.id, id)).get()?.code ?? id;
    const domainOf = (id: string) => tx.select({ name: domainName.name }).from(domainName).where(eq(domainName.id, id)).get()?.name ?? id;
    const changes = describeJobChanges(prevFields, { ...r.job, ...currentSelection(tx, jobId) }, codeOf, domainOf, catalogLabels(tx));
    if (r.addedAssigneeIds.length) {
      // i18n: data (timeline note stored in Italian)
      changes.push(`Assegnato a ${r.addedAssigneeIds.map((id) => userName(tx, id)).join(", ")} (regole di assegnazione)`);
    }
    if (changes.length) {
      tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: opts.byUserId, body: changes.join("\n"), createdAt: at }).run();
    }
    return { job: r.job, addedAssigneeIds: r.addedAssigneeIds, changes };
  });
  for (const p of queued) fireNotify(deps, p);
  return out;
}

/** What "Modifica progetto" shows and edits, as plain data. */
export type EditableJob = {
  id: string;
  /** job.updatedAt (epoch ms): the edit is refused (STALE_STATUS) if the project changed since. */
  updatedAt: number;
  title: string;
  /** Category ids of the project (archived ones included: they stay until removed). */
  categoryIds: string[];
  /** Service ids of the project. */
  serviceIds: string[];
  urgency: "standard" | "priorita" | "emergenza";
  description: string;
  /** Rome day `YYYY-MM-DD`. */
  deadline: string | null;
  domainId: string | null;
  linkedJobId: string | null;
};

export function loadEditableJob(db: Db, jobId: string): EditableJob | null {
  const j = db.select().from(job).where(eq(job.id, jobId)).get();
  if (!j) return null;
  return {
    id: j.id,
    updatedAt: j.updatedAt.getTime(),
    title: j.title,
    ...currentSelection(db, jobId),
    urgency: j.urgency,
    description: j.description,
    deadline: j.deadline,
    domainId: j.domainId,
    linkedJobId: j.linkedJobId,
  };
}

/** Projects "Modifica progetto" may link: the other projects of the same customer. */
export type LinkCandidate = { id: string; code: string; title: string; categories: CategoryRef[]; status: Status };

export function linkCandidates(db: Db, jobId: string): LinkCandidate[] {
  const j = db.select({ customerId: job.customerId }).from(job).where(eq(job.id, jobId)).get();
  if (!j) return [];
  const rows = db
    .select({ id: job.id, code: job.code, title: job.title, status: job.status })
    .from(job)
    .where(and(eq(job.customerId, j.customerId), ne(job.id, jobId)))
    .orderBy(asc(job.createdAt))
    .all();
  const catalogs = loadJobCatalogs(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, categories: catalogs.get(r.id)?.categories ?? [] }));
}

/** Users that can be assigned (active, not banned), by name. */
export function assignableUsers(db: Db): { id: string; name: string }[] {
  const ids = getActiveUserIds(db);
  if (ids.length === 0) return [];
  return db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)).orderBy(asc(user.name)).all();
}

/**
 * Manual assignment. Adds `userId` (an active user) to the job's assignees with a timeline note
 * "Assegnato a <nome>" and notifies only that user (assignmentNotice: "Assegnato progetto <code>"),
 * unless they assigned themselves. Already assigned: nothing written, `added: false`. Closed: JOB_CLOSED.
 */
export function addAssignee(db: Db, jobId: string, userId: string, byUserId: string, deps: Deps): { added: boolean } {
  const now = deps.now();
  const out = db.transaction((t) => {
    const tx = asTx(t);
    const row = tx
      .select({ id: job.id, code: job.code, title: job.title, status: job.status, name: customer.name })
      .from(job)
      .innerJoin(customer, eq(customer.id, job.customerId))
      .where(eq(job.id, jobId))
      .get();
    if (!row) throw userError(notifyErrors, "job.notFound");
    if (isTerminal(row.status)) throw userError(notifyErrors, "job.closed");
    if (!getActiveUserIds(tx).includes(userId)) throw userError(notifyErrors, "user.inactive");
    const exists = tx.select().from(jobAssignee).where(and(eq(jobAssignee.jobId, jobId), eq(jobAssignee.userId, userId))).get();
    if (exists) return null;
    tx.insert(jobAssignee).values({ jobId, userId }).run();
    // i18n: data (timeline note stored in Italian)
    tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body: `Assegnato a ${userName(tx, userId)}`, createdAt: now }).run();
    // same wording as the rule-based assignment (updateJobDetails)
    return assignmentNotice(row, row.name, [userId]);
  });
  if (!out) return { added: false };
  if (userId !== byUserId) fireNotify(deps, out);
  return { added: true };
}

/** Removes `userId` from the assignees (note "Rimossa l'assegnazione a <nome>"); the last one stays: ASSIGNEE_LAST. */
export function removeAssignee(db: Db, jobId: string, userId: string, byUserId: string, now: Date = new Date()): { removed: boolean } {
  return db.transaction((t) => {
    const tx = asTx(t);
    const j = tx.select({ status: job.status }).from(job).where(eq(job.id, jobId)).get();
    if (!j) throw userError(notifyErrors, "job.notFound");
    if (isTerminal(j.status)) throw userError(notifyErrors, "job.closed");
    const current = tx.select().from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId);
    if (!current.includes(userId)) return { removed: false };
    if (current.length <= 1) throw userError(notifyErrors, "user.lastAssignee");
    tx.delete(jobAssignee).where(and(eq(jobAssignee.jobId, jobId), eq(jobAssignee.userId, userId))).run();
    // i18n: data (timeline note stored in Italian)
    tx.insert(note)
      .values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body: `Rimossa l'assegnazione a ${userName(tx, userId)}`, createdAt: now })
      .run();
    return { removed: true };
  });
}
