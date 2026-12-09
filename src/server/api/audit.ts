import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull, like, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { API_AUDIT_AGG_KINDS, apiAction, apiAudit, apiAuditAgg, apiIdempotency, apiKey, user } from "@/db/schema";
import type { NotifyPayload } from "@/server/deps";
import apiMessages from "@/i18n/messages/api-settings";
import approvalsMessages from "@/i18n/messages/approvals";
import { tFor } from "@/i18n/translate";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
export const AUDIT_RETENTION_DAYS = 90;
export const AUDIT_AGG_RETENTION_DAYS = 30;
export const IDEMPOTENCY_RETENTION_DAYS = 7;
export const ACTION_EXPIRY_DAYS = 7;
export const KEY_EXPIRY_WARNING_DAYS = 7;

export type AuditRow = {
  apiKeyId: string;
  userId: string;
  requestId: string;
  method: string;
  operationId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  status: number;
  errorCode?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  durationMs: number;
  at?: Date;
};

/** One row per authenticated request. Never bodies, queries or authorization headers: the row type has no field for them. */
export function writeAudit(db: Db, row: AuditRow): void {
  db.insert(apiAudit)
    .values({
      id: randomUUID(),
      apiKeyId: row.apiKeyId,
      userId: row.userId,
      requestId: row.requestId,
      method: row.method,
      operationId: row.operationId ?? null,
      resourceType: row.resourceType ?? null,
      resourceId: row.resourceId ?? null,
      status: row.status,
      errorCode: row.errorCode ?? null,
      ip: row.ip ?? null,
      userAgent: row.userAgent ? row.userAgent.slice(0, 200) : null,
      durationMs: Math.max(0, Math.round(row.durationMs)),
      at: row.at ?? new Date(),
    })
    .run();
}

// ── aggregates of failures (401 / 429 / 403) ─────────────────────────────────────────────────

export type AggKind = (typeof API_AUDIT_AGG_KINDS)[number];

/** `key:<apiKeyId>` or `ip:<address>`. */
export type AggSubject = `key:${string}` | `ip:${string}`;

type AggState = {
  counts: Map<string, { minute: number; kind: AggKind; subject: string; count: number }>;
  /** `apiKey.id` → when its last anomaly notification went out (one per key per hour; single process, so memory is enough). */
  anomalyNotified: Map<string, number>;
};
const g = globalThis as { __apiAudit?: AggState };
function agg(): AggState {
  return (g.__apiAudit ??= { counts: new Map(), anomalyNotified: new Map() });
}

/** Drops pending aggregates and the anomaly memory without writing them (tests). */
export function resetAuditAggregates(): void {
  g.__apiAudit = { counts: new Map(), anomalyNotified: new Map() };
}

/** Counts one failure in memory; `flushAggregates` writes the minute's totals. */
export function recordAggregate(kind: AggKind, subject: AggSubject, nowMs: number = Date.now()): void {
  const minute = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
  const id = `${minute}|${kind}|${subject}`;
  const e = agg().counts.get(id);
  if (e) e.count++;
  else agg().counts.set(id, { minute, kind, subject, count: 1 });
}

/** Writes (adds to) every pending aggregate and clears memory. Returns the rows written. A failed write keeps the counts for the next flush. */
export function flushAggregates(db: Db): number {
  const entries = [...agg().counts.entries()];
  let written = 0;
  for (const [id, e] of entries) {
    try {
      db.insert(apiAuditAgg)
        .values({ bucketMinute: new Date(e.minute), kind: e.kind, subject: e.subject, count: e.count })
        .onConflictDoUpdate({
          target: [apiAuditAgg.bucketMinute, apiAuditAgg.kind, apiAuditAgg.subject],
          set: { count: sql`${apiAuditAgg.count} + ${e.count}` },
        })
        .run();
      agg().counts.delete(id);
      written++;
    } catch (err) {
      console.error("[api] audit aggregate not written", err instanceof Error ? err.message : err);
    }
  }
  return written;
}

// ── retention ───────────────────────────────────────────────────────────────────────────────

export type CleanupResult = {
  audit: number;
  agg: number;
  idempotency: number;
  actionsExpired: number;
  actionsInterrupted: number;
  keyWarnings: number;
};

/** An approved request still not finished after this long lost its process (crash, restart) mid-way. */
export const INTERRUPTED_ACTION_AFTER_MS = 15 * MINUTE_MS;
export const INTERRUPTED_ACTION_ERROR = approvalsMessages.it.error.interrupted;

/**
 * `approved` is the short state between the person's click and the end of the send. A row stuck in
 * it for 15 minutes was cut by a crash or restart: it becomes `failed` with a fixed message, and is
 * never retried automatically (the email may or may not have left; a person checks).
 */
export function failInterruptedActions(db: Db, now: Date): number {
  return Number(
    db
      .update(apiAction)
      .set({ status: "failed", error: INTERRUPTED_ACTION_ERROR })
      .where(and(eq(apiAction.status, "approved"), lt(apiAction.decidedAt, new Date(now.getTime() - INTERRUPTED_ACTION_AFTER_MS))))
      .run().changes,
  );
}

// ── grouped anomaly notifications (spec §3) ─────────────────────────────────────────────────

/** More than this many 401 + 403 + 429 on one key in the last hour is an anomaly worth telling the admins. The spec gives no number. */
export const ANOMALY_THRESHOLD = 20;
export const ANOMALY_WINDOW_MS = 60 * MINUTE_MS;

const adminIds = (db: Db): string[] =>
  db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "admin"), eq(user.isService, false), or(isNull(user.banned), eq(user.banned, false))))
    .all()
    .map((a) => a.id);

