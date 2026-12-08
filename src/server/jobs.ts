import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod-it";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { assignmentRule, customer, domainName, job, jobAssignee, statusEvent } from "@/db/schema";
import { JOB_CODE_PREFIX } from "@/domain/catalog";
import { formatJobCode } from "@/domain/codes";
import { DESCRIPTION_MAX, DESCRIPTION_MIN, isDeadline, MSG, TITLE_MAX } from "@/domain/intake";
import { projectHref } from "@/domain/paths";
import { matchAssignees, matchRuleAssignees, type Rule } from "@/domain/rules";
import { getActiveUserIds } from "@/server/active-users";
import type { Deps } from "@/server/deps";
import { currentSelection, loadJobCatalog, validateSelection, writeSelection } from "@/server/categories";
import { IntakeFieldError } from "@/server/errors";
import { nextSequence } from "@/server/sequences";

export { getActiveUserIds, IntakeFieldError };
export type Job = typeof job.$inferSelect;

const optText = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const URG = ["standard", "priorita", "emergenza"] as const;

const title = z
  .string({ error: MSG.title })
  .trim()
  .min(1, MSG.title)
  .max(TITLE_MAX, MSG.titleLong);
const description = z
  .string({ error: MSG.description })
  .trim()
  .min(DESCRIPTION_MIN, MSG.description)
  .max(DESCRIPTION_MAX, `Brief troppo lungo (massimo ${DESCRIPTION_MAX} caratteri)`);
const deadline = z.string().refine(isDeadline, MSG.deadline);

/** "Nuovo progetto": the customer must already exist (`customerId`; see server/intake.ts `submitCustomer`). */
export const intakeInput = z
  .object({
    customerId: z.string({ error: MSG.customer }).min(1, MSG.customer),
    title,
    /** At least one active category. */
    categoryIds: z.array(z.string().min(1, MSG.categoryInvalid), { error: MSG.categories }).min(1, MSG.categories).max(20),
    /** Optional services; each must belong to one of the chosen categories. */
    serviceIds: z.array(z.string().min(1, MSG.serviceInvalid)).max(60).optional(),
    description,
    urgency: z.enum(URG),
    deadline: deadline.optional(),
    domainId: optText,
    linkedJobId: optText,
    /** Explicit assignees; absent or empty = the assignment rules decide. */
    assigneeIds: z.array(z.string().min(1)).max(50).optional(),
  });
export type IntakeInput = z.input<typeof intakeInput>;

export const LINK_MISSING = "Il progetto collegato non esiste";
export const LINK_INVALID = "Puoi collegare solo un altro progetto dello stesso cliente";
export const ASSIGNEE_INACTIVE = "Utente non attivo: non può essere assegnato";

/** A linked project must exist and belong to the same customer; a project can't link to itself. */
function assertLinkable(db: Db, linkedId: string, owner: { customerId: string; selfId?: string }) {
  const linked = db
    .select({ id: job.id, customerId: job.customerId })
    .from(job)
    .where(eq(job.id, linkedId))
    .get();
  if (!linked) throw new IntakeFieldError("linkedJobId", LINK_MISSING);
  if (linked.id === owner.selfId || linked.customerId !== owner.customerId) {
    throw new IntakeFieldError("linkedJobId", LINK_INVALID);
  }
}

/** A linked domain must exist and belong to the project's customer. */
export function assertDomainOfCustomer(db: Db, domainId: string, customerId: string) {
  const d = db.select({ customerId: domainName.customerId }).from(domainName).where(eq(domainName.id, domainId)).get();
  if (!d) throw new IntakeFieldError("domainId", MSG.domainMissing);
  if (d.customerId !== customerId) throw new IntakeFieldError("domainId", MSG.domainOtherCustomer);
}

/** A transaction exposes the same query API as Db (sync driver). */
function asDb(tx: unknown): Db {
  return tx as Db;
}

function romeYear(d: Date): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric" }).format(d));
}

function loadRules(db: Db): Rule[] {
  return db.select().from(assignmentRule).orderBy(assignmentRule.position).all();
}

