import { eq, inArray } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, EMAIL_STATUSES, job, statusEvent } from "@/db/schema";
import { deadlineLabel } from "@/domain/calendar";
import { categoriesText } from "@/domain/categories";
import { buildWhatsAppUrl } from "@/domain/phone";
import { isTerminal, STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { renderTemplate } from "@/domain/templates";
import { formatQuoteAmount } from "@/domain/quote-totals";
import type { Deps, MailAttachment } from "@/server/deps";
import { UserError, userError } from "@/server/errors";
import { brandWithLogo } from "@/server/email/brand";
import { projectMessageEmail, statusButtonLabel } from "@/server/email/content";
import { sendCustomerEmail } from "@/server/email/send";
import { loadJobCatalogs, type JobCatalog } from "@/server/categories";
import { removeFutureJobEvents } from "@/server/event-cleanup";
import { getSettings } from "@/server/settings";
import msg from "@/i18n/messages/server-core";
import { ref, renderRef } from "@/i18n/ref";
import { vmsg } from "@/i18n/zod";

export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export type StatusEvent = typeof statusEvent.$inferSelect;
type JobRow = typeof job.$inferSelect;

/** Job columns a caller may write together with the status (quote data, see quote.ts). */
export type JobStatusExtras = Partial<
  Pick<typeof job.$inferInsert, "quoteAmountCents" | "quoteDescription" | "quoteVersion" | "quoteSentAt" | "quoteResponse">
>;

/** What the sender of a status change adds to the customer email once the change is committed (sendQuote). */
export type EmailExtras = {
  /** Replaces `{{link}}` (email button and WhatsApp text): the quote page instead of the project page. */
  link?: string;
  /** Replaces the status button label. */
  buttonLabel?: string;
  /** Called only when the email is sent; a throw leaves the change in place with emailStatus "errore". */
  attachments?: () => Promise<MailAttachment[]> | MailAttachment[];
};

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
   * proposta_inviata → proposta_inviata). Otherwise that throws vmsg(msg, "status.alreadyThere").
   */
  allowSame?: boolean;
  /**
   * Runs inside the status transaction, after the job row is read (and expectedFrom checked) and
   * before anything is written. It may throw to abort (nothing is written, no email), or return
   * extra job columns written atomically with the status. Used by quote.ts.
   */
  inTransaction?: (tx: Db, current: JobRow) => JobStatusExtras | void;
  /** Runs after the commit, before the email is composed (see EmailExtras). */
  emailExtras?: () => EmailExtras;
};

export type ChangeStatusResult = { event: StatusEvent; whatsappUrl: string | null; emailStatus: EmailStatus };

const STATUS_KEYS = STATUSES.map((s) => s.key) as [Status, ...Status[]];

const inputSchema = z.object({
  jobId: z.string().min(1),
  to: z.enum(STATUS_KEYS, { error: vmsg(msg, "status.invalid") }),
  byUserId: z.string().nullable(),
  byCustomer: z.boolean().optional(),
  sendEmail: z.boolean(),
  expectedFrom: z.enum(STATUS_KEYS).optional(),
  emailOverride: z.object({ subject: z.string(), body: z.string() }).optional(),
  allowSame: z.boolean().optional(),
});

/** Author of system notes written for a customer-made change (same value as signature.ts CUSTOMER_ACTOR). */
const CUSTOMER_NOTE_AUTHOR = "cliente";

export const STALE_STATUS = renderRef(ref(msg, "status.stale"), "it");
/** The same message as a reference, for `new UserError(STALE_STATUS, STALE_STATUS_REF)` in other modules. */
export const STALE_STATUS_REF = ref(msg, "status.stale");

export type JobMessageContext = {
  job: typeof job.$inferSelect;
  customer: typeof customer.$inferSelect;
  /** Template placeholders: cliente, codice, progetto, tipo, linea, link, link_progetto, azienda, importo, preventivo, stato, consegna. */
  vars: Record<string, string>;
};

/**
 * Everything a customer message about a project needs. Never includes internal notes.
 * `{{link}}` is the public project page `<baseUrl>/s/<publicToken>`.
 */
export function jobMessageContext(db: Db, jobId: string, baseUrl: string): JobMessageContext | null {
  const row = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) return null;
  return buildContext(row.job, row.customer, getSettings(db), baseUrl, loadJobCatalogs(db, [jobId]).get(jobId)!);
}

type Settings = ReturnType<typeof getSettings>;

