/**
 * Background work of the external API (docs/api/DESIGN.md §10), started once per process from
 * `src/instrumentation.ts` (`API_WORKER=off` starts nothing):
 * - every minute: writes the in-memory failure aggregates (401/429/403) to `api_audit_agg`, closes
 *   approvals stuck in `approved` for over 15 minutes as `failed`, and tells the admins about a key
 *   with a burst of failures (at most one notification per key per hour);
 * - every day (first run a minute after start): retention of the audit tables, expiry of stale
 *   approval requests, warning to the admins about keys that expire within 7 days.
 * Errors are logged without request data. SERVER ONLY.
 */
import type { Db } from "@/db/client";
import type { Deps } from "@/server/deps";
import { cleanupApi, minuteTick } from "./audit";

export const API_FLUSH_MS = 60_000;
export const API_CLEANUP_MS = 24 * 60 * 60_000;
const WARMUP_MS = 60_000;

type WorkerState = { stop: () => void };
type ApiWorkerGlobal = typeof globalThis & { __crmApiWorker?: WorkerState };

function logFailure(step: string, e: unknown) {
  console.error(`[api] ${step}:`, e instanceof Error ? e.message : e);
}

/** Starts the process-wide worker; a second call returns the stop function of the first. */
export function startApiWorker(getDb: () => Db, getDeps: () => Deps): () => void {
  const g = globalThis as ApiWorkerGlobal;
  if (g.__crmApiWorker) return g.__crmApiWorker.stop;

  let flushing = false;
  const flush = async () => {
    if (flushing) return;
    flushing = true;
    try {
      const deps = getDeps();
      await minuteTick(getDb(), deps.now(), deps);
    } catch (e) {
      logFailure("aggregati", e);
    } finally {
      flushing = false;
    }
  };
  let cleaning = false;
  const cleanup = async () => {
    if (cleaning) return;
    cleaning = true;
    try {
      const deps = getDeps();
      await cleanupApi(getDb(), deps.now(), deps);
    } catch (e) {
      logFailure("pulizia", e);
    } finally {
      cleaning = false;
    }
  };

  const flushTimer = setInterval(() => void flush(), API_FLUSH_MS).unref();
  let cleanupTimer: ReturnType<typeof setInterval> | undefined;
  const warmup = setTimeout(() => {
    cleanupTimer = setInterval(() => void cleanup(), API_CLEANUP_MS).unref();
    void cleanup();
  }, WARMUP_MS).unref();

  const state: WorkerState = {
    stop() {
      clearInterval(flushTimer);
      clearTimeout(warmup);
      if (cleanupTimer) clearInterval(cleanupTimer);
      if (g.__crmApiWorker === state) delete g.__crmApiWorker;
    },
  };
  g.__crmApiWorker = state;
  return state.stop;
}
