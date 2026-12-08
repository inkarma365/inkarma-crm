/**
 * Transactional emails to customers (docs/assistenza/DESIGN.md «Email ai clienti»): confirmation,
 * acknowledgement, «resolved + rating» and link recovery. They leave from the SUPPORT mailbox (its
 * SMTP), so the customer's answer comes back to it, with the look of the CRM emails and «Lei».
 * SERVER ONLY.
 *
 * Every function resolves to a `TicketMailResult` and never throws. Guards: never to a mailbox of
 * the CRM or to an automated address (`no-reply`, `mailer-daemon`…), and at most 3 per hour / 10
 * per day to the same address for each kind: confirmation, receipt, other (`takeAutoMailSlot`). Each carries `Auto-Submitted` so other robots
 * (and our own intake) never answer it.
 */
import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, ticketMessage } from "@/db/schema";
import { normalizeMessageId } from "@/domain/mail/thread";
import { ticketCode, ticketPortalUrl, ticketSubject, ticketTag } from "@/domain/tickets/code";
import { promiseText } from "@/domain/tickets/sla";
import { isAutomatedAddress } from "@/domain/tickets/text";
import { TICKET_STATUS_LABELS_CUSTOMER } from "@/domain/tickets/types";
import { isEmailAddress } from "@/domain/mail/addresses";
import { publicBaseUrl } from "@/server/deps";
import { brandWithLogo } from "@/server/email/brand";
import { oneLine } from "@/server/email/content";
import type { EmailContent } from "@/server/email/layout";
import { composeEmail, logoAttachments } from "@/server/email/send";
import { getAccountCredentials } from "@/server/mail/accounts";
import { composeMail, newMessageId, type ComposeAttachment } from "@/server/mail/send/compose";
import { getSmtpPort, type SmtpPort } from "@/server/mail/send/smtp";
import { getSettings } from "@/server/settings";
import { UserError } from "@/server/errors";
import { reserveAutoMailSlot, type AutoMailKind } from "./antibot";
import { recordEvent, ticketConfig, type TicketRow } from "./core";

export type TicketMailDeps = { smtp?: SmtpPort; now?: Date; baseUrl?: string };
export type TicketMailFailure = "limite" | "automatico" | "casella" | "non_pronto" | "errore";
export type TicketMailResult = { sent: true } | { sent: false; reason: TicketMailFailure; error?: string; retry?: "ora" | "giorno" };

/** Link to the customer portal of a ticket. */
export function portalUrl(t: Pick<TicketRow, "publicToken">, baseUrl: string = publicBaseUrl()): string {
  return ticketPortalUrl(baseUrl, t.publicToken);
}

const FAIL_NOTE: Record<Exclude<TicketMailFailure, "errore">, string> = {
  limite: "Email non inviata: troppe email automatiche verso questo indirizzo",
  automatico: "Email non inviata: l'indirizzo è automatico (no-reply, mailer-daemon…)",
  casella: "Email non inviata: l'indirizzo è una casella del CRM",
  non_pronto: "Email non inviata: assistenza non attiva o casella di supporto non disponibile",
};

type Outgoing = {
  /** For the event log; null for emails not tied to one ticket (recovery). */
  ticket: TicketRow | null;
  kind: "conferma" | "ricevuta" | "risolta" | "recupero";
  to: string;
  toName: string;
  subject: string;
  content: EmailContent;
  autoSubmitted: "auto-generated" | "auto-replied";
  inReplyTo?: string;
  references?: string[];
};

/** Removes anything credential-like from an error text before it is stored or shown. */
function cleanError(e: unknown, secrets: string[]): string {
  let msg = e instanceof UserError ? e.message : "Invio non riuscito";
  for (const s of secrets) if (s.length >= 4) msg = msg.split(s).join("***");
  return oneLine(msg).slice(0, 300);
}

function fail(o: Outgoing, db: Db, now: Date, reason: TicketMailFailure, error?: string): TicketMailResult {
  if (o.ticket) {
    try {
      recordEvent(db, o.ticket.id, "email_errore", { kind: "sistema" }, { note: error ?? FAIL_NOTE[reason as Exclude<TicketMailFailure, "errore">], kind: o.kind }, { now });
    } catch (e) {
      console.error("[tickets] evento email non registrato", e instanceof Error ? e.message : e);
    }
  }
  return { sent: false, reason, ...(error ? { error } : {}) };
}

