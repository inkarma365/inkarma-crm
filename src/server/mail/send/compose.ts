/**
 * Builds the MIME message of an outgoing email (docs/posta/DESIGN.md «Invio») with nodemailer's
 * `MailComposer`. The same bytes go to the SMTP server and to the Sent folder; Bcc is only in the
 * envelope, never in the headers.
 */
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import MailComposer from "nodemailer/lib/mail-composer";
import { domainOf, formatMailAddress, formatMailAddressList } from "@/domain/mail/addresses";
import { quoteForReply, renderOutgoing, type QuotedOriginal } from "@/domain/mail/outgoing";
import { normalizeMessageId } from "@/domain/mail/thread";
import type { Address, DraftKind } from "@/domain/mail/types";
import type { OutgoingMail } from "./smtp";

export const MAX_REFERENCES = 20;

export function newMessageId(accountEmail: string): string {
  return `<${randomUUID()}@${domainOf(accountEmail) || "localhost"}>`;
}

const REPLY_PREFIXES = /^\s*(?:(?:re|r|rif|aw)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*)+/i;
const FORWARD_PREFIXES = /^\s*(?:(?:i|fwd|fw|wg)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*)+/i;

/** «Re: » once, whatever the original already carries. */
export function replySubject(subject: string): string {
  return `Re: ${subject.replace(REPLY_PREFIXES, "").trim()}`.trim();
}

/** «I: » once. */
export function forwardSubject(subject: string): string {
  return `I: ${subject.replace(FORWARD_PREFIXES, "").trim()}`.trim();
}

/** `In-Reply-To` and `References`: the original's chain plus its own id, root kept, at most 20. */
export function replyHeaders(original: { messageId: string | null; references: readonly string[] }): {
  inReplyTo?: string;
  references: string[];
} {
  const id = normalizeMessageId(original.messageId);
  const chain = [...new Set([...original.references, ...(id ? [id] : [])].map(normalizeMessageId))].filter(
    (v): v is string => v !== null,
  );
  const references = chain.length > MAX_REFERENCES ? [chain[0], ...chain.slice(1 - MAX_REFERENCES)] : chain;
  return { ...(id ? { inReplyTo: id } : {}), references };
}

export type ComposeAttachment = {
  filename: string;
  mime: string;
  size: number;
  content: Buffer | Readable;
  /** Content-ID of an inline image (`<img src="cid:…">` in the HTML); the part is then sent inline. */
  cid?: string;
};

export type ComposeInput = {
  from: Address;
  to: readonly Address[];
  cc?: readonly Address[];
  bcc?: readonly Address[];
  subject: string;
  text: string;
  html?: string;
  messageId: string;
  date: Date;
  inReplyTo?: string;
  references?: string[];
  attachments?: ComposeAttachment[];
  /** Extra headers (e.g. `Auto-Submitted` of automatic emails). Default: none. */
  headers?: Record<string, string>;
};

export async function composeMail(input: ComposeInput): Promise<OutgoingMail> {
  const { cc = [], bcc = [], attachments = [], references = [] } = input;
  const node = (a: Address) => ({ name: a.name, address: a.address });
  const composer = new MailComposer({
    from: node(input.from),
    to: input.to.map(node),
    cc: cc.map(node),
    bcc: bcc.map(node),
    subject: input.subject,
    messageId: input.messageId,
    date: input.date,
    ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
    ...(references.length ? { references: references.join(" ") } : {}),
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
    ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
    attachments: attachments.map((a) => ({
      filename: a.filename,
      contentType: a.mime,
      content: a.content,
      ...(a.cid ? { cid: a.cid, contentDisposition: "inline" as const } : {}),
    })),
    // contents are always passed in: nodemailer must never open a file or an URL by itself
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const message = composer.compile();
  const raw = await new Promise<Buffer>((resolve, reject) => {
    message.build((error, built) => (error ? reject(error) : resolve(built)));
  });
  const recipients = [...new Set([...input.to, ...cc, ...bcc].map((a) => a.address))];
  return {
    raw,
    envelope: { from: input.from.address, to: recipients },
    messageId: input.messageId,
    summary: {
      from: formatMailAddress(input.from),
      to: formatMailAddressList(input.to),
      ...(cc.length ? { cc: formatMailAddressList(cc) } : {}),
      ...(bcc.length ? { bcc: formatMailAddressList(bcc) } : {}),
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
      ...(references.length ? { references } : {}),
      ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
      attachments: attachments.map((a) => ({ filename: a.filename, size: a.size })),
    },
  };
}

export type ComposeOriginal = QuotedOriginal & { messageId: string | null; references: readonly string[] };

/** A draft of a mailbox: body + signature + quoted original, threading headers for replies. */
export function composeDraft(input: {
  account: { email: string; displayName: string; signature: string };
  draft: { kind: DraftKind; to: Address[]; cc: Address[]; bcc: Address[]; subject: string; body: string };
  original: ComposeOriginal | null;
  attachments: ComposeAttachment[];
  messageId: string;
  date: Date;
}): Promise<OutgoingMail> {
  const { account, draft, original } = input;
  const quote = original && draft.kind !== "nuova" ? quoteForReply(original) : "";
  const { text, html } = renderOutgoing(draft.body, account.signature, quote);
  const threading = original && (draft.kind === "risposta" || draft.kind === "risposta_tutti") ? replyHeaders(original) : null;
  return composeMail({
    from: { name: account.displayName, address: account.email },
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    text,
    html,
    messageId: input.messageId,
    date: input.date,
    inReplyTo: threading?.inReplyTo,
    references: threading?.references,
    attachments: input.attachments,
  });
}
