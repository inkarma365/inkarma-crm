/**
 * `ImapPort`: what the CRM needs from an IMAP server (docs/posta/DESIGN.md «Porte»). Two
 * implementations: imapflow and an in-memory fake loaded from `tests/fixtures/mail/`.
 *
 * - `openImap(account)` (./index.ts) returns a port already connected and logged in; `close()` ends it.
 * - `path` is a folder path as returned by `listFolders`; every message is addressed by UID.
 * - Failures are thrown as `ImapError` (never with server text or credentials in the message).
 * - A returned stream must be consumed (or destroyed) before the next command on the same port.
 */
import type { Readable } from "node:stream";
import type { MailHeaders } from "@/domain/mail/heuristics";
import type { Address, AttachmentMeta, SpecialUse } from "@/domain/mail/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref, type MessageRef } from "@/i18n/ref";
import { UserError } from "@/server/errors";

export type ImapErrorKind = "auth" | "unreachable" | "certificate" | "altro";

// i18n: data (Italian sentences of the stored sync state; the thrown error also carries a ref, see mailsrv-errors `imap.*`)
export const IMAP_ERROR_MESSAGES: Record<ImapErrorKind, string> = {
  auth: "Password rifiutata dal server",
  unreachable: "Server IMAP non raggiungibile",
  certificate: "Certificato non valido",
  altro: "Il server IMAP ha risposto con un errore",
};

/** `message` is the Italian sentence for `syncState.error` and the interface (a `UserError`). */
export class ImapError extends UserError {
  constructor(
    readonly kind: ImapErrorKind,
    message: string = IMAP_ERROR_MESSAGES[kind],
    reference?: MessageRef,
  ) {
    super(message, reference ?? (message === IMAP_ERROR_MESSAGES[kind] ? ref(mailErrors, `imap.${kind}`) : undefined));
    this.name = "ImapError";
  }
}

export const IMAP_FLAGS = { seen: "\\Seen", flagged: "\\Flagged", answered: "\\Answered", draft: "\\Draft" } as const;

/** Header fields fetched with every message (lowercase). */
export const FETCHED_HEADERS = [
  "references",
  "list-id",
  "list-unsubscribe",
  "list-unsubscribe-post",
  "precedence",
  "auto-submitted",
  "authentication-results",
  "x-spamd-result",
  "x-rspamd-score",
  "x-spam",
] as const;

export type ImapFolderInfo = {
  path: string;
  /** Readable name of the last segment (UTF-7 decoded). */
  name: string;
  delimiter: string;
  /** From SPECIAL-USE, else guessed from common names. */
  specialUse: SpecialUse;
  /** false for `\Noselect` containers. */
  selectable: boolean;
};

export type ImapFolderStatus = {
  uidValidity: number;
  uidNext: number;
  /** bigint as a string; null without CONDSTORE. */
  highestModseq: string | null;
  total: number;
  unread: number;
};

export type ImapEnvelope = {
  /** `<…>` form (see normalizeMessageId). */
  messageId: string | null;
  inReplyTo: string | null;
  subject: string;
  date: Date | null;
  from: Address[];
  to: Address[];
  cc: Address[];
  replyTo: Address[];
};

export type ImapBodyPart = { partId: string; mime: string; size: number };

/** Summary of BODYSTRUCTURE: the readable parts and everything else. */
export type ImapBodySummary = {
  text: ImapBodyPart | null;
  html: ImapBodyPart | null;
  /** Attachments and inline images. */
  attachments: AttachmentMeta[];
};

export type ImapHeaderMessage = {
  uid: number;
  modseq: string | null;
  /** IMAP flags as the server sends them (see IMAP_FLAGS). */
  flags: string[];
  size: number;
  /** INTERNALDATE. */
  receivedAt: Date;
  envelope: ImapEnvelope;
  body: ImapBodySummary;
  /** Only `FETCHED_HEADERS`, lowercase names, one entry per occurrence, topmost first. */
  headers: MailHeaders;
};

export type ImapRange = { uids: number[] } | { fromUid: number };

export type ImapChanges = {
  /** Messages whose flags changed after `changedSince` (new ones may be included). */
  changed: { uid: number; flags: string[]; modseq: string | null }[];
  /** UIDs expunged since then (QRESYNC), or null when the server cannot tell: compare with `searchUids`. */
  vanished: number[] | null;
};

export type ImapBodyContent = {
  /** Decoded (transfer encoding and charset) text. */
  text: string;
  truncated: boolean;
};

export type ImapDownload = {
  stream: Readable;
  mime: string;
  /** Approximate decoded size, null when unknown. */
  size: number | null;
  filename: string | null;
};

export type ImapEvents = {
  /** The folder has new messages. */
  onExists?: () => void;
  onExpunge?: () => void;
  onFlags?: () => void;
};

export type ImapPort = {
  listFolders(): Promise<ImapFolderInfo[]>;
  status(path: string): Promise<ImapFolderStatus>;
  fetchHeaders(path: string, range: ImapRange): Promise<ImapHeaderMessage[]>;
  /**
   * Flag changes since a modseq (CONDSTORE). `changedSince = "0"` lists the flags of every message
   * and also works on servers without CONDSTORE (`vanished` is then null).
   */
  fetchChanges(path: string, changedSince: string): Promise<ImapChanges>;
  /** partId → content, each cut at `maxBytes`. Missing parts are absent from the result. */
  fetchBodyParts(path: string, uid: number, partIds: string[], options: { maxBytes: number }): Promise<Record<string, ImapBodyContent>>;
  /** Streams one part, decoded. */
  downloadPart(path: string, uid: number, partId: string): Promise<ImapDownload>;
  /** Streams the raw message (.eml), cut at `maxBytes`. */
  downloadSource(path: string, uid: number, maxBytes: number): Promise<{ stream: Readable; size: number | null }>;
  /** ADDS the flags (other flags stay). */
  addFlags(path: string, uids: number[], flags: string[]): Promise<void>;
  removeFlags(path: string, uids: number[], flags: string[]): Promise<void>;
  /** Moves; returns old UID → new UID when the server says so (UIDPLUS), else null. */
  move(path: string, uids: number[], destination: string): Promise<Map<number, number> | null>;
  /** Deletes for good (EXPUNGE). To bin a message, `move` it to the trash folder. */
  delete(path: string, uids: number[]): Promise<void>;
  append(path: string, raw: Buffer, flags: string[]): Promise<{ uid: number | null }>;
  /** UIDs of the folder, ascending; with `since`, only those received from that day. */
  searchUids(path: string, since?: Date): Promise<number[]>;
  /**
   * IDLE on a folder (with a NOOP every few minutes). Resolves when `signal` aborts; rejects with
   * `ImapError` when the connection drops, so the caller can reconnect.
   */
  idle(path: string, events: ImapEvents, signal: AbortSignal): Promise<void>;
  /** Creates a folder (nothing happens when it exists). Optional: used to create a missing `Archive`. */
  createFolder?(path: string): Promise<void>;
  close(): Promise<void>;
};