async function deliver(db: Db, o: Outgoing, deps: TicketMailDeps): Promise<TicketMailResult> {
  const now = deps.now ?? new Date();
  const to = o.to.trim().toLowerCase();
  const cfg = ticketConfig(db);
  if (!cfg.ready || !cfg.account) return fail(o, db, now, "non_pronto");
  if (!isEmailAddress(to) || isAutomatedAddress(to)) return fail(o, db, now, "automatico");
  const own = new Set(
    db
      .select({ email: mailAccount.email, username: mailAccount.username })
      .from(mailAccount)
      .all()
      .flatMap((a) => [a.email.toLowerCase(), a.username.toLowerCase()]),
  );
  if (own.has(to)) return fail(o, db, now, "casella");
  const refused = reserveAutoMailSlot(db, to, now, o.kind satisfies AutoMailKind);
  if (refused) return { ...fail(o, db, now, "limite"), retry: refused } as TicketMailResult;

  let secrets: string[] = [];
  try {
    const creds = getAccountCredentials(db, cfg.account.id);
    secrets = [creds.password];
    const brand = brandWithLogo(db, getSettings(db));
    const { subject, html, text } = composeEmail(o.subject, o.content, brand);
    const logos: ComposeAttachment[] = logoAttachments(brand).map((a) => ({
      filename: a.filename,
      mime: a.contentType ?? "image/png",
      size: a.content.length,
      content: a.content,
      ...(a.cid ? { cid: a.cid } : {}),
    }));
    const mail = await composeMail({
      from: { name: creds.displayName, address: creds.email },
      to: [{ name: o.toName, address: to }],
      subject,
      text,
      html,
      messageId: newMessageId(creds.email),
      date: now,
      ...(o.inReplyTo ? { inReplyTo: o.inReplyTo } : {}),
      ...(o.references?.length ? { references: o.references } : {}),
      attachments: logos,
      headers: { "Auto-Submitted": o.autoSubmitted, "X-Auto-Response-Suppress": "All" },
    });
    await (deps.smtp ?? getSmtpPort()).send(creds, mail);
  } catch (e) {
    return fail(o, db, now, "errore", cleanError(e, secrets));
  }
  if (o.ticket) {
    try {
      recordEvent(db, o.ticket.id, "email_inviata", { kind: "sistema" }, { note: o.kind }, { now });
    } catch (e) {
      console.error("[tickets] evento email non registrato", e instanceof Error ? e.message : e);
    }
  }
  return { sent: true };
}

const closing = (company: string) => `Cordiali saluti,\n${company}`;
const quoted = (subject: string) => `«${oneLine(subject)}»`;

/** «Confermi la sua richiesta»: the double opt-in link. Sent at once by the form (the customer must know if it failed). */
export async function sendConfirmEmail(db: Db, t: TicketRow, deps: TicketMailDeps = {}): Promise<TicketMailResult> {
  const company = getSettings(db).company.name;
  const code = ticketCode(t.number);
  return deliver(
    db,
    {
      ticket: t,
      kind: "conferma",
      to: t.requesterEmail,
      toName: t.requesterName,
      subject: `Confermi la sua richiesta ${ticketTag(t.number)}`,
      autoSubmitted: "auto-generated",
      content: {
        preheader: `Confermi la richiesta ${code} per aprirla`,
        body: [
          `Gentile ${t.requesterName},`,
          `abbiamo ricevuto una richiesta di assistenza a suo nome (${code}: ${quoted(t.subject)}). Per aprirla, ci confermi che l'ha inviata Lei.`,
          "Apra il link qui sotto e prema «Confermo la richiesta».",
          "Se non è stata Lei, ignori questo messaggio: senza conferma la richiesta viene cancellata entro 48 ore.",
          closing(company),
        ].join("\n\n"),
        button: { label: "Confermi la richiesta", url: portalUrl(t, deps.baseUrl) },
        footerNote: "Questa è una email automatica.",
      },
    },
    deps,
  );
}

/**
 * «Abbiamo ricevuto la sua richiesta»: sent by the worker once the ticket is active. For tickets
 * that came by email it answers in the customer's own thread (`In-Reply-To` of their first mail).
 */
