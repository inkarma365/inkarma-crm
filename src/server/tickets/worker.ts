/**
 * The background work of the «Assistenza» module (docs/assistenza/DESIGN.md «Worker»), started once
 * per process from `src/instrumentation.ts` (`TICKET_WORKER=off` starts nothing):
 * - every 20 s (first run after 30 s): email intake, reconciliation of reply drafts, AI queue,
 *   acknowledgement and «resolved» emails;
 * - every 5 minutes: SLA warnings, automatic resolution and closing, purge of unconfirmed tickets and
 *   of rate-limit rows.
 * Nothing runs while `tickets.enabled` is off or the support mailbox is missing or disabled. Errors
 * are logged without personal data. SERVER ONLY.
 */
import { and, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailDraft, ticket, ticketMessage } from "@/db/schema";
import { slaInfo } from "@/domain/tickets/sla";
import { UNCONFIRMED_HOURS } from "@/domain/tickets/status";
import { ACTIVE_STATUSES, type TicketStatus } from "@/domain/tickets/types";
import type { AiDeps } from "@/server/ai/deps";
import type { SmtpPort } from "@/server/mail/send/smtp";
import { runTicketAiTick } from "./ai";
import { notifyTicket, recordEvent, setStatus, ticketConfig, type TicketRow } from "./core";
import { purgeAntibot } from "./antibot";
import { sendAckEmail, sendResolvedEmail, type TicketMailResult } from "./emails";
import { deleteTicketUploads } from "./files";
import { processSupportInbox } from "./intake";
import { reconcileTicketDrafts } from "./replies";

export const TICKET_TICK_MS = 20_000;
export const TICKET_MAINTENANCE_MS = 5 * 60_000;
const WARMUP_MS = 30_000;
const DAY_MS = 86_400_000;
/** Unconfirmed web tickets are deleted after this long (one threshold, shared with `notSpam`). */
export { UNCONFIRMED_HOURS };
/** Failed attempts of an automatic email before it is given up. */
export const NOTICE_MAX_ATTEMPTS = 3;
/** An email held back by the per-address limit is given up after this long. */
const NOTICE_LIMIT_GIVE_UP_MS = DAY_MS;
const NOTICES_PER_TICK = 20;
const ACTIVE = [...ACTIVE_STATUSES] as TicketStatus[];

export type TicketWorkerDeps = AiDeps & { smtp?: SmtpPort; baseUrl?: string };

// ── Acknowledgement and «resolved» emails ────────────────────────────────────────────────────

type Column = "ackSentAt" | "resolvedNoticeAt";

/**
 * Sends one automatic email. The column is taken first (atomically) so two processes never send it
 * twice; a failure gives it back, up to `NOTICE_MAX_ATTEMPTS` times, then the email is given up.
 */
async function deliverNotice(
  db: Db,
  t: TicketRow,
  column: Column,
  send: (db: Db, t: TicketRow, deps: { smtp?: SmtpPort; now?: Date; baseUrl?: string }) => Promise<TicketMailResult>,
  since: Date,
  deps: TicketWorkerDeps,
): Promise<boolean> {
  const now = deps.now();
  const col = column === "ackSentAt" ? ticket.ackSentAt : ticket.resolvedNoticeAt;
  const took = db
    .update(ticket)
    .set({ [column]: now })
    .where(and(eq(ticket.id, t.id), isNull(col)))
    .run().changes;
  if (!Number(took)) return false;
  let result: TicketMailResult;
  try {
    result = await send(db, t, { smtp: deps.smtp, now, baseUrl: deps.baseUrl });
  } catch (e) {
    console.error("[tickets:worker] email non inviata:", e instanceof Error ? e.message : "errore");
    result = { sent: false, reason: "errore" };
  }
  if (result.sent) {
    db.update(ticket).set({ noticeAttempts: 0 }).where(eq(ticket.id, t.id)).run();
    return true;
  }
  const giveBack = (attempts: number) => db.update(ticket).set({ [column]: null, noticeAttempts: attempts }).where(eq(ticket.id, t.id)).run();
  switch (result.reason) {
    case "automatico": // never due: the column stays set
      return false;
    case "non_pronto":
      giveBack(t.noticeAttempts);
      return false;
    case "limite":
      // held back by the per-address limit: tried again later, not for ever
      if (now.getTime() - since.getTime() < NOTICE_LIMIT_GIVE_UP_MS) giveBack(t.noticeAttempts);
      return false;
    default: {
      const attempts = t.noticeAttempts + 1;
      if (attempts < NOTICE_MAX_ATTEMPTS) giveBack(attempts);
      else db.update(ticket).set({ noticeAttempts: 0 }).where(eq(ticket.id, t.id)).run(); // the column stays set: given up
      return false;
    }
  }
}

