import { eq, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { domainCheck, domainName } from "@/db/schema";
import type { Deps } from "@/server/deps";
import { refreshDueWhois } from "@/server/domain-lookup";
import { sweepEmailLog } from "@/server/email-log";
import { runShareMaintenance } from "@/server/files/shares";
import { runGoogleCalendarSync } from "@/server/google-calendar/sync";
import { purgeOldHealthChecks, runHealthTick } from "@/server/health";
import { purgeOldQuoteViews } from "@/server/quote-link";
import { runRenewalReminders } from "@/server/renewal-reminders";
import { checkDomainNow, type checkSite } from "@/server/uptime";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UPTIME_CONCURRENCY = 8;

export async function runUptimeTick(db: Db, deps: Deps, opts: { checkSite?: typeof checkSite } = {}): Promise<void> {
  const domains = db.select({ id: domainName.id }).from(domainName).where(eq(domainName.monitorEnabled, true)).all();
  const pending = domains.values();
  async function checkNext() {
    for (const { id } of pending) {
      try {
        await checkDomainNow(db, id, deps, opts.checkSite);
      } catch (e) {
        logFailure(`uptime ${id}`, e);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(UPTIME_CONCURRENCY, domains.length) }, checkNext));
}

export function purgeOldChecks(db: Db, now: Date): number {
  const cutoff = new Date(now.getTime() - 30 * DAY_MS);
  return Number(db.delete(domainCheck).where(lt(domainCheck.at, cutoff)).run().changes);
}

function logFailure(step: string, e: unknown) {
  console.error(`[monitor] ${step}:`, e instanceof Error ? e.message : e);
}

type WorkerState = { stop: () => void };
type MonitorGlobal = typeof globalThis & { __crmMonitorWorker?: WorkerState };

/** Starts a process-wide worker. Each scheduled step skips its own overlapping ticks. */
export function startMonitorWorker(getDb: () => Db, getDeps: () => Deps): () => void {
  const g = globalThis as MonitorGlobal;
  if (g.__crmMonitorWorker) return g.__crmMonitorWorker.stop;

  const intervals: ReturnType<typeof setInterval>[] = [];
  const steps = [
    { name: "uptime", interval: 5 * MINUTE_MS, run: runUptimeTick },
    // i18n: data (step names, only used in logs)
    { name: "WHOIS", interval: 15 * MINUTE_MS, run: refreshDueWhois },
    { name: "promemoria", interval: 15 * MINUTE_MS, run: runRenewalReminders },
    // expired shares (transfer files deleted) and abandoned chunked uploads (src/server/files)
    { name: "condivisioni", interval: 15 * MINUTE_MS, run: runShareMaintenance },
    // server health rounds: due every `health.checkEveryMinutes`, see runHealthTick
    // i18n: data (log label)
    { name: "stato server", interval: 30_000, run: runHealthTick },
    // two-way Google Calendar sync of every connected user; a no-op without the OAuth client
    // i18n: data (log label)
    { name: "google calendar", interval: 2 * MINUTE_MS, run: (db: Db, deps: Deps) => runGoogleCalendarSync(db, deps) },
    {
      // i18n: data (log label)
      name: "pulizia storico",
      interval: DAY_MS,
      run: (db: Db, deps: Deps) => {
        purgeOldChecks(db, deps.now());
        purgeOldHealthChecks(db, deps.now());
        purgeOldQuoteViews(db, deps.now()); // raw quote-link visits, 12 months
        sweepEmailLog(db, deps.now());
      },
    },
  ];
  const warmup = setTimeout(() => {
    for (const { name, interval, run } of steps) {
      let running = false;
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          await run(getDb(), getDeps());
        } catch (e) {
          logFailure(name, e);
        } finally {
          running = false;
        }
      };
      intervals.push(setInterval(tick, interval).unref());
      void tick();
    }
  }, 30_000).unref();
  const state: WorkerState = {
    stop() {
      clearTimeout(warmup);
      for (const timer of intervals) clearInterval(timer);
      if (g.__crmMonitorWorker === state) delete g.__crmMonitorWorker;
    },
  };
  g.__crmMonitorWorker = state;
  return state.stop;
}
