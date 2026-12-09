/**
 * Attachments, the raw message and its headers, streamed from the IMAP server on a connection of
 * their own (nothing is stored on the CRM).
 */
import type { Readable } from "node:stream";
import type { Db } from "@/db/client";
import { normalizeSubject } from "@/domain/mail/thread";
import type { MailUser } from "./access";
import { openAccountImap, type MailDeps } from "./imap/pool";
import type { ImapPort } from "./imap/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref } from "@/i18n/ref";
import { tFor } from "@/i18n/translate";
import { MailNotFoundError, requireMessageOnServer } from "./message-access";

export const EML_MAX_BYTES = 50 * 1024 * 1024;
export const HEADERS_MAX_BYTES = 64 * 1024;
export const ATTACHMENT_NOT_FOUND = tFor(mailErrors, "it")("attachment.notFound");

export type MailDownload = { stream: Readable; filename: string; mime: string; size: number | null };

/** A name safe to suggest to the browser: no paths, control or direction-override characters. */
export function safeFilename(name: string, fallback = "allegato"): string {
  const clean = name
    .replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, "")
    .replace(/[/\\:*?"<>|]/g, "_")
    .replace(/^[.\s]+/, "")
    .trim();
  if (!clean) return fallback;
  if (clean.length <= 180) return wellFormed(clean);
  const dot = clean.lastIndexOf(".");
  const extension = dot > 0 && clean.length - dot <= 12 ? clean.slice(dot) : "";
  return wellFormed(clean.slice(0, 180 - extension.length) + extension);
}

/** Without half emoji: a cut (or a broken header) can leave a lone surrogate, and encodeURIComponent throws on it. */
function wellFormed(name: string): string {
  return name.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

/** Opens a connection, runs `start`, and closes the connection when the stream is over. */
async function streaming<T extends { stream: Readable }>(
  db: Db,
  accountId: string,
  deps: Partial<MailDeps>,
  start: (port: ImapPort) => Promise<T>,
): Promise<T> {
  const port = await openAccountImap(db, accountId, deps);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    void port.close().catch(() => {});
  };
  try {
    const result = await start(port);
    result.stream.once("end", close).once("error", close).once("close", close);
    return result;
  } catch (e) {
    close();
    throw e;
  }
}

export async function openAttachment(
  db: Db,
  user: MailUser,
  messageId: string,
  partId: string,
  deps: Partial<MailDeps> = {},
): Promise<MailDownload> {
  const { message, folder } = requireMessageOnServer(db, user, messageId);
  // only the parts listed as attachments: the route cannot be used to fetch anything else
  const meta = message.attachments.find((a) => a.partId === partId);
  if (!meta) throw new MailNotFoundError(ATTACHMENT_NOT_FOUND, ref(mailErrors, "attachment.notFound"));
  const download = await streaming(db, message.accountId, deps, (port) => port.downloadPart(folder.path, message.uid, partId));
  return {
    stream: download.stream,
    filename: safeFilename(meta.filename || download.filename || ""),
    mime: meta.mime.toLowerCase(),
    // the listed size is of the encoded part: not usable as Content-Length
    size: null,
  };
}

export async function openMessageSource(db: Db, user: MailUser, messageId: string, deps: Partial<MailDeps> = {}): Promise<MailDownload> {
  const { message, folder } = requireMessageOnServer(db, user, messageId);
  const source = await streaming(db, message.accountId, deps, (port) => port.downloadSource(folder.path, message.uid, EML_MAX_BYTES));
  return {
    stream: source.stream,
    filename: safeFilename(`${normalizeSubject(message.subject).slice(0, 80) || "messaggio"}.eml`, "messaggio.eml"),
    mime: "message/rfc822",
    size: null,
  };
}

/** The header block of the message as text («Mostra intestazioni»), at most 64 KB. */
export async function getRawHeaders(db: Db, user: MailUser, messageId: string, deps: Partial<MailDeps> = {}): Promise<string> {
  const { message, folder } = requireMessageOnServer(db, user, messageId);
  const source = await streaming(db, message.accountId, deps, (port) =>
    port.downloadSource(folder.path, message.uid, HEADERS_MAX_BYTES),
  );
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of source.stream) {
    const buffer = Buffer.from(chunk as Buffer);
    chunks.push(buffer);
    length += buffer.length;
    if (length >= HEADERS_MAX_BYTES) break;
  }
  const raw = Buffer.concat(chunks).subarray(0, HEADERS_MAX_BYTES).toString("utf8").replace(/\r\n/g, "\n");
  const end = raw.indexOf("\n\n");
  return end === -1 ? raw : raw.slice(0, end);
}
