import { and, asc, desc, eq, inArray, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, jobAssignee, note, statusEvent, user } from "@/db/schema";
import { STATUSES, type Status } from "@/domain/status";
import { listAttachments } from "@/server/attachments";
import { currentSelection, loadJobCatalogs } from "@/server/categories";
import type { Job } from "@/server/jobs";
import { listJobTasks } from "@/server/tasks";
import {
  jobEtagCore,
  toAttachmentDto,
  toJobSummary,
  toNoteDto,
  type JobDetailDto,
  type JobSummaryDto,
} from "./dto/jobs";
import { etagOf } from "./etag";
import { iso, isoOrNull } from "./dto/common";

/** What the key may see beyond the project itself (docs/api/DESIGN.md §4, cross-scope rule). */
export type JobViewScopes = { customers: boolean; tasks: boolean };

/** `status` filter of the list: one status, `aperte` (every non-terminal one) or `tutte`. */
export const JOB_STATUS_FILTERS = ["aperte", "tutte", ...STATUSES.map((s) => s.key)] as [string, ...string[]];

export type JobListQuery = {
  status: string;
  customerId?: string;
  assigneeId?: string;
  updatedSince?: Date;
  after?: { updatedAt: number; id: string };
  limit: number;
};

const customerLabel = (c: { kind: "privato" | "azienda"; name: string; companyName: string | null }) =>
  (c.kind === "azienda" && c.companyName) || c.name;

function assigneesOf(db: Db, ids: string[]): Map<string, { id: string; name: string }[]> {
  const out = new Map<string, { id: string; name: string }[]>(ids.map((i) => [i, []]));
  if (ids.length === 0) return out;
  const rows = db
    .select({ jobId: jobAssignee.jobId, id: user.id, name: user.name })
    .from(jobAssignee)
    .innerJoin(user, eq(user.id, jobAssignee.userId))
    .where(inArray(jobAssignee.jobId, ids))
    .orderBy(asc(user.name), asc(user.id))
    .all();
  for (const r of rows) out.get(r.jobId)!.push({ id: r.id, name: r.name });
  return out;
}

function summaries(db: Db, rows: { job: Job; customer: typeof customer.$inferSelect }[], scopes: JobViewScopes): JobSummaryDto[] {
  const ids = rows.map((r) => r.job.id);
  const catalogs = loadJobCatalogs(db, ids);
  const people = assigneesOf(db, ids);
  return rows.map((r) =>
    toJobSummary({
      job: r.job,
      ...(scopes.customers ? { customerName: customerLabel(r.customer) } : {}),
      categories: catalogs.get(r.job.id)?.categories ?? [],
      services: catalogs.get(r.job.id)?.services ?? [],
      assignees: people.get(r.job.id) ?? [],
    }),
  );
}

/** Newest update first (keyset on `updatedAt`, `id`); `hasMore` says whether a next page exists. */
export function listJobsPage(db: Db, q: JobListQuery, scopes: JobViewScopes): { items: JobSummaryDto[]; last: Job | null; hasMore: boolean } {
  const conds: SQL[] = [];
  if (q.status === "aperte") conds.push(notInArray(job.status, ["chiuso", "annullato"]));
  else if (q.status !== "tutte") conds.push(eq(job.status, q.status as Status));
  if (q.customerId) conds.push(eq(job.customerId, q.customerId));
  if (q.assigneeId) {
    conds.push(inArray(job.id, sql`(select ${jobAssignee.jobId} from ${jobAssignee} where ${jobAssignee.userId} = ${q.assigneeId})`));
  }
  if (q.updatedSince) conds.push(sql`${job.updatedAt} >= ${q.updatedSince.getTime()}`);
  if (q.after) {
    const t = new Date(q.after.updatedAt);
    conds.push(or(lt(job.updatedAt, t), and(eq(job.updatedAt, t), lt(job.id, q.after.id)))!);
  }
  const rows = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(job.updatedAt), desc(job.id))
    .limit(q.limit + 1)
    .all();
  const page = rows.slice(0, q.limit);
  return { items: summaries(db, page, scopes), last: page.at(-1)?.job ?? null, hasMore: rows.length > q.limit };
}

export function getJobRow(db: Db, id: string): Job | null {
  return db.select().from(job).where(eq(job.id, id)).get() ?? null;
}

/** The ETag of a project, from the stored row (the same value a GET answers with). `db` may be a transaction. */
export function jobEtag(db: Db, j: Job): string {
  return etagOf(jobEtagCore(j, currentSelection(db, j.id)));
}

/** The detail of a project, or null when it does not exist. */
export function loadJobDetail(db: Db, id: string, scopes: JobViewScopes): JobDetailDto | null {
  const row = db.select({ job, customer }).from(job).innerJoin(customer, eq(customer.id, job.customerId)).where(eq(job.id, id)).get();
  if (!row) return null;
  const [head] = summaries(db, [row], scopes);
  const noteRows = db
    .select({ n: note, authorName: user.name })
    .from(note)
    .leftJoin(user, eq(user.id, note.authorId))
    .where(eq(note.jobId, id))
    .orderBy(asc(note.createdAt), asc(note.id))
    .all();
  const history = db.select().from(statusEvent).where(eq(statusEvent.jobId, id)).orderBy(asc(statusEvent.at), asc(statusEvent.id)).all();
  const detail: JobDetailDto = {
    ...head,
    description: row.job.description,
    notes: noteRows.map((r) => toNoteDto(r.n, r.authorName ?? (r.n.authorId === "cliente" ? "Cliente" : "Utente rimosso"), { customers: scopes.customers })),
    statusHistory: history.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      byUserId: e.byUserId,
      byCustomer: e.byCustomer,
      at: iso(e.at),
    })),
    // signature images are attachments too: only the photos are shown
    attachments: listAttachments(db, id, "foto").map(toAttachmentDto),
  };
  if (scopes.tasks) {
    detail.tasks = listJobTasks(db, id).map((t) => ({
      id: t.id,
      title: t.title,
      dueDate: t.dueDate,
      assigneeId: t.assigneeId,
      doneAt: isoOrNull(t.doneAt),
      createdAt: iso(t.createdAt),
    }));
  }
  return detail;
}
