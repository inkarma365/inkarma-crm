/**
 * The triage queue (DESIGN «Smistamento»): every 20 s, three messages at a time. `MAIL_SYNC=off`
 * keeps it from starting.
 */
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailFolder, mailMessage } from "@/db/schema";
import { getSettings } from "@/server/settings";
import { llmOf, type AiDeps } from "./deps";
import { recoverStaleGenerations } from "./draft-generate";
import { triageMessage } from "./triage";
import { budgetState } from "./usage";

export const TRIAGE_INTERVAL_MS = 20_000;
const CONCURRENCY = 3;
const PER_TICK = 30;
const WARMUP_MS = 30_000;

/** How far back mail skipped for lack of a key or budget is picked up again. */
export const REQUEUE_SKIPPED_MS = 3 * 24 * 3600_000;

/**
 * Mail the queue had to skip because the assistant was unavailable (no `OPENROUTER_API_KEY`, budget
 * spent, assistant off for the mailbox) goes back in the queue once it is available again: recent
 * inbox mail only, never triaged, of mailboxes with the assistant on. The sync's own skips (rules,
 * other folders) were never taken by the queue, so their `triageAttempts` is 0 and they stay.
 */
export function requeueSkipped(db: Db, deps: AiDeps): number {
  const now = deps.now();
  if (!llmOf(deps) || budgetState(db, getSettings(db), now).exceeded) return 0;
  const accounts = db.select({ id: mailAccount.id }).from(mailAccount).where(and(eq(mailAccount.aiEnabled, true), eq(mailAccount.enabled, true))).all();
  const inboxes = db.select({ id: mailFolder.id }).from(mailFolder).where(eq(mailFolder.specialUse, "inbox")).all();
  if (!accounts.length || !inboxes.length) return 0;
  const res = db
    .update(mailMessage)
    .set({ triageStatus: "da_fare", triageAttempts: 0, triageRetryAt: null })
    .where(
      and(
        eq(mailMessage.triageStatus, "saltato"),
        gt(mailMessage.triageAttempts, 0),
        isNull(mailMessage.triagedAt),
        gte(mailMessage.receivedAt, new Date(now.getTime() - REQUEUE_SKIPPED_MS)),
        inArray(mailMessage.accountId, accounts.map((a) => a.id)),
        inArray(mailMessage.folderId, inboxes.map((f) => f.id)),
      ),
    )
    .run();
  return Number(res.changes);
}

/** One pass over the queue, newest messages first. Returns how many were taken. */
export async function runTriageTick(db: Db, deps: AiDeps): Promise<number> {
  const now = deps.now();
  recoverStaleGenerations(db, now);
  requeueSkipped(db, deps);
  const due = db
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .where(
      or(
        and(eq(mailMessage.triageStatus, "da_fare"), or(isNull(mailMessage.triageRetryAt), lte(mailMessage.triageRetryAt, now))),
        and(eq(mailMessage.triageStatus, "in_corso"), or(isNull(mailMessage.triageRetryAt), lt(mailMessage.triageRetryAt, now))),
      ),
    )
    .orderBy(desc(mailMessage.receivedAt))
    .limit(PER_TICK)
    .all();
  const pending = due.values();
  let taken = 0;
  async function next() {
    for (const { id } of pending) {
      try {
        if ((await triageMessage(db, id, deps)) !== "occupato") taken++;
      } catch (e) {
        console.error("[ai:smistamento]", e instanceof Error ? e.message : "errore");
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, next));
  return taken;
}

const g = globalThis as { __crmTriageWorker?: () => void };

/** Starts the queue once per process; returns the function that stops it. */
export function startTriageWorker(
  getDb: () => Db,
  getDeps: () => AiDeps,
  env: Record<string, string | undefined> = process.env,
): () => void {
  if (env.MAIL_SYNC === "off") return () => {};
  if (g.__crmTriageWorker) return g.__crmTriageWorker;
  let interval: ReturnType<typeof setInterval> | undefined;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTriageTick(getDb(), getDeps());
    } catch (e) {
      console.error("[ai:smistamento]", e instanceof Error ? e.message : "errore");
    } finally {
      running = false;
    }
  };
  const warmup = setTimeout(() => {
    interval = setInterval(tick, TRIAGE_INTERVAL_MS);
    interval.unref();
    void tick();
  }, WARMUP_MS);
  warmup.unref();
  const stop = () => {
    clearTimeout(warmup);
    if (interval) clearInterval(interval);
    delete g.__crmTriageWorker;
  };
  g.__crmTriageWorker = stop;
  return stop;
}
