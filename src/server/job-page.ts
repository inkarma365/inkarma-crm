import { asc, desc, eq, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainName, job, jobAssignee, note, statusEvent, user, type QuoteResponse, type SignatureMode } from "@/db/schema";
import type { CategoryRef } from "@/domain/categories";
import { quoteValidUntil } from "@/domain/quote-follow-up";
import { isTerminal, type Status } from "@/domain/status";
import { listAttachments } from "@/server/attachments";
import { loadJobCatalogs } from "@/server/categories";
import { listJobEvents } from "@/server/events";
import { listJobQuoteLinks, type JobQuoteLink } from "@/server/quote-link";
import { listUsers } from "@/server/job-list";
import { getSettings } from "@/server/settings";
import { CUSTOMER_ACTOR, signatureAttachment } from "@/server/signature";
import { statusWhatsAppUrl, type EmailStatus } from "@/server/status";
import { listJobTasks } from "@/server/tasks";
import storedMessages from "@/i18n/messages/server-stored";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";


export type LinkedJob = { id: string; code: string; title: string; categories: CategoryRef[]; status: Status; createdAt: Date };

export type TimelineItem =
  | { kind: "note"; id: string; at: Date; author: string; body: string }
  /** The customer opened the link of a quote version for the first time (not a `note`: it has no author). */
  | { kind: "quote_open"; id: string; at: Date; version: number }
  | {
      kind: "status";
      id: string;
      at: Date;
      from: Status | null;
      to: Status;
      by: string;
      emailStatus: EmailStatus;
      whatsappClickedAt: Date | null;
      /** Only on the latest status event: the WhatsApp message for the current status. */
      whatsappUrl?: string | null;
      /**
       * Events to proposta_inviata: the quote version they sent (1, 2, …). Every such event comes
       * from sendQuote, so it is the event's ordinal; from === to means "Preventivo aggiornato".
       */
      quoteVersion?: number;
    };

/** Operator view of the quote; null until the first sendQuote. */
export type JobQuote = {
  amountCents: number;
  description: string;
  version: number;
  sentAt: Date | null;
  /** Status proposta_inviata and no answer for this version yet. */
  pending: boolean;
  /** The answer to the current version (older answers are not shown). */
  response: {
    decision: QuoteResponse["decision"];
    channel: QuoteResponse["channel"];
    at: Date;
    /** Name typed by the customer on the link. */
    name: string | null;
    ip: string | null;
    /** Operator who recorded a phone / email / in-person answer. */
    recordedBy: string | null;
    /** Answered on the link after the printed validity ended. */
    afterExpiry: boolean;
  } | null;
  /** The printed validity ended on this day (end of day, Rome), or null (no validity set). */
  validUntil: Date | null;
  /** Link of the current version with its tracking, or null (nothing was sent through a link). */
  link: JobQuoteLink | null;
  /** Earlier versions, newest first, without the visit list. */
  olderLinks: JobQuoteLink[];
};

/** Operator view of the receipt signature (the image is served by /api/files/<imageId>). */
export type JobSignatureView = {
  mode: SignatureMode;
  name: string | null;
  signedAt: Date;
  /** Attachment "firma" (schermo / link). */
  imageId: string | null;
  /** Attachment "scansione_firma" (carta), with its mime (PDF or image). */
  scan: { id: string; mime: string } | null;
  ip: string | null;
  /** Operator who recorded it; null when the customer signed through the link. */
  recordedBy: string | null;
};

/** The open remote sign link (operators may copy it again); null when none. */
export type JobSignLink = { url: string; expiresAt: Date; expired: boolean; /** The job was closed: the link no longer works. */ closed: boolean };

/**
 * Everything the project page renders, as plain data (nothing here is sent to the customer).
 * `job.domain` is the linked domain `{ id, name }`, or null.
 */