/**
 * Recompute the assignees of a project from the rules. Existing assignees are kept;
 * only missing ones are added. Returns the newly added user ids. Run it inside
 * a transaction when combined with other writes; call `deps.notify` afterwards.
 *
 * `fallbackToAll` (creation only): with no matching rule every active user is assigned.
 * On later edits a project that matches no rule keeps its current assignees instead.
 */
export function recomputeAssignees(db: Db, jobId: string, { fallbackToAll = true } = {}): string[] {
  const j = db.select().from(job).where(eq(job.id, jobId)).get();
  if (!j) throw new Error("Progetto non trovato");
  const sel = currentSelection(db, jobId);
  const wanted = (fallbackToAll ? matchAssignees : matchRuleAssignees)(
    loadRules(db),
    { categoryIds: sel.categoryIds, serviceIds: sel.serviceIds, urgency: j.urgency },
    getActiveUserIds(db),
  );
  const current = new Set(
    db.select().from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId),
  );
  const added = wanted.filter((u) => !current.has(u));
  for (const userId of added) db.insert(jobAssignee).values({ jobId, userId }).run();
  return added;
}

/** The one notification for "you were assigned to a project", by the rules or by hand (Task 12b). */
export function assignmentNotice(
  j: { id: string; code: string; title: string },
  customerName: string,
  userIds: string[],
): Parameters<Deps["notify"]>[0] {
  return {
    userIds,
    title: `Assegnato progetto ${j.code}`,
    body: `${j.title} · ${customerName}`,
    url: projectHref(j.id),
  };
}

/** Fire-and-forget `deps.notify` (never blocks or fails the caller); skipped when nobody is addressed. */
export function fireNotify(deps: Deps, payload: Parameters<Deps["notify"]>[0]) {
  if (payload.userIds.length === 0) return;
  try {
    deps.notify(payload).catch((e) => console.error("[notify] failed", e));
  } catch (e) {
    console.error("[notify] failed", e);
  }
}

/** Everything in one transaction; `deps.notify` fires after commit. */
export function createJob(
  db: Db,
  rawInput: IntakeInput,
  byUserId: string,
  deps: Deps,
): { job: Job; assigneeIds: string[] } {
  const input = intakeInput.parse(rawInput);
  const now = deps.now();

  const result = db.transaction((txn) => {
    const tx = asDb(txn);
    const cust = tx.select().from(customer).where(eq(customer.id, input.customerId)).get();
    if (!cust) throw new IntakeFieldError("customerId", "Cliente non trovato");
    if (input.linkedJobId) assertLinkable(tx, input.linkedJobId, { customerId: input.customerId });
    if (input.domainId) assertDomainOfCustomer(tx, input.domainId, input.customerId);

    const selection = validateSelection(tx, input);
    const n = nextSequence(tx, `job:${JOB_CODE_PREFIX}:${romeYear(now)}`);
    const id = crypto.randomUUID();
    const row = tx
      .insert(job)
      .values({
        id,
        code: formatJobCode(romeYear(now), n),
        customerId: input.customerId,
        status: "brief",
        urgency: input.urgency,
        title: input.title,
        description: input.description,
        deadline: input.deadline ?? null,
        domainId: input.domainId ?? null,
        linkedJobId: input.linkedJobId ?? null,
        publicToken: randomBytes(32).toString("base64url"),
        createdById: byUserId,
        createdAt: now,
        updatedAt: now,
        statusChangedAt: now,
      })
      .returning()
      .get();
    if (!row) throw new Error("Creazione progetto fallita");
    writeSelection(tx, id, selection);

    tx.insert(statusEvent)
      .values({
        id: crypto.randomUUID(),
        jobId: id,
        from: null,
        to: "brief",
        byUserId,
        at: now,
        emailStatus: "disattivata",
      })
      .run();
    let assigneeIds: string[];
    const explicit = [...new Set(input.assigneeIds ?? [])];
    if (explicit.length > 0) {
      // chosen by hand: they replace the rules (and the "everybody" fallback) for this project
      const active = new Set(getActiveUserIds(tx));
      if (explicit.some((u) => !active.has(u))) throw new IntakeFieldError("assigneeIds", ASSIGNEE_INACTIVE);
      for (const userId of explicit) tx.insert(jobAssignee).values({ jobId: id, userId }).run();
      assigneeIds = explicit;
    } else {
      assigneeIds = recomputeAssignees(tx, id);
    }
    return { job: row, assigneeIds, customerName: cust.name };
  });

  fireNotify(deps, {
    userIds: result.assigneeIds,
    title: `Nuovo progetto ${result.job.code}`,
    body: `${result.job.title} · ${result.customerName}`,
    url: projectHref(result.job.id),
  });
  return { job: result.job, assigneeIds: result.assigneeIds };
}

