import { asc, eq, inArray } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, device, EMAIL_STATUSES, job, jobDevice, statusEvent } from "@/db/schema";
import { deviceTypeLabel } from "@/domain/intake";
import { buildWhatsAppUrl } from "@/domain/phone";
import { isTerminal, STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { renderTemplate } from "@/domain/templates";
import { formatEuro } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { removeFutureJobEvents } from "@/server/event-cleanup";
import { getSettings } from "@/server/settings";

export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export type StatusEvent = typeof statusEvent.$inferSelect;
type JobRow = typeof job.$inferSelect;

/** Job columns a caller may write together with the status (quote data, see quote.ts). */
export type JobStatusExtras = Partial<
  Pick<typeof job.$inferInsert, "quoteAmountCents" | "quoteDescription" | "quoteVersion" | "quoteSentAt" | "quoteResponse">
>;

export type ChangeStatusInput = {
  jobId: string;
  to: Status;
  /** null for changes made by the customer (public quote page). */
  byUserId: string | null;
  byCustomer?: boolean;
  sendEmail: boolean;
  /**
   * The status the operator saw. If the job has moved on meanwhile (another user), the change is
   * rejected with STALE_STATUS and nothing is sent. Omit only for non-UI callers.
   */
  expectedFrom?: Status;
  /** Replaces the status template's subject/body (used by sendQuote); placeholders still rendered. */
  emailOverride?: { subject: string; body: string };
  /**
   * Records an event even when the job is already in `to` (a revised quote:
   * preventivo_inviato → preventivo_inviato). Otherwise that throws "La pratica è già in questo stato".
   */
  allowSame?: boolean;
  /**
   * Runs inside the status transaction, after the job row is read (and expectedFrom checked) and
   * before anything is written. It may throw to abort (nothing is written, no email), or return
   * extra job columns written atomically with the status. Used by quote.ts.
   */
  inTransaction?: (tx: Db, current: JobRow) => JobStatusExtras | void;
};

export type ChangeStatusResult = { event: StatusEvent; whatsappUrl: string | null; emailStatus: EmailStatus };

const STATUS_KEYS = STATUSES.map((s) => s.key) as [Status, ...Status[]];

const inputSchema = z.object({
  jobId: z.string().min(1),
  to: z.enum(STATUS_KEYS, { error: "Stato non valido" }),
  byUserId: z.string().nullable(),
  byCustomer: z.boolean().optional(),
  sendEmail: z.boolean(),
  expectedFrom: z.enum(STATUS_KEYS).optional(),
  emailOverride: z.object({ subject: z.string(), body: z.string() }).optional(),
  allowSame: z.boolean().optional(),
});

/** Author of system notes written for a customer-made change (same value as signature.ts CUSTOMER_ACTOR). */
const CUSTOMER_NOTE_AUTHOR = "cliente";

export const STALE_STATUS = "La pratica è stata aggiornata da un altro utente: ricarica la pagina";

type DeviceLike = { type: string; brand: string | null; model: string | null };

/**
 * "HDD WD Blue" for one device; "NAS (4 dischi)" for several of one type;
 * otherwise the distinct type labels joined by ", ".
 */
export function describeDevices(devs: DeviceLike[]): string {
  if (devs.length === 0) return "dispositivo";
  if (devs.length === 1) {
    const d = devs[0];
    return [deviceTypeLabel(d.type), d.brand, d.model].filter(Boolean).join(" ");
  }
  const types = [...new Set(devs.map((d) => d.type))];
  if (types.length === 1) return `${deviceTypeLabel(types[0])} (${devs.length} dischi)`;
  return types.map(deviceTypeLabel).join(", ");
}

export type JobMessageContext = {
  job: typeof job.$inferSelect;
  customer: typeof customer.$inferSelect;
  /** Template placeholders: cliente, codice, dispositivo, link, azienda, importo, preventivo, stato. */
  vars: Record<string, string>;
};

/**
 * Everything a customer message about a job needs. Never includes the RD secret or internal notes.
 * `{{link}}` is the public status page `<baseUrl>/s/<publicToken>`.
 */
export function jobMessageContext(db: Db, jobId: string, baseUrl: string): JobMessageContext | null {
  const row = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) return null;
  const devs = db
    .select({ type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, jobId))
    .orderBy(asc(jobDevice.position))
    .all();
  return buildContext(row.job, row.customer, devs, getSettings(db), baseUrl);
}

type Settings = ReturnType<typeof getSettings>;

function buildContext(
  j: typeof job.$inferSelect,
  c: typeof customer.$inferSelect,
  devs: DeviceLike[],
  settings: Settings,
  baseUrl: string,
): JobMessageContext {
  return {
    job: j,
    customer: c,
    vars: {
      cliente: c.kind === "azienda" && c.companyName ? c.companyName : c.name,
      codice: j.code,
      dispositivo: describeDevices(devs),
      link: `${baseUrl.replace(/\/+$/, "")}/s/${j.publicToken}`,
      azienda: settings.company.name,
      importo: j.quoteAmountCents == null ? "" : formatEuro(j.quoteAmountCents),
      /** The quote description (what the amount covers). */
      preventivo: j.quoteDescription ?? "",
      stato: STATUS_LABELS[j.status],
    },
  };
}

function whatsAppUrlFor(ctx: JobMessageContext, status: Status, settings: Settings): string | null {
  const tpl = settings.templates[status];
  return buildWhatsAppUrl(ctx.customer.phone, renderTemplate(tpl.whatsapp, { ...ctx.vars, stato: STATUS_LABELS[status] }));
}

