import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobAssignee, jobDevice, note, statusEvent, user, type QuoteResponse, type SignatureMode } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { isTerminal, type Status } from "@/domain/status";
import { listAttachments } from "@/server/attachments";
import { listJobEvents } from "@/server/events";
import { listUsers } from "@/server/job-list";
import { getSettings } from "@/server/settings";
import { CUSTOMER_ACTOR, signatureAttachment } from "@/server/signature";
import { statusWhatsAppUrl, type EmailStatus } from "@/server/status";
import { listJobTasks } from "@/server/tasks";


export type LinkedJob = { id: string; code: string; workspace: Workspace; status: Status; createdAt: Date };

export type TimelineItem =
  | { kind: "note"; id: string; at: Date; author: string; body: string }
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
       * Events to preventivo_inviato: the quote version they sent (1, 2, …). Every such event comes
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
  /** Status preventivo_inviato and no answer for this version yet. */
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
  } | null;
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
 * Everything the job page renders, as plain data. The RD secret is reduced to `hasSecret`;
 * nothing here is sent to the customer.
 */
export function loadJobPage(db: Db, id: string, baseUrl: string, now: Date = new Date()) {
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
    uid === CUSTOMER_ACTOR ? "Cliente" : uid ? (users.get(uid) ?? "Utente rimosso") : "";

  const devices = db
    .select({
      id: device.id,
      type: device.type,
      brand: device.brand,
      model: device.model,
      capacity: device.capacity,
      serial: device.serial,
      serialGenerated: device.serialGenerated,
      printedSerial: device.printedSerial,
      position: jobDevice.position,
    })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, id))
    .orderBy(asc(jobDevice.position))
    .all();
  const deviceIds = devices.map((d) => d.id);
  const history = deviceIds.length
    ? db
        .select({ deviceId: jobDevice.deviceId, id: job.id, code: job.code, status: job.status, createdAt: job.createdAt })
        .from(jobDevice)
        .innerJoin(job, eq(job.id, jobDevice.jobId))
        .where(and(inArray(jobDevice.deviceId, deviceIds), ne(job.id, id)))
        .orderBy(desc(job.createdAt))
        .all()
    : [];

  const linkedConds = [eq(job.linkedJobId, id)];
  if (j.linkedJobId) linkedConds.push(eq(job.id, j.linkedJobId));
  const linked: LinkedJob[] = db
    .select({ id: job.id, code: job.code, workspace: job.workspace, status: job.status, createdAt: job.createdAt })
    .from(job)
    .where(or(...linkedConds))
    .orderBy(asc(job.createdAt))
    .all();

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
    .filter((e) => e.to === "preventivo_inviato")
    .reverse()
    .forEach((e, i) => quoteVersionOf.set(e.id, i + 1));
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
      by: e.byCustomer ? "Cliente" : nameOf(e.byUserId),
      emailStatus: e.emailStatus,
      whatsappClickedAt: e.whatsappClickedAt,
      ...(e.id === latestEventId && e.to === j.status ? { whatsappUrl: statusWhatsAppUrl(db, id, e.to, baseUrl) } : {}),
      ...(quoteVersionOf.has(e.id) ? { quoteVersion: quoteVersionOf.get(e.id) } : {}),
    })),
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
          pending: j.status === "preventivo_inviato" && !answer,
          response: answer
            ? {
                decision: answer.decision,
                channel: answer.channel ?? "link",
                at: new Date(answer.at),
                name: answer.name ?? null,
                ip: answer.ip ?? null,
                recordedBy: answer.byUserId ? nameOf(answer.byUserId) : null,
              }
            : null,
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
  const { secretEnc, publicToken, signToken, signTokenExpiresAt, quoteResponse, signature: rawSignature, ...safeJob } = j;
  void quoteResponse; // exposed only through `quote`
  void publicToken;
  void signToken;
  void signTokenExpiresAt;
  void rawSignature;
  return {
    job: { ...safeJob, hasSecret: !!secretEnc },
    customer: row.customer,
    devices: devices.map((d) => ({ ...d, otherJobs: history.filter((h) => h.deviceId === d.id) })),
    linked,
    assignees,
    createdBy: nameOf(j.createdById),
    timeline,
    photos,
    emailEnabled,
    staleDays: settings.staleDays,
    quote,
    signature,
    signLink,
    /** Calendar events of the job ("Appuntamenti" card). */
    events: listJobEvents(db, id),
    /** Active users, for the event dialog's and the task form's "Per chi". */
    users: listUsers(db),
    /** "Attività" card: open tasks by due date, then the completed ones. */
    tasks: listJobTasks(db, id),
  };
}

export type JobPageData = NonNullable<ReturnType<typeof loadJobPage>>;
