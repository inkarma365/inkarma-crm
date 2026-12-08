import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiQuota, type ApiQuotaBucket } from "@/db/schema";
import { romeDateKey } from "@/domain/rome-time";

/** Default daily limits of a new key (docs/api/DESIGN.md §6). */
export const DEFAULT_QUOTAS: Record<ApiQuotaBucket, number> = {
  approvals: 30,
  drafts: 100,
  ai_tokens: 200_000,
  upload_bytes: 500 * 1024 * 1024,
  download_bytes: 2 * 1024 * 1024 * 1024,
  costly: 100,
};

/** The quota day (`YYYY-MM-DD`, Europe/Rome) of an instant. */
export function quotaDay(now: Date): string {
  return romeDateKey(now);
}

/**
 * Takes `n` units of `bucket` for today, atomically: the row is created at 0 if needed, then
 * `UPDATE … WHERE count + n <= limit` either adds them or changes nothing. Two concurrent requests
 * can never go over the limit. Returns false (nothing consumed) when it would exceed it.
 */
export function consumeQuota(db: Db, apiKeyId: string, bucket: ApiQuotaBucket, n: number, limit: number, now: Date): boolean {
  if (!Number.isInteger(n) || n < 0) throw new Error("quota amount must be a non-negative integer");
  const day = quotaDay(now);
  return db.transaction((tx) => {
    tx.insert(apiQuota).values({ apiKeyId, day, bucket, count: 0 }).onConflictDoNothing().run();
    const r = tx
      .update(apiQuota)
      .set({ count: sql`${apiQuota.count} + ${n}` })
      .where(and(eq(apiQuota.apiKeyId, apiKeyId), eq(apiQuota.day, day), eq(apiQuota.bucket, bucket), sql`${apiQuota.count} + ${n} <= ${limit}`))
      .run();
    return Number(r.changes) > 0;
  });
}

/** Units of `bucket` still available today (never negative). */
export function quotaRemaining(db: Db, apiKeyId: string, bucket: ApiQuotaBucket, limit: number, now: Date): number {
  return Math.max(0, limit - quotaUsage(db, apiKeyId, quotaDay(now))[bucket]);
}

/**
 * Adds `n` units of `bucket` for today without a limit check: for costs known only after the work is
 * done (tokens of an AI run). The next request sees the bucket full and is refused.
 */
export function chargeQuota(db: Db, apiKeyId: string, bucket: ApiQuotaBucket, n: number, now: Date): void {
  if (!Number.isInteger(n) || n < 0) throw new Error("quota amount must be a non-negative integer");
  if (n === 0) return;
  db.insert(apiQuota)
    .values({ apiKeyId, day: quotaDay(now), bucket, count: n })
    .onConflictDoUpdate({ target: [apiQuota.apiKeyId, apiQuota.day, apiQuota.bucket], set: { count: sql`${apiQuota.count} + ${n}` } })
    .run();
}

/** Usage of every bucket on `day` (YYYY-MM-DD, Europe/Rome); buckets never used count 0. */
export function quotaUsage(db: Db, apiKeyId: string, day: string): Record<ApiQuotaBucket, number> {
  const out: Record<ApiQuotaBucket, number> = { approvals: 0, drafts: 0, ai_tokens: 0, upload_bytes: 0, download_bytes: 0, costly: 0 };
  const rows = db.select().from(apiQuota).where(and(eq(apiQuota.apiKeyId, apiKeyId), eq(apiQuota.day, day))).all();
  for (const r of rows) out[r.bucket] = r.count;
  return out;
}