/**
 * Sums the failures (auth_fail, forbidden, rate_limited) of each `key:<id>` over the last hour from
 * the written aggregates; above `ANOMALY_THRESHOLD` the admins (never service accounts) get one
 * notification, at most one per key per hour. Fixed wording: nothing from a request ends up in it.
 */
export async function notifyAnomalies(db: Db, now: Date, deps: { notify: (p: NotifyPayload) => Promise<void> }): Promise<number> {
  const since = new Date(now.getTime() - ANOMALY_WINDOW_MS);
  const total = sql<number>`sum(${apiAuditAgg.count})`;
  const hot = db
    .select({ subject: apiAuditAgg.subject, total })
    .from(apiAuditAgg)
    .where(and(like(apiAuditAgg.subject, "key:%"), inArray(apiAuditAgg.kind, [...API_AUDIT_AGG_KINDS]), gt(apiAuditAgg.bucketMinute, since)))
    .groupBy(apiAuditAgg.subject)
    .having(sql`${total} > ${ANOMALY_THRESHOLD}`)
    .all();
  const memory = agg().anomalyNotified;
  let sent = 0;
  for (const { subject } of hot) {
    const keyId = subject.slice("key:".length);
    const last = memory.get(keyId);
    if (last !== undefined && now.getTime() - last < ANOMALY_WINDOW_MS) continue;
    const k = db.select({ name: apiKey.name }).from(apiKey).where(eq(apiKey.id, keyId)).get();
    if (!k) continue;
    const userIds = adminIds(db);
    if (userIds.length === 0) continue;
    memory.set(keyId, now.getTime());
    sent++;
    try {
      await deps.notify({
        userIds,
        text: (locale) => {
          const t = tFor(apiMessages, locale);
          return { title: t("notify.anomalyTitle"), body: t("notify.anomalyBody", { name: k.name, threshold: ANOMALY_THRESHOLD }) };
        },
        url: "/impostazioni/api",
        tag: `api-anomaly-${keyId}`,
      });
    } catch (e) {
      console.error("[api] anomaly notification not sent", e instanceof Error ? e.message : e);
    }
  }
  return sent;
}

/** The minute step of the worker: write the aggregates, close interrupted approvals, report bursts of failures. */
export async function minuteTick(db: Db, now: Date, deps: { notify: (p: NotifyPayload) => Promise<void> }): Promise<void> {
  flushAggregates(db);
  failInterruptedActions(db, now);
  await notifyAnomalies(db, now, deps);
}

/**
 * Daily housekeeping (docs/api/DESIGN.md §10): retention of `api_audit` (90 days), `api_audit_agg`
 * (30) and `api_idempotency` (7); `api_action` pending for more than 7 days → `expired`; admins are
 * told once, through `deps.notify`, that a key expires within 7 days (`expiryWarnedAt` marks it). Without
 * `deps` the warnings are skipped and not marked.
 */
export async function cleanupApi(db: Db, now: Date, deps?: { notify: (p: NotifyPayload) => Promise<void> }): Promise<CleanupResult> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const audit = Number(db.delete(apiAudit).where(lt(apiAudit.at, ago(AUDIT_RETENTION_DAYS))).run().changes);
  const aggN = Number(db.delete(apiAuditAgg).where(lt(apiAuditAgg.bucketMinute, ago(AUDIT_AGG_RETENTION_DAYS))).run().changes);
  const idem = Number(db.delete(apiIdempotency).where(lt(apiIdempotency.createdAt, ago(IDEMPOTENCY_RETENTION_DAYS))).run().changes);
  const actionsExpired = Number(
    db
      .update(apiAction)
      .set({ status: "expired", decidedAt: now })
      .where(and(eq(apiAction.status, "pending"), lt(apiAction.createdAt, ago(ACTION_EXPIRY_DAYS))))
      .run().changes,
  );
  const actionsInterrupted = failInterruptedActions(db, now);
  const keyWarnings = deps ? await warnExpiringKeys(db, now, deps) : 0;
  return { audit, agg: aggN, idempotency: idem, actionsExpired, actionsInterrupted, keyWarnings };
}

async function warnExpiringKeys(db: Db, now: Date, deps: { notify: (p: NotifyPayload) => Promise<void> }): Promise<number> {
  const soon = new Date(now.getTime() + KEY_EXPIRY_WARNING_DAYS * DAY_MS);
  const due = db
    .select({ id: apiKey.id, name: apiKey.name, expiresAt: apiKey.expiresAt })
    .from(apiKey)
    .where(and(isNull(apiKey.revokedAt), isNull(apiKey.expiryWarnedAt), gt(apiKey.expiresAt, now), lte(apiKey.expiresAt, soon)))
    .all();
  if (due.length === 0) return 0;
  const admins = adminIds(db);
  let warned = 0;
  for (const k of due) {
    // taken first, atomically: two processes never warn twice
    const claimed = db
      .update(apiKey)
      .set({ expiryWarnedAt: now })
      .where(and(eq(apiKey.id, k.id), isNull(apiKey.expiryWarnedAt)))
      .run();
    if (Number(claimed.changes) === 0) continue;
    warned++;
    const days = Math.max(1, Math.ceil((k.expiresAt.getTime() - now.getTime()) / DAY_MS));
    try {
      await deps.notify({
        userIds: admins,
        text: (locale) => {
          const t = tFor(apiMessages, locale);
          return { title: t("notify.expiryTitle"), body: t.plural("notify.expiryBody", days, { name: k.name }) };
        },
        url: "/impostazioni/api",
        tag: `api-key-expiry-${k.id}`,
      });
    } catch (e) {
      console.error("[api] expiry warning not sent", e instanceof Error ? e.message : e);
    }
  }
  return warned;
}