/**
 * The acknowledgement of active tickets (`ackSentAt` empty) and the «resolved» email of resolved ones
 * (`resolvedNoticeAt` empty), through B's `emails.ts`. A ticket that is already resolved needs no
 * acknowledgement; a «resolved» email waits while a reply of the ticket is still in its undo window.
 * `emailAck` off never reaches here for email tickets (the core sets `ackSentAt`). Returns how many were sent.
 */
export async function sendPendingNotices(db: Db, deps: TicketWorkerDeps): Promise<number> {
  const { ready } = ticketConfig(db);
  if (!ready) return 0;
  const now = deps.now();
  let sent = 0;

  const acks = db
    .select()
    .from(ticket)
    .where(and(isNull(ticket.ackSentAt), isNull(ticket.mergedIntoId), inArray(ticket.status, [...ACTIVE, "risolto", "chiuso"])))
    .limit(NOTICES_PER_TICK)
    .all();
  for (const t of acks) {
    if (!ACTIVE.includes(t.status)) {
      db.update(ticket).set({ ackSentAt: now }).where(and(eq(ticket.id, t.id), isNull(ticket.ackSentAt))).run();
      continue;
    }
    if (await deliverNotice(db, t, "ackSentAt", sendAckEmail, t.confirmedAt ?? t.createdAt, deps)) sent++;
  }

  const resolved = db
    .select()
    .from(ticket)
    .where(and(isNull(ticket.resolvedNoticeAt), isNull(ticket.mergedIntoId), inArray(ticket.status, ["risolto", "chiuso"]), isNotNull(ticket.resolvedAt)))
    .limit(NOTICES_PER_TICK)
    .all();
  for (const t of resolved) {
    const undoing = db
      .select({ id: mailDraft.id })
      .from(mailDraft)
      .where(and(eq(mailDraft.ticketId, t.id), eq(mailDraft.status, "programmata")))
      .limit(1)
      .get();
    if (undoing) continue;
    if (await deliverNotice(db, t, "resolvedNoticeAt", sendResolvedEmail, t.resolvedAt ?? now, deps)) sent++;
  }
  return sent;
}

// ── Periodic pass ────────────────────────────────────────────────────────────────────────────

export type TicketTickResult = { intake: number; reconciled: number; ai: number; notices: number };