function buildContext(
  j: typeof job.$inferSelect,
  c: typeof customer.$inferSelect,
  settings: Settings,
  baseUrl: string,
  catalog: JobCatalog,
): JobMessageContext {
  return {
    job: j,
    customer: c,
    vars: {
      cliente: c.kind === "azienda" && c.companyName ? c.companyName : c.name,
      codice: j.code,
      progetto: j.title,
      tipo: categoriesText(catalog.services),
      linea: categoriesText(catalog.categories),
      link: `${baseUrl.replace(/\/+$/, "")}/s/${j.publicToken}`,
      /** Always the project page, even where `{{link}}` is the quote page (the quote email). */
      link_progetto: `${baseUrl.replace(/\/+$/, "")}/s/${j.publicToken}`,
      azienda: settings.company.name,
      /** Net amount as the customer reads it: "1.000,00 € + IVA" (azienda) or "1.220,00 € IVA inclusa" (privato). */
      importo: j.quoteAmountCents == null ? "" : formatQuoteAmount(j.quoteAmountCents, c.kind, settings.quote.vatRate),
      /** The quote description (what the amount covers). */
      preventivo: j.quoteDescription ?? "",
      stato: STATUS_LABELS[j.status],
      /** Expected delivery, "24 dicembre 2026", or empty. */
      consegna: j.deadline ? deadlineLabel(j.deadline) : "",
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
 * `statusWhatsAppUrl` for many jobs, each with its current status, in two queries (jobs with
 * customers, settings once): the home list's "Sollecita su WhatsApp".
 */
export function currentStatusWhatsAppUrls(db: Db, jobIds: string[], baseUrl: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (jobIds.length === 0) return out;
  const ids = [...new Set(jobIds)];
  const rows = db.select({ job, customer }).from(job).innerJoin(customer, eq(customer.id, job.customerId)).where(inArray(job.id, ids)).all();
  const settings = getSettings(db);
  const catalogs = loadJobCatalogs(db, ids);
  for (const r of rows) {
    const ctx = buildContext(r.job, r.customer, settings, baseUrl, catalogs.get(r.job.id)!);
    out.set(r.job.id, whatsAppUrlFor(ctx, r.job.status, settings));
  }
  return out;
}

/**
 * Changes the project status: status_event + statusChangedAt, an open sign link closed on terminal
 * states, then the customer email (template enabled + sendEmail + customer email). A failed send
 * leaves the change in place with emailStatus "errore".
 */
export async function changeStatus(db: Db, rawInput: ChangeStatusInput, deps: Deps): Promise<ChangeStatusResult> {
  const input = inputSchema.parse(rawInput);
  const hook = rawInput.inTransaction; // a function: not part of the zod schema
  const extrasHook = rawInput.emailExtras;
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
    if (!row) throw userError(msg, "notFound.project");
    const current = { status: row.job.status, email: row.email };
    if (input.expectedFrom && current.status !== input.expectedFrom) throw userError(msg, "status.stale");
    const extras = hook?.(tx as unknown as Db, row.job) ?? {};
    if (current.status === input.to && !input.allowSame) throw userError(msg, "status.alreadyThere");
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
        // terminal: an open sign link is closed for good (reopening must not revive it)
        ...(isTerminal(input.to) ? { signToken: null, signTokenExpiresAt: null } : {}),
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
  const extra = extrasHook?.() ?? {};
  if (extra.link) ctx.vars = { ...ctx.vars, link: extra.link };
  let finalEvent = event;
  if (email) {
    const subject = input.emailOverride?.subject ?? tpl.subject;
    const body = input.emailOverride?.body ?? tpl.body;
    let sent: EmailStatus = "errore";
    try {
      const mail = projectMessageEmail({ subject, body }, ctx.vars, extra.buttonLabel ?? statusButtonLabel(input.to));
      const attachments = extra.attachments ? await extra.attachments() : [];
      await sendCustomerEmail(deps, {
        to: email,
        ...mail,
        brand: brandWithLogo(db, settings),
        meta: {
          kind: input.to === "proposta_inviata" ? "preventivo" : "stato_progetto",
          customerId: ctx.customer.id,
          jobId: input.jobId,
          ref: `status_event:${event.id}`,
          byUserId: input.byUserId,
        },
        ...(attachments.length ? { attachments } : {}),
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
  if (!ev) throw userError(msg, "notFound.event");
  if (!ev.at) db.update(statusEvent).set({ whatsappClickedAt: now }).where(eq(statusEvent.id, eventId)).run();
  return { jobId: ev.jobId };
}
