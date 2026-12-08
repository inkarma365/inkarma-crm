import { randomUUID } from "node:crypto";
import { domainToASCII } from "node:url";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, emailLog, job, service, user } from "@/db/schema";
import {
  EMAIL_LOG_BODY_RETENTION_DAYS,
  EMAIL_LOG_ERROR_MAX,
  EMAIL_LOG_HTML_MAX,
  EMAIL_LOG_KINDS,
  EMAIL_LOG_RETENTION_DAYS,
  EMAIL_LOG_STUCK_MS,
  EMAIL_LOG_TEXT_MAX,
  type EmailLogKind,
  type EmailOutcome,
} from "@/domain/email-log";
import { addDaysKey, isDateKey, romeToUtc } from "@/domain/rome-time";
import type { Mailer, MailMessage, SendResult } from "@/server/deps";
import { brandWithLogo, LOGO_CID } from "@/server/email/brand";
import { logoAttachments } from "@/server/email/send";
import { UserError } from "@/server/errors";
import { getSettings } from "@/server/settings";

/**
 * The register of the automatic emails of the CRM: a decorator around `Mailer.send`, the one point
 * every transactional email goes through, plus the queries of the «Email inviate» page.
 * The register records attempts; it never blocks or changes a send.
 */

export type EmailLogRow = typeof emailLog.$inferSelect;

export const EMAIL_INTERRUPTED = "Invio interrotto: non si sa se l'email è partita";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The error message without credentials, on one line, at most 1000 characters. */
export function cleanError(e: unknown, secrets: (string | undefined)[] = [process.env.SMTP_PASS, process.env.SMTP_USER]): string {
  let s = e instanceof Error ? e.message : String(e);
  for (const secret of secrets) if (secret && secret.length >= 4) s = s.split(secret).join("***");
  s = s
    .replace(/\bAUTH\s+(PLAIN|LOGIN|CRAM-MD5|XOAUTH2)\s+\S+/gi, "AUTH $1 ***")
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//***@")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, EMAIL_LOG_ERROR_MAX);
}

const bare = (address: string) => {
  const a = (/<([^>]*)>/.exec(address)?.[1] ?? address).trim().toLowerCase();
  const at = a.lastIndexOf("@");
  return at < 0 ? a : `${a.slice(0, at)}@${domainToASCII(a.slice(at + 1)) || a.slice(at + 1)}`;
};

/**
 * True when the email did not reach who it was written for: the server refused one of the `to`
 * recipients (even if it took the hidden copy), or it refused everybody. A refused Bcc is not one.
 */
export function recipientRefused(to: string, result: Pick<SendResult, "accepted" | "rejected">): boolean {
  if (!result.rejected.length) return false;
  if (!result.accepted.length) return true;
  const wanted = new Set(to.split(",").map(bare).filter(Boolean));
  return result.rejected.some((r) => wanted.has(bare(r)));
}

const filesOf = (msg: MailMessage) => (msg.attachments ?? []).filter((a) => !a.cid);

function rowFor(id: string, msg: MailMessage, transport: EmailLogRow["transport"], at: Date): typeof emailLog.$inferInsert {
  const { meta } = msg;
  return {
    id,
    kind: meta.kind,
    to: msg.to,
    bcc: msg.bcc ?? null,
    subject: msg.subject,
    text: msg.text.slice(0, EMAIL_LOG_TEXT_MAX),
    html: msg.html?.slice(0, EMAIL_LOG_HTML_MAX) ?? null,
    truncated: msg.text.length > EMAIL_LOG_TEXT_MAX || (msg.html?.length ?? 0) > EMAIL_LOG_HTML_MAX,
    // inline images (the logo, by CID) are part of the body, not attachments: they never block «Reinvia»
    attachments: filesOf(msg).length ? filesOf(msg).map((a) => ({ filename: a.filename, size: a.content.length })) : null,
    status: "in_invio",
    transport,
    customerId: meta.customerId ?? null,
    jobId: meta.jobId ?? null,
    serviceId: meta.serviceId ?? null,
    ref: meta.ref ?? null,
    resendOfId: meta.resendOfId ?? null,
    byUserId: meta.byUserId ?? null,
    createdAt: at,
  };
}

/**
 * Every send gets a row: `in_invio` before, then `inviata` or `errore`. A failing database only
 * logs to the console (`logId: null`): the email goes out anyway. The mailer's own exception is
 * thrown again untouched, so callers keep their behaviour (retries, status «errore»…).
 */