export const jobPatch = z
  .object({
    urgency: z.enum(URG),
    title,
    /** Replaces the categories (at least one); services of removed categories are dropped. */
    categoryIds: z.array(z.string().min(1, MSG.categoryInvalid), { error: MSG.categories }).min(1, MSG.categories).max(20),
    /** Replaces the services (each of a selected category). */
    serviceIds: z.array(z.string().min(1, MSG.serviceInvalid)).max(60),
    description,
    deadline: deadline.nullable(),
    domainId: z.string().nullable(),
    linkedJobId: z.string().nullable(),
  })
  .partial()
  .strict();
export type JobPatch = z.input<typeof jobPatch>;

const emptyToNull = (v: string | null | undefined) => (v ? v : null);

/**
 * Edit the project fields. When urgency, categories or services change, assignees are
 * recomputed (existing ones kept, new ones added and notified). If no rule matches the
 * new values nobody is added: the "all active users" fallback applies only at creation.
 */
export function updateJobDetails(
  db: Db,
  id: string,
  rawPatch: JobPatch,
  byUserId: string,
  deps: Deps,
): { job: Job; addedAssigneeIds: string[] } {
  void byUserId;
  const p = jobPatch.parse(rawPatch);
  const now = deps.now();
  const out = db.transaction((txn) => {
    const tx = asDb(txn);
    const prev = tx.select().from(job).where(eq(job.id, id)).get();
    if (!prev) throw new Error("Progetto non trovato");
    const set: Partial<typeof job.$inferInsert> = { updatedAt: now };
    if (p.urgency !== undefined) set.urgency = p.urgency;
    if (p.title !== undefined) set.title = p.title;
    let selectionChanged = false;
    if (p.categoryIds !== undefined || p.serviceIds !== undefined) {
      const cur = currentSelection(tx, id);
      const categoryIds = p.categoryIds ?? cur.categoryIds;
      // only the categories change: services of the categories left are dropped, the others stay
      const catalogOfService = new Map(loadJobCatalog(tx, id).services.map((s) => [s.id, s.categoryId]));
      const serviceIds = p.serviceIds ?? cur.serviceIds.filter((sid) => categoryIds.includes(catalogOfService.get(sid) ?? ""));
      const next = validateSelection(tx, { categoryIds, serviceIds }, cur);
      const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
      selectionChanged = !same(next.categoryIds, cur.categoryIds) || !same(next.serviceIds, cur.serviceIds);
      if (selectionChanged) writeSelection(tx, id, next);
    }
    if (p.description !== undefined) set.description = p.description;
    if (p.deadline !== undefined) set.deadline = emptyToNull(p.deadline);
    if (p.domainId !== undefined) {
      set.domainId = emptyToNull(p.domainId);
      if (set.domainId) assertDomainOfCustomer(tx, set.domainId, prev.customerId);
    }
    if (p.linkedJobId !== undefined) {
      set.linkedJobId = emptyToNull(p.linkedJobId);
      if (set.linkedJobId) assertLinkable(tx, set.linkedJobId, { customerId: prev.customerId, selfId: id });
    }
    const row = tx.update(job).set(set).where(eq(job.id, id)).returning().get();
    if (!row) throw new Error("Progetto non trovato");
    const routing =
      (p.urgency !== undefined && p.urgency !== prev.urgency) ||
      selectionChanged;
    const added = routing ? recomputeAssignees(tx, id, { fallbackToAll: false }) : [];
    const cust = tx.select().from(customer).where(eq(customer.id, row.customerId)).get();
    return { row, added, customerName: cust?.name ?? "" };
  });
  fireNotify(deps, assignmentNotice(out.row, out.customerName, out.added));
  return { job: out.row, addedAssigneeIds: out.added };
}
