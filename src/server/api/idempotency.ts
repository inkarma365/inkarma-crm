import { and, eq, inArray, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiIdempotency } from "@/db/schema";

/** A reservation still `pending` after this long is closed as `unknown`. */
export const PENDING_MAX_MS = 10 * 60_000;
export const IDEMPOTENCY_TTL_MS = 7 * 86_400_000;

export type ClaimInput = {
  apiKeyId: string;
  key: string;
  method: string;
  /** Route template, not the concrete path. */
  route: string;
  /** sha256(method, route template, canonical body). */
  requestHash: string;
  now: Date;
};

export type ClaimResult =
  | { kind: "new" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "in_progress" }
  | { kind: "mismatch" }
  | { kind: "unknown" };

/**
 * Reserves `(apiKeyId, key)` with one atomic INSERT (unique index). When the key exists:
 * a different hash → mismatch; done → replay of the stored answer; pending for less than 10 minutes →
 * in_progress; pending for longer (or already closed as unknown) → unknown. A row older than 7 days
 * is dropped first, so the key can be used again.
 */
export function claim(db: Db, c: ClaimInput): ClaimResult {
  return db.transaction((tx) => {
    tx.delete(apiIdempotency)
      .where(and(eq(apiIdempotency.apiKeyId, c.apiKeyId), eq(apiIdempotency.key, c.key), lt(apiIdempotency.createdAt, new Date(c.now.getTime() - IDEMPOTENCY_TTL_MS))))
      .run();
    const ins = tx
      .insert(apiIdempotency)
      .values({ apiKeyId: c.apiKeyId, key: c.key, method: c.method, route: c.route, requestHash: c.requestHash, state: "pending", createdAt: c.now })
      .onConflictDoNothing()
      .run();
    if (Number(ins.changes) > 0) return { kind: "new" } as const;
    const row = tx.select().from(apiIdempotency).where(and(eq(apiIdempotency.apiKeyId, c.apiKeyId), eq(apiIdempotency.key, c.key))).get();
    if (!row) return { kind: "in_progress" } as const; // deleted between the two statements: cannot happen inside a transaction
    if (row.requestHash !== c.requestHash) return { kind: "mismatch" } as const;
    if (row.state === "done") return { kind: "replay", status: row.status ?? 200, body: row.responseJson === null ? null : JSON.parse(row.responseJson) } as const;
    if (row.state === "unknown") return { kind: "unknown" } as const;
    if (c.now.getTime() - row.createdAt.getTime() > PENDING_MAX_MS) {
      tx.update(apiIdempotency)
        .set({ state: "unknown" })
        .where(and(eq(apiIdempotency.apiKeyId, c.apiKeyId), eq(apiIdempotency.key, c.key), eq(apiIdempotency.state, "pending")))
        .run();
      return { kind: "unknown" } as const;
    }
    return { kind: "in_progress" } as const;
  });
}

/** Frees a reservation that never reached the handler (quota or precondition refused): the client can retry with the same key. A `done` row is left alone. */
export function release(db: Db, c: { apiKeyId: string; key: string }): void {
  db.delete(apiIdempotency)
    .where(and(eq(apiIdempotency.apiKeyId, c.apiKeyId), eq(apiIdempotency.key, c.key), eq(apiIdempotency.state, "pending")))
    .run();
}

/**
 * Stores the answer of a reserved request. Also fills a reservation already closed as `unknown` (the
 * handler finished late): a retry then replays the real outcome.
 */
export function complete(db: Db, c: { apiKeyId: string; key: string; status: number; body: unknown }): void {
  db.update(apiIdempotency)
    .set({ state: "done", status: c.status, responseJson: JSON.stringify(c.body ?? null) })
    .where(and(eq(apiIdempotency.apiKeyId, c.apiKeyId), eq(apiIdempotency.key, c.key), inArray(apiIdempotency.state, ["pending", "unknown"])))
    .run();
}