export async function sendAckEmail(db: Db, t: TicketRow, deps: TicketMailDeps = {}): Promise<TicketMailResult> {
  const now = deps.now ?? new Date();
  const company = getSettings(db).company.name;
  const code = ticketCode(t.number);
  const promise = t.firstResponseDueAt ? promiseText(t.firstResponseDueAt, now) : "al più presto";
  let threading: { inReplyTo?: string; references?: string[] } = {};
  if (t.channel === "email") {
    const first = db
      .select({ id: ticketMessage.emailMessageId })
      .from(ticketMessage)
      .where(and(eq(ticketMessage.ticketId, t.id), eq(ticketMessage.kind, "cliente"), isNotNull(ticketMessage.emailMessageId)))
      .orderBy(asc(ticketMessage.createdAt))
      .limit(1)
      .get();
    const id = normalizeMessageId(first?.id);
    if (id) threading = { inReplyTo: id, references: [id] };
  }
  return deliver(
    db,
    {
      ticket: t,
      kind: "ricevuta",
      to: t.requesterEmail,
      toName: t.requesterName,
      subject: t.channel === "email" ? ticketSubject(t.number, t.subject) : `${ticketTag(t.number)} Abbiamo ricevuto la sua richiesta`,
      autoSubmitted: "auto-replied",
      ...threading,
      content: {
        preheader: `Richiesta ${code} ricevuta`,
        body: [
          `Gentile ${t.requesterName},`,
          `abbiamo ricevuto la sua richiesta ${code} (${quoted(t.subject)}) e risponderemo ${promise}.`,
          "Da questa pagina riservata può seguirla, aggiungere informazioni o segnalarci che è risolta. Può anche rispondere a questa email, lasciando invariato l'oggetto.",
          closing(company),
        ].join("\n\n"),
        button: { label: "Apri la richiesta", url: portalUrl(t, deps.baseUrl) },
        footerNote: "Questa è una risposta automatica: un operatore leggerà la sua richiesta.",
      },
    },
    deps,
  );
}

const RATING_LABELS: Record<number, string> = { 1: "1 - per niente soddisfatto", 2: "2", 3: "3", 4: "4", 5: "5 - molto soddisfatto" };

/** «La sua richiesta è stata risolta»: with five rating links when the rating is on. Sent by the worker. */
export async function sendResolvedEmail(db: Db, t: TicketRow, deps: TicketMailDeps = {}): Promise<TicketMailResult> {
  const settings = getSettings(db);
  const url = portalUrl(t, deps.baseUrl);
  const code = ticketCode(t.number);
  const paragraphs = [
    `Gentile ${t.requesterName},`,
    `la sua richiesta ${code} (${quoted(t.subject)}) risulta risolta. Se non è così, può riaprirla dal link qui sotto o rispondendo a questa email.`,
  ];
  if (settings.tickets.csat) {
    paragraphs.push(
      [
        "Ci aiuti a migliorare: com'è andata? Scelga un voto da 1 a 5.",
        ...[5, 4, 3, 2, 1].map((n) => `${RATING_LABELS[n]}: ${url}?voto=${n}`),
      ].join("\n"),
    );
  }
  paragraphs.push(closing(settings.company.name));
  return deliver(
    db,
    {
      ticket: t,
      kind: "risolta",
      to: t.requesterEmail,
      toName: t.requesterName,
      subject: `${ticketTag(t.number)} La sua richiesta è stata risolta`,
      autoSubmitted: "auto-generated",
      content: {
        preheader: `Richiesta ${code} risolta`,
        body: paragraphs.join("\n\n"),
        button: { label: "Apri la richiesta", url },
        footerNote: "Questa è una email automatica.",
      },
    },
    deps,
  );
}

/** «Le sue richieste»: one email with the portal links of the customer's tickets (at most 10). No event is recorded. */
export async function sendRecoveryEmail(db: Db, email: string, tickets: TicketRow[], deps: TicketMailDeps = {}): Promise<TicketMailResult> {
  const company = getSettings(db).company.name;
  const list = tickets.slice(0, 10).map((t) => `${ticketCode(t.number)} - ${oneLine(t.subject)} (${TICKET_STATUS_LABELS_CUSTOMER[t.status]})\n${portalUrl(t, deps.baseUrl)}`);
  return deliver(
    db,
    {
      ticket: null,
      kind: "recupero",
      to: email,
      toName: "",
      subject: "Le sue richieste di assistenza",
      autoSubmitted: "auto-generated",
      content: {
        body: [
          "Buongiorno,",
          "ci ha chiesto di recuperare i link delle sue richieste di assistenza. Li trova qui sotto: sono personali, non li inoltri.",
          list.join("\n\n"),
          "Se non ha fatto Lei questa richiesta, ignori pure questo messaggio.",
          closing(company),
        ].join("\n\n"),
        footerNote: "Questa è una email automatica.",
      },
    },
    deps,
  );
}
