import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import type { Mailer } from "./deps";

/** `${DATA_DIR}/outbox`: the test "SMTP" (one JSON file per message). */
export function outboxDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data", "outbox");
}

function mailFrom(): string {
  return process.env.MAIL_FROM || process.env.SMTP_USER || "inKarma <noreply@localhost>";
}

const addresses = (list: string) => list.split(",").map((a) => a.trim()).filter(Boolean);

/** nodemailer reports recipients as strings or `{ address }` objects. */
const addressList = (list: (string | { address: string })[] | undefined) =>
  (list ?? []).map((a) => (typeof a === "string" ? a : a.address));

/**
 * Writes each message to `<dir>/<epoch-ms>-<rand>.json` (attachments as name + size, plus the cid of inline images).
 * Used in tests/e2e and whenever SMTP is not configured.
 */
export function outboxMailer(dir: string = outboxDir()): Mailer {
  return {
    transport: "outbox",
    async send(msg) {
      mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
      const now = new Date();
      const record = {
        date: now.toISOString(),
        from: mailFrom(),
        to: msg.to,
        ...(msg.bcc ? { bcc: msg.bcc } : {}),
        subject: msg.subject,
        text: msg.text,
        ...(msg.html ? { html: msg.html } : {}),
        attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, size: a.content.length, ...(a.cid ? { cid: a.cid } : {}) })),
      };
      const file = path.join(/*turbopackIgnore: true*/ dir, `${now.getTime()}-${randomUUID().slice(0, 8)}.json`);
      writeFileSync(/*turbopackIgnore: true*/ file, JSON.stringify(record, null, 2));
      const accepted = [msg.to, msg.bcc ?? ""].flatMap(addresses);
      return { messageId: null, accepted, rejected: [], transport: "outbox", logId: null };
    },
  };
}

export type SmtpTimeouts = { connectionTimeout: number; greetingTimeout: number; socketTimeout: number; dnsTimeout: number };

/**
 * Bounded waits (nodemailer defaults are 2 min / 30 s / 10 min): a slow or unreachable SMTP
 * server must not keep the status dialog spinning. The send fails and emailStatus is "errore".
 * These also keep a live send far below EMAIL_LOG_STUCK_MS (1 h), after which the email register
 * calls an `in_invio` row interrupted: raise them only keeping that margin.
 */
export const SMTP_TIMEOUTS: SmtpTimeouts = {
  connectionTimeout: 15_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
  dnsTimeout: 10_000,
};

export type SmtpOptions = {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  timeouts?: Partial<SmtpTimeouts>;
};

/**
 * nodemailer transport options: implicit TLS on 465; on any other port (587) STARTTLS is required,
 * so a stripped or missing STARTTLS fails the send instead of authenticating and sending in clear.
 */
export function smtpTransportOptions(o: SmtpOptions) {
  const implicitTls = o.port === 465;
  return {
    host: o.host,
    port: o.port,
    secure: implicitTls,
    requireTLS: !implicitTls,
    auth: o.user ? { user: o.user, pass: o.pass ?? "" } : undefined,
    ...SMTP_TIMEOUTS,
    ...o.timeouts,
  };
}

export function smtpMailer(o: SmtpOptions): Mailer {
  const transporter = nodemailer.createTransport(smtpTransportOptions(o));
  return {
    transport: "smtp",
    async send(msg) {
      const info = await transporter.sendMail({
        from: o.from,
        to: msg.to,
        bcc: msg.bcc,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        attachments: msg.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          ...(a.cid ? { cid: a.cid } : {}),
          ...(a.contentType ? { contentType: a.contentType } : {}),
          ...(a.contentDisposition ? { contentDisposition: a.contentDisposition } : {}),
        })),
      });
      return {
        messageId: info.messageId ?? null,
        accepted: addressList(info.accepted),
        rejected: addressList(info.rejected),
        transport: "smtp",
        logId: null,
      };
    },
  };
}

export const SMTP_MISSING = "Email non configurata sul server (manca SMTP_HOST): avvisa il cliente in altro modo";

/** Production without SMTP: every send fails, so the timeline says "errore" instead of a false "inviata". */
function unconfiguredMailer(): Mailer {
  return {
    transport: "smtp",
    async send() {
      throw new Error(SMTP_MISSING);
    },
  };
}

/**
 * Mailer for an environment:
 * - `MAIL_TRANSPORT=outbox` → outbox (tests, e2e, local);
 * - otherwise SMTP when `SMTP_HOST` is set;
 * - no `SMTP_HOST`: warning in the log, then outbox in development, a failing mailer in production.
 */
export function mailerFromEnv(env: Record<string, string | undefined>): Mailer {
  const host = env.SMTP_HOST;
  if (env.MAIL_TRANSPORT === "outbox") return outboxMailer();
  if (!host) {
    const prod = env.NODE_ENV === "production";
    console.warn(
      prod
        ? "[mailer] SMTP_HOST non configurato: le email ai clienti NON vengono inviate (stato email: errore)"
        : `[mailer] SMTP_HOST non configurato: le email vengono scritte in ${outboxDir()}`,
    );
    return prod ? unconfiguredMailer() : outboxMailer();
  }
  return smtpMailer({
    host,
    port: Number(env.SMTP_PORT) || 587,
    user: env.SMTP_USER || undefined,
    pass: env.SMTP_PASS || undefined,
    from: env.MAIL_FROM || env.SMTP_USER || "inKarma <noreply@localhost>",
  });
}

const g = globalThis as { __crmMailer?: Mailer };

/** Process-wide mailer from `process.env` (see `mailerFromEnv`). */
export function getMailer(): Mailer {
  g.__crmMailer ??= mailerFromEnv(process.env);
  return g.__crmMailer;
}