export function loadJobPage(db: Db, id: string, baseUrl: string, now: Date = new Date(), locale: Locale = "it") {
  const person = tFor(storedMessages, locale);
  const row = db
    .select({ job, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, id))
    .get();
  if (!row) return null;
  const j = row.job;
  const users = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((u) => [u.id, u.name]));
  const nameOf = (uid: string | null) =>
    uid === CUSTOMER_ACTOR ? person("person.customer") : uid ? (users.get(uid) ?? person("person.removedUser")) : "";

  const domain = j.domainId
    ? (db.select({ id: domainName.id, name: domainName.name }).from(domainName).where(eq(domainName.id, j.domainId)).get() ?? null)
    : null;

  const linkedConds = [eq(job.linkedJobId, id)];
  if (j.linkedJobId) linkedConds.push(eq(job.id, j.linkedJobId));
  const linkedRows = db
    .select({ id: job.id, code: job.code, title: job.title, status: job.status, createdAt: job.createdAt })
    .from(job)
    .where(or(...linkedConds))
    .orderBy(asc(job.createdAt))
    .all();
  const catalogs = loadJobCatalogs(db, [id, ...linkedRows.map((l) => l.id)], locale);
  const linked: LinkedJob[] = linkedRows.map((l) => ({ ...l, categories: catalogs.get(l.id)?.categories ?? [] }));
  const { categories, services } = catalogs.get(id)!;

  const assignees = db
    .select({ id: user.id, name: user.name })
    .from(jobAssignee)
    .innerJoin(user, eq(user.id, jobAssignee.userId))
    .where(eq(jobAssignee.jobId, id))
    .orderBy(asc(user.name))
    .all();

  const events = db
    .select()
    .from(statusEvent)
    .where(eq(statusEvent.jobId, id))
    .orderBy(desc(statusEvent.at), desc(sql`rowid`)) // rowid: insertion order for equal timestamps
    .all();
  const quoteVersionOf = new Map<string, number>();
  events
    .filter((e) => e.to === "proposta_inviata")
    .reverse()
    .forEach((e, i) => quoteVersionOf.set(e.id, i + 1));
  const quoteLinks = listJobQuoteLinks(db, id, baseUrl);
  const notes = db.select().from(note).where(eq(note.jobId, id)).orderBy(desc(note.createdAt)).all();
  const latestEventId = events[0]?.id;
  const timeline: TimelineItem[] = [
    ...notes.map((n) => ({ kind: "note" as const, id: n.id, at: n.createdAt, author: nameOf(n.authorId), body: n.body })),
    ...events.map((e) => ({
      kind: "status" as const,
      id: e.id,
      at: e.at,
      from: e.from,
      to: e.to,
      by: e.byCustomer ? person("person.customer") : nameOf(e.byUserId),
      emailStatus: e.emailStatus,
      whatsappClickedAt: e.whatsappClickedAt,
      ...(e.id === latestEventId && e.to === j.status ? { whatsappUrl: statusWhatsAppUrl(db, id, e.to, baseUrl) } : {}),
      ...(quoteVersionOf.has(e.id) ? { quoteVersion: quoteVersionOf.get(e.id) } : {}),
    })),
    ...quoteLinks.flatMap((l) =>
      l.firstOpenedAt ? [{ kind: "quote_open" as const, id: `quote-open-${l.token}`, at: l.firstOpenedAt, version: l.version }] : [],
    ),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const photos = listAttachments(db, id, "foto").map((a) => ({ id: a.id, createdAt: a.createdAt }));
  const settings = getSettings(db);
  const emailEnabled = Object.fromEntries(
    Object.entries(settings.templates).map(([k, t]) => [k, t.emailEnabled]),
  ) as Record<Status, boolean>;

  const answer = j.quoteResponse && j.quoteResponse.version === j.quoteVersion ? j.quoteResponse : null;
  const quote: JobQuote | null =
    j.quoteVersion > 0 && j.quoteAmountCents != null
      ? {
          amountCents: j.quoteAmountCents,
          description: j.quoteDescription ?? "",
          version: j.quoteVersion,
          sentAt: j.quoteSentAt,
          pending: j.status === "proposta_inviata" && !answer,
          response: answer
            ? {
                decision: answer.decision,
                channel: answer.channel ?? "link",
                at: new Date(answer.at),
                name: answer.name ?? null,
                ip: answer.ip ?? null,
                recordedBy: answer.byUserId ? nameOf(answer.byUserId) : null,
                afterExpiry: !!answer.afterExpiry,
              }
            : null,
          validUntil: j.quoteSentAt ? quoteValidUntil(j.quoteSentAt, getSettings(db).quote.validityDays) : null,
          link: quoteLinks.find((l) => l.version === j.quoteVersion) ?? null,
          olderLinks: quoteLinks.filter((l) => l.version !== j.quoteVersion).map((l) => ({ ...l, views: [] })),
        }
      : null;

  const sig = j.signature;
  const signature: JobSignatureView | null = sig
    ? {
        mode: sig.mode,
        name: sig.name ?? null,
        signedAt: new Date(sig.signedAt),
        imageId: signatureAttachment(db, id, sig.attachmentId, "firma")?.id ?? null,
        scan: signatureAttachment(db, id, sig.scanAttachmentId, "scansione_firma"),
        ip: sig.ip ?? null,
        recordedBy: sig.byUserId ? nameOf(sig.byUserId) : null,
      }
    : null;
  const signLink: JobSignLink | null =
    j.signToken && j.signTokenExpiresAt
      ? {
          url: `${baseUrl.replace(/\/+$/, "")}/firma/${j.signToken}`,
          expiresAt: j.signTokenExpiresAt,
          // a link on a closed job no longer works (server/signature.ts resolveToken)
          expired: j.signTokenExpiresAt.getTime() < now.getTime() || isTerminal(j.status),
          closed: isTerminal(j.status),
        }
      : null;

  // the signature (with its data URL, up to 300 KB) travels only as `signature`
  const { publicToken, signToken, signTokenExpiresAt, quoteResponse, signature: rawSignature, ...safeJob } = j;
  void quoteResponse; // exposed only through `quote`
  void publicToken;
  void signToken;
  void signTokenExpiresAt;
  void rawSignature;
  return {
    /** `categories` / `services`: the project's own (archived ones included). */
    job: { ...safeJob, domain, categories, services },
    customer: row.customer,
    linked,
    assignees,
    createdBy: nameOf(j.createdById),
    timeline,
    photos,
    emailEnabled,
    staleDays: settings.staleDays,
    /** The quote send dialog starts with the PDF attached (Impostazioni › Preventivi). */
    attachPdfByDefault: settings.quote.attachPdfByDefault,
    /** VAT rate % of the quote settings: the send dialog and the card show the gross amount. */
    vatRate: settings.quote.vatRate,
    quote,
    signature,
    signLink,
    /** Calendar events of the job ("Appuntamenti" card). */
    events: listJobEvents(db, id, locale),
    /** Active users, for the event dialog's and the task form's "Per chi". */
    users: listUsers(db),
    /** "Attività" card: open tasks by due date, then the completed ones. */
    tasks: listJobTasks(db, id),
  };
}

export type JobPageData = NonNullable<ReturnType<typeof loadJobPage>>;