export function withEmailLog(inner: Mailer, db: Db | (() => Db), now: () => Date): Mailer {
  const database = typeof db === "function" ? db : () => db;

  const record = (id: string | null, values: Partial<typeof emailLog.$inferInsert>) => {
    if (!id) return;
    try {
      database().update(emailLog).set(values).where(eq(emailLog.id, id)).run();
    } catch (e) {
      console.error("[email-log] esito non registrato", cleanError(e));
    }
  };

  return {
    transport: inner.transport,
    async send(msg) {
      let id: string | null = randomUUID();
      try {
        database().insert(emailLog).values(rowFor(id, msg, inner.transport ?? "smtp", now())).run();
      } catch (e) {
        console.error("[email-log] email non registrata, invio comunque", cleanError(e));
        id = null;
      }

      let result: SendResult;
      try {
        result = await inner.send(msg);
      } catch (e) {
        record(id, { status: "errore", error: cleanError(e) });
        throw e;
      }

      // by id only: a row the sweep already called `sconosciuto` gets the real outcome
      const refused = recipientRefused(msg.to, result);
      record(id, {
        status: refused ? "errore" : "inviata",
        error: refused ? cleanError(`rifiutata dal server: ${result.rejected.join(", ")}`) : null,
        sentAt: refused ? null : now(),
        messageId: result.messageId,
        accepted: result.accepted,
        rejected: result.rejected,
        transport: result.transport,
      });
      return { ...result, logId: id };
    },
  };
}

/**
 * Daily maintenance: interrupted sends become `sconosciuto`, bodies older than 90 days are
 * emptied, rows older than a year are deleted.
 */
export function sweepEmailLog(db: Db, now: Date): { unknown: number; emptied: number; deleted: number } {
  const unknown = Number(
    db.update(emailLog)
      .set({ status: "sconosciuto", error: EMAIL_INTERRUPTED })
      .where(and(eq(emailLog.status, "in_invio"), lt(emailLog.createdAt, new Date(now.getTime() - EMAIL_LOG_STUCK_MS))))
      .run().changes,
  );
  const deleted = Number(
    db.delete(emailLog)
      .where(lt(emailLog.createdAt, new Date(now.getTime() - EMAIL_LOG_RETENTION_DAYS * DAY_MS)))
      .run().changes,
  );
  const emptied = Number(
    db.update(emailLog)
      .set({ text: null, html: null })
      .where(and(
        lt(emailLog.createdAt, new Date(now.getTime() - EMAIL_LOG_BODY_RETENTION_DAYS * DAY_MS)),
        or(isNotNull(emailLog.text), isNotNull(emailLog.html)),
      ))
      .run().changes,
  );
  return { unknown, emptied, deleted };
}

// ── The «Email inviate» page ─────────────────────────────────────────────────────────────────

export const EMAIL_PAGE_SIZE = 100;
const OUTCOMES: readonly EmailOutcome[] = ["inviata", "errore", "sconosciuta", "outbox", "in_invio"];

export type EmailCursor = { at: number; id: string };
export type EmailFilter = {
  stato?: EmailOutcome;
  tipo?: EmailLogKind;
  /** Part of a recipient or of the subject. */
  q?: string;
  cliente?: string;
  /** Rome days, inclusive. */
  dal?: string;
  al?: string;
  prima?: EmailCursor;
};

export const encodeCursor = (c: EmailCursor) => `${c.at}_${c.id}`;

