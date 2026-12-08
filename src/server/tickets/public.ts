/**
 * Public flows of the «Assistenza» module (docs/assistenza/DESIGN.md «Parte pubblica»): the form,
 * the confirmation, the portal (view, reply, resolve, reopen, rating) and link recovery. SERVER
 * ONLY, with no Next API inside: the server actions pass the client IP, `now` and the dependencies.
 *
 * Rules that hold everywhere here
 * - the 43-character token is the only key; every function re-validates it;
 * - the customer is never told more than needed: dropped submissions look like successes, the
 *   recovery answer is always the same, the portal view is built field by field (never a row);
 * - every action has its own rate limit on the database.
 */
import { and, asc, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import type { ZodError } from "zod";
import type { Db } from "@/db/client";
import { mailDraft, ticket, ticketMessage } from "@/db/schema";
import { ticketCode } from "@/domain/tickets/code";
import { canTransition } from "@/domain/tickets/status";
import { maskEmail } from "@/domain/tickets/text";
import {
  ACTIVE_STATUSES,
  TICKET_STATUS_HINTS_CUSTOMER,
  TICKET_STATUS_LABELS_CUSTOMER,
  type TicketCategory,
  type TicketStatus,
} from "@/domain/tickets/types";
import {
  antibotFieldsSchema,
  csatSchema,
  portalReplySchema,
  publicTicketSchema,
  recoverySchema,
  TICKET_TOKEN_RE,
} from "@/domain/tickets/validation";
import { type SendPush } from "@/server/push";
import { getSettings } from "@/server/settings";
import {
  challengeMessage,
  checkEmailDomain,
  consumeChallenge,
  DAY,
  emailBucket,
  hasRoom,
  hit,
  HOUR,
  ipBucket,
  ipHash,
  isBlocked,
  issueChallenge,
  loadTooHigh,
  powFailBlocked,
  recordPowFail,
  recordSubmission,
  takeSlot,
  ticketBucket,
  verifyChallengeStateless,
  type DnsResolver,
  type IssuedChallenge,
} from "./antibot";
import {
  activationNotices,
  addCustomerMessage,
  confirmTicket,
  isTicketToken,
  createTicket,
  notifyTicket,
  recordEvent,
  resolveMerged,
  setStatus,
  ticketConfig,
  type TicketRow,
} from "./core";
import { sendConfirmEmail, sendRecoveryEmail, type TicketMailDeps } from "./emails";
import { deleteTicketUploads, moveTicketUploads } from "./files";
import { readUploads, removeUploads, saveUploads, uploadMeta, type PendingUpload } from "./uploads";

/** What every public flow needs from its caller. */
export type PublicCtx = {
  /** Client IP (`clientIp(await headers())`); null when unknown: IP limits are then skipped. */
  ip: string | null;
  now?: Date;
  smtp?: TicketMailDeps["smtp"];
  baseUrl?: string;
  /** DNS resolver for the email domain check (tests). */
  dns?: DnsResolver;
  /** Push sender (tests). */
  sendPush?: SendPush;
};

export const UNAVAILABLE = "Il servizio di assistenza online non è al momento disponibile";
const NOT_FOUND = "Richiesta non trovata: il link potrebbe non essere più valido";
const TOO_MANY = "Troppe richieste: riprovi tra qualche minuto";
const BUSY = "Troppe richieste in questo momento: riprovi tra qualche minuto";
const CONFIRM_MAIL_LIMIT = "Abbiamo già inviato diverse email a questo indirizzo: riprovi tra un'ora.";
const CONFIRM_MAIL_LIMIT_DAY = "Abbiamo già inviato diverse email a questo indirizzo: riprovi più tardi.";
const CONFIRM_MAIL_FAILED = "Non siamo riusciti a inviarle l'email di conferma: controlli l'indirizzo o riprovi tra qualche minuto";

/** A public flow refused the request: `fieldErrors` under the fields, `error` for the form, `refresh` when the antispam challenge was spent. */
export type PublicFailure = { ok: false; error?: string; fieldErrors?: Record<string, string>; refresh?: boolean };

function fieldErrorsOf(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

const field = (raw: Record<string, unknown>, key: string): string => (typeof raw[key] === "string" ? (raw[key] as string) : "");

// ── Challenge ────────────────────────────────────────────────────────────────────────────────

const CHALLENGE_REFRESH_LIMITS = [{ windowMs: 10 * 60_000, max: 30 }];

/** A fresh challenge for a form whose challenge expired or was spent (30 per 10 minutes per IP). */
export function refreshChallenge(db: Db, ctx: PublicCtx): ({ ok: true } & IssuedChallenge) | { ok: false; error: string } {
  const now = ctx.now ?? new Date();
  if (ctx.ip && !takeSlot(db, ipBucket("challenge", ctx.ip), CHALLENGE_REFRESH_LIMITS, now)) return { ok: false, error: TOO_MANY };
  return { ok: true, ...issueChallenge(db, now) };
}

// ── The form ─────────────────────────────────────────────────────────────────────────────────

export type SubmitResult = { ok: true; maskedEmail: string; attachmentsDropped?: boolean } | PublicFailure;

const SUBMIT_IP_LIMITS = [
  { windowMs: 10 * 60_000, max: 3 },
  { windowMs: DAY, max: 10 },
];
const SUBMIT_EMAIL_LIMITS = [{ windowMs: DAY, max: 5 }];
const MAX_PENDING_PER_EMAIL = 3;

function discardTicket(db: Db, id: string): void {
  db.delete(ticket).where(eq(ticket.id, id)).run();
  void deleteTicketUploads(id).catch(() => {});
}

/**
 * The public form. `raw` is the text of the form (name, email, phone, company, domain, category,
 * subject, description, blocking, privacy, website = honeypot, challenge, nonce); `files` the chosen
 * attachments.
 *
 * Silent «successes» (same answer as a real one, nothing created, no email): filled honeypot,
 * blocked sender, 3 unconfirmed tickets already waiting for the address, more than 5 submissions
 * a day for the address, an address that cannot be written to. Real errors: validation, files,
 * antispam challenge, too many requests (IP or load), unknown mail domain, confirmation email not sent.
 *
 * Order: honeypot, fields, the stateless check of the challenge and the failed-challenge limit of
 * the IP (BEFORE any file is read: a bot never makes us hold 8 MB), the IP limit (looked at, not
 * taken), files, the real IP and load limits, mail domain, then the single-use consumption of the
 * challenge (before the silent drops, which spend it like a creation), then the drops and the
 * ticket: a valid challenge is not burnt by a validation error, a spent one is refused up front. The only «honest» refusal of a confirmation email that
 * hit its limit is «Abbiamo già inviato diverse email…».
 */
export async function submitTicket(db: Db, raw: Record<string, unknown>, files: readonly File[], ctx: PublicCtx): Promise<SubmitResult> {
  const now = ctx.now ?? new Date();
  const typed = field(raw, "email");
  if (field(raw, "website").trim() !== "") {
    if (ctx.ip) hit(db, ipBucket("honeypot", ctx.ip), now);
    return { ok: true, maskedEmail: maskEmail(typed.trim().toLowerCase()) };
  }
  const cfg = ticketConfig(db);
  if (!cfg.ready) return { ok: false, error: UNAVAILABLE };

  const parsed = publicTicketSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const input = parsed.data;
  const anti = antibotFieldsSchema.safeParse(raw);
  if (!anti.success) return { ok: false, error: challengeMessage("invalida"), refresh: true };

  if (powFailBlocked(db, ctx.ip, now)) return { ok: false, error: TOO_MANY, refresh: true };
  const pow = verifyChallengeStateless(db, anti.data.challenge, anti.data.nonce, now);
  if (!pow.ok) {
    recordPowFail(db, ctx.ip, now);
    return { ok: false, error: challengeMessage(pow.reason), refresh: true };
  }
  if (ctx.ip && !hasRoom(db, ipBucket("submit", ctx.ip), SUBMIT_IP_LIMITS, now)) return { ok: false, error: TOO_MANY, refresh: true };

  const read = await readUploads(files, db);
  if (read.error) return { ok: false, fieldErrors: { attachments: read.error } };

  const masked = maskEmail(input.email);
  if (ctx.ip && !takeSlot(db, ipBucket("submit", ctx.ip), SUBMIT_IP_LIMITS, now)) return { ok: false, error: TOO_MANY, refresh: true };
  if (loadTooHigh(db, now, { sendPush: ctx.sendPush })) return { ok: false, error: BUSY, refresh: true };

  if (!(await checkEmailDomain(input.email, ctx.dns, now))) {
    return { ok: false, fieldErrors: { email: "Non risulta che questo indirizzo possa ricevere email: controlli di averlo scritto bene" }, refresh: true };
  }

  // the challenge is spent here, BEFORE the silent drops: a drop and a creation spend it alike, so a
  // spent challenge is never an oracle for which addresses are dropped
  const spent = consumeChallenge(db, pow.id, pow.exp);
  if (!spent.ok) {
    recordPowFail(db, ctx.ip, now);
    return { ok: false, error: challengeMessage(spent.reason), refresh: true };
  }

  // silent drops: the answer is the one of a real submission
  if (isBlocked(db, input.email)) return { ok: true, maskedEmail: masked };
  const pending = db
    .select({ id: ticket.id })
    .from(ticket)
    .where(and(eq(ticket.requesterEmail, input.email), eq(ticket.status, "da_confermare")))
    .limit(MAX_PENDING_PER_EMAIL)
    .all();
  if (pending.length >= MAX_PENDING_PER_EMAIL) return { ok: true, maskedEmail: masked };
  if (!takeSlot(db, emailBucket("submit", input.email), SUBMIT_EMAIL_LIMITS, now)) return { ok: true, maskedEmail: masked };

  recordSubmission(db, now);
  const uploads = read.uploads;
  const created = createTicket(
    db,
    {
      channel: "web",
      status: "da_confermare",
      subject: input.subject,
      requesterName: input.name,
      requesterEmail: input.email,
      requesterPhone: input.phone || null,
      requesterCompany: input.company || null,
      domain: input.domain || null,
      category: input.category as TicketCategory,
      blocking: input.blocking,
      body: input.description,
      attachments: uploads.map(uploadMeta),
      ipHash: ctx.ip ? ipHash(ctx.ip) : null,
    },
    { now },
  ).ticket;

  try {
    await saveUploads(created.id, uploads);
  } catch (e) {
    console.error("[tickets] allegati non salvati", e instanceof Error ? e.message : e);
    discardTicket(db, created.id);
    return { ok: false, error: "Non siamo riusciti a salvare gli allegati: riprovi, anche senza allegati", refresh: true };
  }

  const sent = await sendConfirmEmail(db, created, { smtp: ctx.smtp, now, baseUrl: ctx.baseUrl });
  if (!sent.sent) {
    discardTicket(db, created.id);
    // too many confirmations to this address: say so (the customer would wait for an email that never comes)
    if (sent.reason === "limite") return { ok: false, error: sent.retry === "giorno" ? CONFIRM_MAIL_LIMIT_DAY : CONFIRM_MAIL_LIMIT, refresh: true };
    // an address we may not write to (automatic, a CRM mailbox): same answer as a success
    if (sent.reason === "automatico" || sent.reason === "casella") return { ok: true, maskedEmail: masked };
    return { ok: false, error: CONFIRM_MAIL_FAILED, refresh: true };
  }
  return { ok: true, maskedEmail: masked, ...(read.droppedForQuota ? { attachmentsDropped: true } : {}) };
}

// ── The portal ───────────────────────────────────────────────────────────────────────────────

const CLOSED_FULL_VIEW_DAYS = 180;
const DAY_MS = 86_400_000;

function byToken(db: Db, token: string): TicketRow | null {
  if (!TICKET_TOKEN_RE.test(token) || !isTicketToken(token)) return null;
  return db.select().from(ticket).where(eq(ticket.publicToken, token)).get() ?? null;
}

/** When a closed ticket stopped being worked on. */
function closedSince(t: TicketRow): Date {
  return t.closedAt ?? t.resolvedAt ?? t.updatedAt;
}

export type PortalMessage = {
  id: string;
  from: "cliente" | "staff";
  /** «Lei» for the customer; «<first name> — Assistenza <company>» for staff. */
  author: string;
  body: string;
  /** ISO. */
  at: string;
  /** Names and sizes only: never downloadable from the portal. */
  attachments: { name: string; size: number }[];
};

/** The customer-safe view of a ticket: built field by field, no row is ever spread into it. */
export type PortalView = {
  token: string;
  code: string;
  subject: string;
  /** `spam` is shown as `chiuso`. */
  status: Exclude<TicketStatus, "spam">;
  statusLabel: string;
  statusHint: string;
  /** `full`: conversation and forms; `summary`: code, subject and status only; `merged`: joined into another request. */
  mode: "full" | "summary" | "merged";
  createdAt: string;
  resolvedAt: string | null;
  merged: { code: string; token: string } | null;
  messages: PortalMessage[];
  can: { confirm: boolean; reply: boolean; resolve: boolean; reopen: boolean; rate: boolean };
  /** Rating given, when there is one. */
  rating: { value: number; comment: string } | null;
  ratingEnabled: boolean;
  reopenDays: number;
};

const isActiveStatus = (s: TicketStatus) => (ACTIVE_STATUSES as readonly string[]).includes(s);

/** What the portal shows for `token`, or null (unknown or malformed token). */
export function loadPortal(db: Db, token: string, now: Date = new Date()): PortalView | null {
  const t = byToken(db, token);
  if (!t) return null;
  const settings = getSettings(db);
  const tk = settings.tickets;
  const status: PortalView["status"] = t.status === "spam" ? "chiuso" : t.status;
  const base = {
    token: t.publicToken,
    code: ticketCode(t.number),
    subject: t.subject,
    status,
    statusLabel: TICKET_STATUS_LABELS_CUSTOMER[t.status],
    statusHint: TICKET_STATUS_HINTS_CUSTOMER[t.status],
    createdAt: t.createdAt.toISOString(),
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
    ratingEnabled: tk.csat,
    reopenDays: tk.reopenDays,
  };
  const none = { confirm: false, reply: false, resolve: false, reopen: false, rate: false };

  if (t.mergedIntoId) {
    const target = resolveMerged(db, t);
    const sameCustomer = target.id !== t.id && target.requesterEmail === t.requesterEmail && target.status !== "spam";
    return {
      ...base,
      mode: "merged",
      merged: sameCustomer ? { code: ticketCode(target.number), token: target.publicToken } : null,
      messages: [],
      can: none,
      rating: null,
    };
  }
  if (t.status === "spam" || (t.status === "chiuso" && now.getTime() - closedSince(t).getTime() > CLOSED_FULL_VIEW_DAYS * DAY_MS)) {
    return { ...base, mode: "summary", merged: null, messages: [], can: none, rating: null };
  }

  const rows = db
    .select({ m: ticketMessage, draftStatus: mailDraft.status, sentAt: mailDraft.sentAt })
    .from(ticketMessage)
    .leftJoin(mailDraft, eq(mailDraft.id, ticketMessage.mailDraftId))
    .where(and(eq(ticketMessage.ticketId, t.id), inArray(ticketMessage.kind, ["cliente", "staff"])))
    .orderBy(asc(ticketMessage.createdAt))
    .all();
  const messages: PortalMessage[] = [];
  for (const r of rows) {
    const m = r.m;
    if (m.kind === "cliente") {
      // text from another address than the requester's has not been vetted by anybody: not shown
      if (m.foreignSender) continue;
    } else if (r.draftStatus !== "inviata") {
      continue; // staff replies only once really sent; never drafts or approvals in progress
    }
    const first = m.authorName.trim().split(/\s+/)[0] ?? "";
    messages.push({
      id: m.id,
      from: m.kind === "staff" ? "staff" : "cliente",
      author: m.kind === "staff" ? `${first ? `${first} — ` : ""}Assistenza ${settings.company.name}` : "Lei",
      body: m.body,
      at: (m.kind === "staff" && r.sentAt ? r.sentAt : m.createdAt).toISOString(),
      attachments: m.attachments.map((a) => ({ name: a.filename, size: a.size })),
    });
  }

  const finished = t.status === "risolto" || t.status === "chiuso";
  const reopenable = t.status === "risolto" || (t.status === "chiuso" && now.getTime() - closedSince(t).getTime() <= tk.reopenDays * DAY_MS);
  return {
    ...base,
    mode: "full",
    merged: null,
    messages,
    can: {
      confirm: t.status === "da_confermare",
      reply: t.status !== "da_confermare",
      resolve: isActiveStatus(t.status),
      reopen: reopenable,
      rate: finished && tk.csat && t.csatRating === null,
    },
    rating: t.csatRating !== null ? { value: t.csatRating, comment: t.csatComment ?? "" } : null,
  };
}

// ── Portal actions ───────────────────────────────────────────────────────────────────────────

const PORTAL_TICKET_LIMITS = [{ windowMs: HOUR, max: 10 }];
const REPLY_IP_LIMITS = [{ windowMs: HOUR, max: 20 }];

/** The ticket of `token` and the rate-limit slots of `action` (10 an hour per ticket, `ipLimits` per IP), or the failure to answer. */
function guard(db: Db, token: string, action: string, ctx: PublicCtx, ipLimits = PORTAL_TICKET_LIMITS): { t: TicketRow } | PublicFailure {
  const t = byToken(db, token);
  if (!t) return { ok: false, error: NOT_FOUND };
  const now = ctx.now ?? new Date();
  if (!takeSlot(db, ticketBucket(action, t.id), PORTAL_TICKET_LIMITS, now)) return { ok: false, error: TOO_MANY };
  if (ctx.ip && !takeSlot(db, ipBucket(action, ctx.ip), ipLimits, now)) return { ok: false, error: TOO_MANY };
  return { t };
}

const isFailure = (g: { t: TicketRow } | PublicFailure): g is PublicFailure => "ok" in g;

async function pushAll(db: Db, notices: Parameters<typeof notifyTicket>[1][], ctx: PublicCtx): Promise<void> {
  for (const n of notices) await notifyTicket(db, n, { sendPush: ctx.sendPush });
}

/** «Confermo la richiesta»: `da_confermare → nuovo` (never from a GET). Idempotent: a second click is still `ok`. */
export async function confirmFromPortal(db: Db, token: string, ctx: PublicCtx): Promise<{ ok: true; confirmed: boolean } | PublicFailure> {
  const now = ctx.now ?? new Date();
  const g = guard(db, token, "portal", ctx);
  if (isFailure(g)) return g;
  if (g.t.status !== "da_confermare") return { ok: true, confirmed: false };
  const confirmed = confirmTicket(db, g.t.id, { now });
  if (confirmed) await pushAll(db, activationNotices(confirmed), ctx);
  return { ok: true, confirmed: !!confirmed };
}

export type ReplyResult = {
  ok: true;
  /** Token of the ticket that now holds the message: another one when the old ticket was closed for too long. */
  token: string;
  createdNew: boolean;
  attachmentsDropped?: boolean;
};

/** A reply written in the portal (with up to 3 attachments). */
export async function customerReply(
  db: Db,
  raw: { token: string; body: string },
  files: readonly File[],
  ctx: PublicCtx,
): Promise<ReplyResult | PublicFailure> {
  const now = ctx.now ?? new Date();
  const parsed = portalReplySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const t0 = byToken(db, parsed.data.token);
  if (!t0) return { ok: false, error: NOT_FOUND };
  if (t0.status === "da_confermare") return { ok: false, error: "Prima deve confermare la richiesta" };
  if (t0.status === "spam" || t0.mergedIntoId) return { ok: false, error: "Questa richiesta è chiusa: non è più possibile rispondere" };
  if (t0.status === "chiuso" && now.getTime() - closedSince(t0).getTime() > CLOSED_FULL_VIEW_DAYS * DAY_MS) {
    return { ok: false, error: "Questa richiesta è chiusa da troppo tempo: ne apra una nuova" };
  }
  const g = guard(db, parsed.data.token, "reply", ctx, REPLY_IP_LIMITS);
  if (isFailure(g)) return g;

  const read = await readUploads(files, db);
  if (read.error) return { ok: false, fieldErrors: { attachments: read.error } };
  const uploads: PendingUpload[] = read.uploads;
  // saved first, under the ticket they were sent to; moved if the message starts a new ticket
  try {
    await saveUploads(t0.id, uploads);
  } catch (e) {
    console.error("[tickets] allegati non salvati", e instanceof Error ? e.message : e);
    return { ok: false, error: "Non siamo riusciti a salvare gli allegati: riprovi, anche senza allegati" };
  }
  let res: ReturnType<typeof addCustomerMessage>;
  try {
    res = addCustomerMessage(db, t0.id, { body: parsed.data.body, source: "web", authorName: t0.requesterName, attachments: uploads.map(uploadMeta) }, { now });
  } catch (e) {
    await removeUploads(t0.id, uploads.map((u) => u.id));
    throw e;
  }
  let movedOk = true;
  if (res.createdNew && res.ticket.id !== t0.id && uploads.length) {
    try {
      await moveTicketUploads(t0.id, res.ticket.id, uploads.map((u) => u.id));
    } catch (e) {
      // `moveTicketUploads` is all-or-nothing: the files are still under the old ticket, which the
      // attachment route would not find for the new one. Simplest honest outcome: the new message
      // loses its attachment references, the leftover files are removed, the customer is told.
      console.error("[tickets] allegati non spostati", e instanceof Error ? e.message : e);
      movedOk = false;
      db.update(ticketMessage).set({ attachments: [] }).where(eq(ticketMessage.id, res.message.id)).run();
      await removeUploads(t0.id, uploads.map((u) => u.id));
    }
  }
  await pushAll(db, res.createdNew ? activationNotices(res.ticket) : [{ kind: "messaggio", ticketId: res.ticket.id }], ctx);
  return { ok: true, token: res.ticket.publicToken, createdNew: res.createdNew, ...(read.droppedForQuota || !movedOk ? { attachmentsDropped: true } : {}) };
}

/** «Il problema è risolto»: the customer resolves an active ticket (no «resolved» email follows). */
export async function customerResolve(db: Db, token: string, ctx: PublicCtx): Promise<{ ok: true } | PublicFailure> {
  const now = ctx.now ?? new Date();
  const g = guard(db, token, "portal", ctx);
  if (isFailure(g)) return g;
  if (g.t.mergedIntoId || !isActiveStatus(g.t.status) || !canTransition(g.t.status, "risolto", "cliente")) {
    return { ok: false, error: "Questa richiesta non può essere segnata come risolta" };
  }
  setStatus(db, g.t.id, "risolto", { kind: "cliente" }, { now });
  return { ok: true };
}

/** «Non è risolto: riapri»: from `risolto`, or `chiuso` within `reopenDays`. The staff sees it as a new customer message. */
export async function customerReopen(db: Db, token: string, ctx: PublicCtx): Promise<{ ok: true } | PublicFailure> {
  const now = ctx.now ?? new Date();
  const g = guard(db, token, "portal", ctx);
  if (isFailure(g)) return g;
  const t = g.t;
  const { reopenDays } = getSettings(db).tickets;
  if (t.mergedIntoId || (t.status !== "risolto" && t.status !== "chiuso")) return { ok: false, error: "Questa richiesta non può essere riaperta" };
  if (t.status === "chiuso" && now.getTime() - closedSince(t).getTime() > reopenDays * DAY_MS) {
    return { ok: false, error: "Questa richiesta è chiusa da troppo tempo: ne apra una nuova" };
  }
  const to: TicketStatus = t.assigneeId ? "in_lavorazione" : "nuovo";
  setStatus(db, t.id, to, { kind: "cliente" }, { now });
  db.update(ticket).set({ lastCustomerAt: now, updatedAt: now }).where(eq(ticket.id, t.id)).run();
  await pushAll(db, [{ kind: "messaggio", ticketId: t.id }], ctx);
  return { ok: true };
}

/** The rating (1–5, comment up to 1000 characters): once per ticket, only when resolved or closed. */
export async function submitCsat(db: Db, raw: { token: string; rating: unknown; comment?: unknown }, ctx: PublicCtx): Promise<{ ok: true } | PublicFailure> {
  const now = ctx.now ?? new Date();
  const parsed = csatSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const g = guard(db, parsed.data.token, "portal", ctx);
  if (isFailure(g)) return g;
  const t = g.t;
  if (!getSettings(db).tickets.csat || (t.status !== "risolto" && t.status !== "chiuso") || t.mergedIntoId) {
    return { ok: false, error: "Non è possibile lasciare un voto per questa richiesta" };
  }
  // «once»: the guard in the WHERE makes two simultaneous votes record only the first
  const res = db
    .update(ticket)
    .set({ csatRating: parsed.data.rating, csatComment: parsed.data.comment || null, csatAt: now, updatedAt: now })
    .where(and(eq(ticket.id, t.id), isNull(ticket.csatRating)))
    .run();
  if (Number(res.changes) === 0) return { ok: false, error: "Ha già lasciato un voto per questa richiesta. Grazie!" };
  recordEvent(db, t.id, "voto", { kind: "cliente" }, { to: parsed.data.rating }, { now });
  return { ok: true };
}

// ── Recovery ─────────────────────────────────────────────────────────────────────────────────

const RECOVERY_EMAIL_LIMITS = [{ windowMs: HOUR, max: 2 }];
const RECOVERY_IP_LIMITS = [{ windowMs: HOUR, max: 5 }];
const RECOVERY_DAYS = 90;
const RECOVERY_MAX = 10;

/**
 * `/tickets/recupera`. Honeypot, fields and the antispam challenge may be refused with a message;
 * from there on the answer is ALWAYS `ok` whether tickets exist, the limits hit, the address is
 * blocked or the email failed. The email is sent in the background (`pending`) so the response
 * time says nothing either; `pending` never rejects (tests await it).
 */
export async function requestRecovery(
  db: Db,
  raw: Record<string, unknown>,
  ctx: PublicCtx,
): Promise<{ ok: true; pending: Promise<void> } | PublicFailure> {
  const now = ctx.now ?? new Date();
  const done = { ok: true as const, pending: Promise.resolve() };
  if (field(raw, "website").trim() !== "") return done;
  const cfg = ticketConfig(db);
  if (!cfg.ready) return { ok: false, error: UNAVAILABLE };
  const parsed = recoverySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) };
  const anti = antibotFieldsSchema.safeParse(raw);
  if (!anti.success) return { ok: false, error: challengeMessage("invalida"), refresh: true };
  if (powFailBlocked(db, ctx.ip, now)) return { ok: false, error: TOO_MANY, refresh: true };
  const pow = verifyChallengeStateless(db, anti.data.challenge, anti.data.nonce, now);
  if (!pow.ok) {
    recordPowFail(db, ctx.ip, now);
    return { ok: false, error: challengeMessage(pow.reason), refresh: true };
  }
  const spent = consumeChallenge(db, pow.id, pow.exp);
  if (!spent.ok) {
    recordPowFail(db, ctx.ip, now);
    return { ok: false, error: challengeMessage(spent.reason), refresh: true };
  }

  const email = parsed.data.email;
  if (ctx.ip && !takeSlot(db, ipBucket("recovery", ctx.ip), RECOVERY_IP_LIMITS, now)) return done;
  if (!takeSlot(db, emailBucket("recovery", email), RECOVERY_EMAIL_LIMITS, now)) return done;
  if (isBlocked(db, email)) return done;

  const since = new Date(now.getTime() - RECOVERY_DAYS * DAY_MS);
  const tickets = db
    .select()
    .from(ticket)
    .where(and(eq(ticket.requesterEmail, email), ne(ticket.status, "spam"), isNull(ticket.mergedIntoId), gt(ticket.createdAt, since)))
    .orderBy(desc(ticket.createdAt))
    .limit(RECOVERY_MAX)
    .all();
  if (tickets.length === 0) return done;
  const pending = sendRecoveryEmail(db, email, tickets, { smtp: ctx.smtp, now, baseUrl: ctx.baseUrl })
    .then(() => undefined)
    .catch((e) => console.error("[tickets] recupero non inviato", e instanceof Error ? e.message : e));
  return { ok: true, pending };
}