/** wa.me link with the WhatsApp template of `status`, or null when the phone is missing/invalid. */
export function statusWhatsAppUrl(db: Db, jobId: string, status: Status, baseUrl: string): string | null {
  const ctx = jobMessageContext(db, jobId, baseUrl);
  if (!ctx) return null;
  return whatsAppUrlFor(ctx, status, getSettings(db));
}

/**
 * `statusWhatsAppUrl` for many jobs, each with its current status, in three queries (jobs with
 * customers, devices, settings once): the home list's "Sollecita su WhatsApp".
 */
export function currentStatusWhatsAppUrls(db: Db, jobIds: string[], baseUrl: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (jobIds.length === 0) return out;
  const ids = [...new Set(jobIds)];
  const rows = db.select({ job, customer }).from(job).innerJoin(customer, eq(customer.id, job.customerId)).where(inArray(job.id, ids)).all();
  const devs = db
    .select({ jobId: jobDevice.jobId, type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(inArray(jobDevice.jobId, ids))
    .orderBy(asc(jobDevice.position))
    .all();
  const settings = getSettings(db);
  for (const r of rows) {
    const ctx = buildContext(r.job, r.customer, devs.filter((d) => d.jobId === r.job.id), settings, baseUrl);
    out.set(r.job.id, whatsAppUrlFor(ctx, r.job.status, settings));
  }
  return out;
}

/**
 * Changes the job status: status_event + statusChangedAt, secret cleared on terminal states,
 * then the customer email (template enabled + sendEmail + customer email). A failed send
 * leaves the change in place with emailStatus "errore".
 */
export async function changeStatus(db: Db, rawInput: ChangeStatusInput, deps: Deps): Promise<ChangeStatusResult> {
  const input = inputSchema.parse(rawInput);
  const hook = rawInput.inTransaction; // a function: not part of the zod schema
  const now = deps.now();
  const settings = getSettings(db);
  const tpl = settings.templates[input.to];
  const emailEnabled = input.emailOverride ? true : tpl.emailEnabled;

  const { event, email } = db.transaction((tx) => {
    const row = tx
      .select({ job, email: customer.email })
      .from(job)
      .innerJoin(customer, eq(customer.id, job.customerId))
      .where(eq(job.id, input.jobId))
      .get();
    if (!row) throw new UserError("Pratica non trovata");
    const current = { status: row.job.status, email: row.email };
    if (input.expectedFrom && current.status !== input.expectedFrom) throw new UserError(STALE_STATUS);
    const extras = hook?.(tx as unknown as Db, row.job) ?? {};
    if (current.status === input.to && !input.allowSame) throw new UserError("La pratica è già in questo stato");
    const to = current.email?.trim() || null;
    const willSend = !!to && input.sendEmail && emailEnabled;
    // "errore" until the send succeeds: a crash mid-send never claims the email went out
    const emailStatus: EmailStatus = !to ? "non_inviata_no_email" : willSend ? "errore" : "disattivata";
    tx.update(job)
      .set({
        ...extras,
        status: input.to,
        statusChangedAt: now,
        updatedAt: now,
        // terminal: the RD secret is erased and an open sign link is closed for good (reopening must not revive it)
        ...(isTerminal(input.to) ? { secretEnc: null, signToken: null, signTokenExpiresAt: null } : {}),
      })
      .where(eq(job.id, input.jobId))
      .run();
    // closed: future appointments go (calendar and phone feeds), with a timeline note
    if (isTerminal(input.to)) removeFutureJobEvents(tx as unknown as Db, input.jobId, now, input.byUserId ?? CUSTOMER_NOTE_AUTHOR);
    const ev = tx
      .insert(statusEvent)
      .values({
        id: crypto.randomUUID(),
        jobId: input.jobId,
        from: current.status,
        to: input.to,
        byUserId: input.byUserId,
        byCustomer: input.byCustomer ?? false,
        at: now,
        emailStatus,
      })
      .returning()
      .get();
    return { event: ev, email: willSend ? to : null };
  });

  const ctx = jobMessageContext(db, input.jobId, deps.baseUrl)!;
  let finalEvent = event;
  if (email) {
    const subject = input.emailOverride?.subject ?? tpl.subject;
    const body = input.emailOverride?.body ?? tpl.body;
    let sent: EmailStatus = "errore";
    try {
      await deps.mailer.send({
        to: email,
        subject: renderTemplate(subject, ctx.vars),
        text: renderTemplate(body, ctx.vars),
      });
      sent = "inviata";
    } catch (e) {
      console.error(`[status] invio email non riuscito per ${ctx.job.code}:`, e instanceof Error ? e.message : e);
    }
    if (sent !== event.emailStatus) {
      finalEvent = db
        .update(statusEvent)
        .set({ emailStatus: sent })
        .where(eq(statusEvent.id, event.id))
        .returning()
        .get()!;
    }
  }
  const whatsappUrl = buildWhatsAppUrl(ctx.customer.phone, renderTemplate(tpl.whatsapp, ctx.vars));
  return { event: finalEvent, whatsappUrl, emailStatus: finalEvent.emailStatus };
}

/** Records the first click on "Avvisa su WhatsApp" for a status event; returns the event's job id. */
export function markWhatsAppClicked(db: Db, eventId: string, now: Date = new Date()): { jobId: string } {
  const ev = db
    .select({ jobId: statusEvent.jobId, at: statusEvent.whatsappClickedAt })
    .from(statusEvent)
    .where(eq(statusEvent.id, eventId))
    .get();
  if (!ev) throw new UserError("Evento non trovato");
  if (!ev.at) db.update(statusEvent).set({ whatsappClickedAt: now }).where(eq(statusEvent.id, eventId)).run();
  return { jobId: ev.jobId };
}