/** The filters in the URL; anything invalid is ignored. */
export function parseEmailFilter(params: Record<string, string | string[] | undefined>): EmailFilter {
  const one = (k: string) => {
    const v = params[k];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;
  };
  const day = (k: string) => {
    const v = one(k);
    return v && isDateKey(v) ? v : undefined;
  };
  const stato = one("stato");
  const tipo = one("tipo");
  const cursor = /^(\d{1,15})_([\w-]{1,100})$/.exec(one("prima") ?? "");
  return {
    stato: OUTCOMES.find((o) => o === stato),
    tipo: EMAIL_LOG_KINDS.find((k) => k === tipo),
    q: one("q"),
    cliente: one("cliente"),
    dal: day("dal"),
    al: day("al"),
    prima: cursor ? { at: Number(cursor[1]), id: cursor[2] } : undefined,
  };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function outcomeCondition(o: EmailOutcome): SQL {
  if (o === "inviata") return and(eq(emailLog.status, "inviata"), eq(emailLog.transport, "smtp"))!;
  if (o === "outbox") return and(eq(emailLog.status, "inviata"), eq(emailLog.transport, "outbox"))!;
  return eq(emailLog.status, o === "sconosciuta" ? "sconosciuto" : o);
}

function conditions(f: EmailFilter): SQL | undefined {
  const pattern = f.q ? `%${escapeLike(f.q)}%` : null;
  return and(
    f.stato ? outcomeCondition(f.stato) : undefined,
    f.tipo ? eq(emailLog.kind, f.tipo) : undefined,
    pattern
      ? sql`(${emailLog.to} like ${pattern} escape '\\' or ${emailLog.subject} like ${pattern} escape '\\')`
      : undefined,
    f.cliente ? eq(emailLog.customerId, f.cliente) : undefined,
    f.dal ? gte(emailLog.createdAt, romeToUtc(f.dal)) : undefined,
    f.al ? lt(emailLog.createdAt, romeToUtc(addDaysKey(f.al, 1))) : undefined,
    f.prima
      ? or(
          lt(emailLog.createdAt, new Date(f.prima.at)),
          and(eq(emailLog.createdAt, new Date(f.prima.at)), lt(emailLog.id, f.prima.id)),
        )
      : undefined,
  );
}

export const customerLabelOf = (c: { kind: string; name: string; companyName: string | null }) =>
  c.kind === "azienda" && c.companyName ? c.companyName : c.name;

const listColumns = {
  id: emailLog.id,
  kind: emailLog.kind,
  to: emailLog.to,
  subject: emailLog.subject,
  status: emailLog.status,
  transport: emailLog.transport,
  createdAt: emailLog.createdAt,
  customerId: emailLog.customerId,
};

export type EmailListRow = Pick<EmailLogRow, keyof typeof listColumns> & { customerLabel: string | null };

/** Newest first, `limit` rows; `next` is the cursor of the older page, null on the last one. */
export function listEmails(db: Db, f: EmailFilter = {}, limit: number = EMAIL_PAGE_SIZE): { rows: EmailListRow[]; next: string | null } {
  const found = db
    .select(listColumns)
    .from(emailLog)
    .where(conditions(f))
    .orderBy(desc(emailLog.createdAt), desc(emailLog.id))
    .limit(limit + 1)
    .all();
  const page = found.slice(0, limit);
  const ids = [...new Set(page.flatMap((r) => (r.customerId ? [r.customerId] : [])))];
  const labels = new Map(
    ids.length
      ? db.select().from(customer).where(inArray(customer.id, ids)).all().map((c) => [c.id, customerLabelOf(c)])
      : [],
  );
  const last = page.at(-1);
  return {
    rows: page.map((r) => ({ ...r, customerLabel: r.customerId ? (labels.get(r.customerId) ?? null) : null })),
    next: found.length > limit && last ? encodeCursor({ at: last.createdAt.getTime(), id: last.id }) : null,
  };
}

export type EmailSummary = Record<"inviata" | "errore" | "sconosciuta" | "outbox", number>;

/** Counts of the last 7 days (today and the 6 before, Rome days from `fromKey`). */
export function emailSummary(db: Db, fromKey: string): EmailSummary {
  const out: EmailSummary = { inviata: 0, errore: 0, sconosciuta: 0, outbox: 0 };
  const groups = db
    .select({ status: emailLog.status, transport: emailLog.transport, n: sql<number>`count(*)` })
    .from(emailLog)
    .where(gte(emailLog.createdAt, romeToUtc(fromKey)))
    .groupBy(emailLog.status, emailLog.transport)
    .all();
  for (const g of groups) {
    const n = Number(g.n);
    if (g.status === "errore") out.errore += n;
    else if (g.status === "sconosciuto") out.sconosciuta += n;
    else if (g.status === "inviata") out[g.transport === "outbox" ? "outbox" : "inviata"] += n;
  }
  return out;
}

// ── Detail and «Reinvia» ─────────────────────────────────────────────────────────────────────

/** Why a row cannot be sent again; null = it can. */
export type ResendBlock = "stato" | "reinviata" | "promemoria" | "allegati" | "scaduta" | "troncata";

export const RESEND_BLOCK_MESSAGES: Record<ResendBlock, string> = {
  stato: "Si possono reinviare solo le email non partite",
  reinviata: "Questa email è già stata reinviata: se anche il nuovo tentativo non è partito, reinvia quello",
  promemoria: "Questo è un promemoria di rinnovo: reinvialo dalla scheda del cliente",
  allegati: "Contiene allegati: reinvia dalla pagina del progetto",
  scaduta: "Non può essere reinviata: il testo non è più conservato",
  troncata: "Il testo salvato è incompleto: non può essere reinviata",
};

export function resendBlock(row: EmailLogRow): ResendBlock | null {
  if (row.status !== "errore" && row.status !== "sconosciuto") return "stato";
  if (row.resentAt) return "reinviata";
  // the reminder has its own claim and retries: a copy sent from here could reach the customer twice
  if (row.ref?.startsWith("renewal_reminder:")) return "promemoria";
  if (row.attachments?.length) return "allegati";
  if (row.text === null) return "scaduta";
  if (row.truncated) return "troncata";
  return null;
}

/**
 * Sends the same email again (administrators only); the new attempt is its own row. Each row can
 * be sent again once: if the new attempt fails too, it is resent from its own row.
 */
export async function resendEmail(
  db: Db,
  id: string,
  deps: { mailer: Mailer; now: () => Date },
  by: { id: string; role?: string | null },
): Promise<void> {
  if (by.role !== "admin") throw new UserError("Solo un amministratore può reinviare un'email");
  const row = db.select().from(emailLog).where(eq(emailLog.id, id)).get();
  if (!row) throw new UserError("Email non trovata");
  const block = resendBlock(row);
  if (block) throw new UserError(RESEND_BLOCK_MESSAGES[block]);
  // the claim: of two concurrent requests only one changes the row
  const claimed = Number(
    db.update(emailLog)
      .set({ resentAt: deps.now() })
      .where(and(eq(emailLog.id, id), inArray(emailLog.status, ["errore", "sconosciuto"]), isNull(emailLog.resentAt)))
      .run().changes,
  );
  if (claimed !== 1) throw new UserError(RESEND_BLOCK_MESSAGES.reinviata);

  // the register keeps no bytes: an HTML that points at the inline logo gets the current one again
  const logo = row.html?.includes(`cid:${LOGO_CID}`) ? logoAttachments(brandWithLogo(db, getSettings(db))) : [];
  let result: SendResult;
  try {
    result = await deps.mailer.send({
      ...(logo.length ? { attachments: logo } : {}),
      to: row.to,
      ...(row.bcc ? { bcc: row.bcc } : {}),
      subject: row.subject,
      text: row.text!,
      ...(row.html ? { html: row.html } : {}),
      meta: {
        kind: row.kind,
        customerId: row.customerId,
        jobId: row.jobId,
        serviceId: row.serviceId,
        ref: row.ref,
        // all resends of an email point to the first one
        resendOfId: row.resendOfId ?? row.id,
        byUserId: by.id,
      },
    });
  } catch (e) {
    console.error("[email-log] reinvio non riuscito", cleanError(e));
    throw new UserError("Reinvio non riuscito: controlla l'errore nel registro e riprova più tardi");
  }
  if (recipientRefused(row.to, result)) throw new UserError("Il server ha rifiutato il destinatario: controlla l'indirizzo");
}

export type EmailDetail = EmailLogRow & {
  customerLabel: string | null;
  jobCode: string | null;
  serviceDescription: string | null;
  byUserName: string | null;
  resendBlock: ResendBlock | null;
};

export function getEmail(db: Db, id: string): EmailDetail | null {
  const row = db.select().from(emailLog).where(eq(emailLog.id, id)).get();
  if (!row) return null;
  const c = row.customerId ? db.select().from(customer).where(eq(customer.id, row.customerId)).get() : undefined;
  const j = row.jobId ? db.select({ code: job.code }).from(job).where(eq(job.id, row.jobId)).get() : undefined;
  const s = row.serviceId
    ? db.select({ description: service.description }).from(service).where(eq(service.id, row.serviceId)).get()
    : undefined;
  const u = row.byUserId ? db.select({ name: user.name }).from(user).where(eq(user.id, row.byUserId)).get() : undefined;
  return {
    ...row,
    customerLabel: c ? customerLabelOf(c) : null,
    jobCode: j?.code ?? null,
    serviceDescription: s?.description ?? null,
    byUserName: u?.name ?? null,
    resendBlock: resendBlock(row),
  };
}