async function step<T>(name: string, fallback: T, fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[tickets:worker] ${name}:`, e instanceof Error ? e.message : "errore");
    return fallback;
  }
}

/** Every 20 s: email intake, reconciliation, AI queue, automatic emails. A failing step does not stop the others. */
export async function runTicketTick(db: Db, deps: TicketWorkerDeps): Promise<TicketTickResult> {
  if (!ticketConfig(db).ready) return { intake: 0, reconciled: 0, ai: 0, notices: 0 };
  const intake = await step("ingresso email", 0, () => processSupportInbox(db, deps));
  const reconciled = await step("riconciliazione", 0, () => reconcileTicketDrafts(db, deps.now()));
  const ai = await step("AI", 0, () => runTicketAiTick(db, deps));
  const notices = await step("email automatiche", 0, () => sendPendingNotices(db, deps));
  return { intake, reconciled, ai, notices };
}

export type TicketMaintenanceResult = {
  warned: number;
  breached: number;
  autoResolved: number;
  autoClosed: number;
  purgedUnconfirmed: number;
  purgedRates: number;
};

/**
 * An indicator (`slaWarnedAt` / `slaBreachedAt`) that predates the first reply belongs to the
 * first-response deadline: once the reply is given it no longer counts for the resolution one.
 */
function activeMark(mark: Date | null, firstResponseAt: Date | null): Date | null {
  if (!mark) return null;
  return firstResponseAt && mark.getTime() < firstResponseAt.getTime() ? null : mark;
}

/** Takes an indicator atomically (compare-and-swap on what was read): true when this process set it. */
function takeMark(db: Db, t: TicketRow, column: "slaWarnedAt" | "slaBreachedAt", now: Date, extra: Partial<typeof ticket.$inferInsert> = {}): boolean {
  const col = column === "slaWarnedAt" ? ticket.slaWarnedAt : ticket.slaBreachedAt;
  const prev = t[column];
  const changes = db
    .update(ticket)
    .set({ [column]: now, ...extra })
    .where(and(eq(ticket.id, t.id), prev ? eq(col, prev) : isNull(col)))
    .run().changes;
  return Number(changes) === 1;
}

/**
 * SLA warnings: once per deadline (`slaWarnedAt` / `slaBreachedAt`, cleared when the deadline moves;
 * marks older than the first reply are those of the first-response deadline and do not count for the
 * resolution one). The mark is taken with a conditional UPDATE and the notice goes out only when this
 * process took it, so two workers never notify twice.
 */
async function slaPass(db: Db, deps: TicketWorkerDeps): Promise<{ warned: number; breached: number }> {
  const now = deps.now();
  const { settings } = ticketConfig(db);
  let warned = 0;
  let breached = 0;
  const open = db.select().from(ticket).where(inArray(ticket.status, ACTIVE)).all();
  for (const t of open) {
    const info = slaInfo(t, now, settings);
    const warnedAt = activeMark(t.slaWarnedAt, t.firstResponseAt);
    const breachedAt = activeMark(t.slaBreachedAt, t.firstResponseAt);
    if (info.state === "scaduto" && !breachedAt) {
      if (!takeMark(db, t, "slaBreachedAt", now, { slaWarnedAt: warnedAt ?? now })) continue;
      recordEvent(db, t.id, "sla_scaduto", { kind: "sistema" }, { note: info.kind ?? "" }, { now });
      await notifyTicket(db, { kind: "sla_scaduto", ticketId: t.id }, { sendPush: deps.sendPush });
      breached++;
    } else if (info.state === "a_rischio" && !warnedAt) {
      if (!takeMark(db, t, "slaWarnedAt", now)) continue;
      recordEvent(db, t.id, "sla_avviso", { kind: "sistema" }, { note: info.kind ?? "" }, { now });
      await notifyTicket(db, { kind: "sla_rischio", ticketId: t.id }, { sendPush: deps.sendPush });
      warned++;
    }
  }
  return { warned, breached };
}

function hasStaffMessage(db: Db, ticketId: string): boolean {
  return !!db
    .select({ id: ticketMessage.id })
    .from(ticketMessage)
    .where(and(eq(ticketMessage.ticketId, ticketId), eq(ticketMessage.kind, "staff")))
    .limit(1)
    .get();
}

/**
 * Every 5 minutes: SLA warnings; `in_attesa_cliente` for `autoResolveDays` (from `waitingSince`) →
 * `risolto`; `risolto` for `autoCloseDays` → `chiuso`; unconfirmed web tickets older than 48 h are
 * deleted with their files; `ticket_rate` rows older than 2 days and expired `ticket_pow_used` go.
 */
export async function runTicketMaintenance(db: Db, deps: TicketWorkerDeps): Promise<TicketMaintenanceResult> {
  const out: TicketMaintenanceResult = { warned: 0, breached: 0, autoResolved: 0, autoClosed: 0, purgedUnconfirmed: 0, purgedRates: 0 };
  const { settings, ready } = ticketConfig(db);
  if (!ready) return out;
  const now = deps.now();
  const system = { kind: "sistema" as const };

  Object.assign(out, await step("SLA", { warned: 0, breached: 0 }, () => slaPass(db, deps)));

  await step("risoluzione automatica", 0, () => {
    if (settings.autoResolveDays <= 0) return 0;
    const cutoff = now.getTime() - settings.autoResolveDays * DAY_MS;
    const waiting = db.select().from(ticket).where(eq(ticket.status, "in_attesa_cliente")).all();
    for (const t of waiting) {
      if ((t.waitingSince ?? t.updatedAt).getTime() > cutoff) continue;
      // never close a ticket the staff has not answered
      if (!t.firstResponseAt || !hasStaffMessage(db, t.id)) continue;
      setStatus(db, t.id, "risolto", system, { now });
      out.autoResolved++;
    }
    return 0;
  });

  await step("chiusura automatica", 0, () => {
    const cutoff = new Date(now.getTime() - settings.autoCloseDays * DAY_MS);
    const done = db
      .select()
      .from(ticket)
      .where(and(eq(ticket.status, "risolto"), isNotNull(ticket.resolvedAt), lt(ticket.resolvedAt, cutoff)))
      .all();
    for (const t of done) {
      setStatus(db, t.id, "chiuso", system, { now });
      out.autoClosed++;
    }
    return 0;
  });

  await step("pulizia non confermati", 0, async () => {
    const cutoff = new Date(now.getTime() - UNCONFIRMED_HOURS * 3_600_000);
    const stale = db
      .select({ id: ticket.id })
      .from(ticket)
      .where(and(eq(ticket.status, "da_confermare"), lt(ticket.createdAt, cutoff)))
      .all();
    for (const { id } of stale) {
      // the row goes first, with the condition again: files of a ticket confirmed in the meantime stay
      const gone = db
        .delete(ticket)
        .where(and(eq(ticket.id, id), eq(ticket.status, "da_confermare"), lt(ticket.createdAt, cutoff)))
        .run().changes;
      if (Number(gone) !== 1) continue;
      await deleteTicketUploads(id).catch(() => undefined);
      out.purgedUnconfirmed++;
    }
    return 0;
  });

  await step("pulizia limiti", 0, () => {
    out.purgedRates = purgeAntibot(db, now);
    return 0;
  });
  return out;
}

// ── The loops ────────────────────────────────────────────────────────────────────────────────

const g = globalThis as { __crmTicketWorker?: () => void };

/**
 * Starts the loops once per process (a second call, e.g. after a hot reload, returns the first stop
 * function). Timers are `unref()`ed. `TICKET_WORKER=off` starts nothing.
 */
export function startTicketWorker(
  getDb: () => Db,
  getDeps: () => TicketWorkerDeps = () => ({ now: () => new Date() }),
  env: Record<string, string | undefined> = process.env,
): () => void {
  if (env.TICKET_WORKER === "off") return () => {};
  if (g.__crmTicketWorker) return g.__crmTicketWorker;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let maintenanceTimer: ReturnType<typeof setInterval> | undefined;
  let ticking = false;
  let maintaining = false;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await runTicketTick(getDb(), getDeps());
    } catch (e) {
      console.error("[tickets:worker]", e instanceof Error ? e.message : "errore");
    } finally {
      ticking = false;
    }
  };
  const maintenance = async () => {
    if (maintaining) return;
    maintaining = true;
    try {
      await runTicketMaintenance(getDb(), getDeps());
    } catch (e) {
      console.error("[tickets:worker]", e instanceof Error ? e.message : "errore");
    } finally {
      maintaining = false;
    }
  };
  const warmup = setTimeout(() => {
    tickTimer = setInterval(tick, TICKET_TICK_MS);
    maintenanceTimer = setInterval(maintenance, TICKET_MAINTENANCE_MS);
    tickTimer.unref();
    maintenanceTimer.unref();
    void tick();
    void maintenance();
  }, WARMUP_MS);
  warmup.unref();
  const stop = () => {
    clearTimeout(warmup);
    if (tickTimer) clearInterval(tickTimer);
    if (maintenanceTimer) clearInterval(maintenanceTimer);
    delete g.__crmTicketWorker;
  };
  g.__crmTicketWorker = stop;
  return stop;
}
