/**
 * `SmtpPort`: sends an already built message through a mailbox's SMTP server (docs/posta/DESIGN.md
 * «Porte»). With `MAIL_TRANSPORT=outbox`, one JSON file per message in `outboxDir()` instead.
 * Errors that leave this file are `SmtpError`: an Italian sentence with no host, user or password.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import type { AccountCredentials } from "@/server/mail/accounts";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref, renderRef, type MessageRef } from "@/i18n/ref";
import { UserError } from "@/server/errors";
import { outboxDir, SMTP_TIMEOUTS } from "@/server/mailer";

export type OutgoingMail = {
  /** The full MIME message (nodemailer MailComposer); the same bytes go to the Sent folder. */
  raw: Buffer;
  /** SMTP envelope: bare addresses, `to` includes Cc and Bcc. */
  envelope: { from: string; to: string[] };
  /** `<…>`, the one written in `raw`. */
  messageId: string;
  /** Readable copy of the headers and body, for the outbox file. */
  summary: {
    from: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    text: string;
    html?: string;
    inReplyTo?: string;
    references?: string[];
    /** Extra headers given to `composeMail` (automatic emails); absent for normal mail. */
    headers?: Record<string, string>;
    attachments: { filename: string; size: number }[];
  };
};

export type SmtpResult = { messageId: string; accepted: string[]; rejected: string[] };

export type SmtpPort = {
  send(account: AccountCredentials, mail: OutgoingMail): Promise<SmtpResult>;
};

export class SmtpError extends UserError {
  constructor(message: string, reference?: MessageRef) {
    super(message, reference);
    this.name = "SmtpError";
  }
}

type NodemailerFailure = { code?: unknown; command?: unknown; responseCode?: unknown; message?: unknown };

/** The sentence for the user, as a reference. Never includes the server's own text (it can carry hosts or the login). */
export function smtpErrorRef(error: unknown): MessageRef {
  const e = (error ?? {}) as NodemailerFailure;
  const code = typeof e.code === "string" ? e.code : "";
  const status = typeof e.responseCode === "number" ? e.responseCode : 0;
  const text = typeof e.message === "string" ? e.message : "";
  if (code === "EAUTH" || status === 535) return ref(mailErrors, "smtp.authRejected");
  if (/certificate|self[- ]signed|altnames|CERT_/i.test(`${code} ${text}`)) return ref(mailErrors, "smtp.certificate");
  if (code === "ETLS") return ref(mailErrors, "smtp.noTls");
  if (e.command === "DATA" && !status && (code === "ETIMEDOUT" || code === "ECONNECTION" || code === "ESOCKET")) {
    return ref(mailErrors, "smtp.interrupted");
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ENOTFOUND"].includes(code)) {
    return ref(mailErrors, "smtp.unreachable");
  }
  if (code === "EENVELOPE") {
    return status ? ref(mailErrors, "smtp.envelopeCode", { code: status }) : ref(mailErrors, "smtp.envelope");
  }
  if (status === 552 || status === 523) return ref(mailErrors, "smtp.tooLarge");
  return status ? ref(mailErrors, "smtp.rejectedCode", { code: status }) : ref(mailErrors, "smtp.rejected");
}

/** The same sentence in Italian (stored diagnostics, tests). */
export function smtpErrorMessage(error: unknown): string {
  return renderRef(smtpErrorRef(error), "it");
}

export function smtpOptionsFor(account: AccountCredentials) {
  const implicitTls = account.smtpSecurity === "tls";
  return {
    host: account.smtpHost,
    port: account.smtpPort,
    secure: implicitTls,
    // STARTTLS is required: a stripped upgrade fails instead of sending the password in clear
    requireTLS: !implicitTls,
    auth: { user: account.username, pass: account.password },
    ...SMTP_TIMEOUTS,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

type Transport = {
  sendMail(options: { envelope: OutgoingMail["envelope"]; raw: Buffer }): Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
  verify(): Promise<unknown>;
  close(): void;
};
export type TransportFactory = (options: ReturnType<typeof smtpOptionsFor>) => Transport;

const createTransport: TransportFactory = (options) => nodemailer.createTransport(options) as unknown as Transport;

const asAddresses = (list: unknown[] | undefined) =>
  (list ?? []).map((a) => (typeof a === "string" ? a : String((a as { address?: string }).address ?? "")));

export function nodemailerSmtp(factory: TransportFactory = createTransport): SmtpPort {
  return {
    async send(account, mail) {
      const transport = factory(smtpOptionsFor(account));
      try {
        const info = await transport.sendMail({ envelope: mail.envelope, raw: mail.raw });
        return { messageId: mail.messageId, accepted: asAddresses(info.accepted), rejected: asAddresses(info.rejected) };
      } catch (e) {
        console.error(`[mail:smtp] account ${account.id}: ${String((e as NodemailerFailure).code ?? "error")}`);
        throw new SmtpError(smtpErrorMessage(e), smtpErrorRef(e));
      } finally {
        transport.close();
      }
    },
  };
}

/** Test transport: `<dir>/<epoch-ms>-<rand>.json`, the shape of `outboxMailer` plus the threading fields. */
export function outboxSmtp(dir: string = outboxDir()): SmtpPort {
  return {
    async send(account, mail) {
      mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
      const now = new Date();
      const s = mail.summary;
      const record = {
        date: now.toISOString(),
        from: s.from,
        to: s.to,
        ...(s.cc ? { cc: s.cc } : {}),
        ...(s.bcc ? { bcc: s.bcc } : {}),
        subject: s.subject,
        text: s.text,
        ...(s.html ? { html: s.html } : {}),
        attachments: s.attachments,
        ...(s.inReplyTo ? { inReplyTo: s.inReplyTo } : {}),
        ...(s.references ? { references: s.references } : {}),
        ...(s.headers ? { headers: s.headers } : {}),
        messageId: mail.messageId,
        accountId: account.id,
      };
      const file = path.join(/*turbopackIgnore: true*/ dir, `${now.getTime()}-${randomUUID().slice(0, 8)}.json`);
      writeFileSync(/*turbopackIgnore: true*/ file, JSON.stringify(record, null, 2));
      return { messageId: mail.messageId, accepted: mail.envelope.to, rejected: [] };
    },
  };
}

export function getSmtpPort(env: Record<string, string | undefined> = process.env): SmtpPort {
  return env.MAIL_TRANSPORT === "outbox" ? outboxSmtp() : nodemailerSmtp();
}

/** «Prova connessione»: connects and logs in without sending. Throws `SmtpError`. */
export async function testSmtpConnection(
  account: AccountCredentials,
  env: Record<string, string | undefined> = process.env,
  factory: TransportFactory = createTransport,
): Promise<void> {
  if (env.MAIL_TRANSPORT === "outbox") return;
  const transport = factory(smtpOptionsFor(account));
  try {
    await transport.verify();
  } catch (e) {
    throw new SmtpError(smtpErrorMessage(e), smtpErrorRef(e));
  } finally {
    transport.close();
  }
}
