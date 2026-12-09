/**
 * In-memory IMAP server for tests and e2e (`MAIL_IMAP_TRANSPORT=fake`): one server per mailbox
 * address, loaded from `tests/fixtures/mail/<address>.json` (no file: an empty mailbox). Supports
 * every `ImapPort` method; state lives on globalThis so the worker and the routes share it.
 *
 * Password `password-errata` is rejected, a host starting with `irraggiungibile.` does not answer.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { normalizeAddressList, parseAddress, parseAddressList } from "@/domain/mail/addresses";
import type { MailHeaders } from "@/domain/mail/heuristics";
import { normalizeMessageId } from "@/domain/mail/thread";
import type { AttachmentMeta } from "@/domain/mail/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref } from "@/i18n/ref";
import type { AccountCredentials } from "@/server/mail/accounts";
import { assignSpecialUses } from "./common";
import { FETCHED_HEADERS, ImapError, IMAP_FLAGS, type ImapEvents, type ImapHeaderMessage, type ImapPort } from "./types";

export type FakeAttachment = {
  filename: string;
  mime: string;
  /** Content, base64. `text` is the readable alternative for text attachments. */
  base64?: string;
  text?: string;
  cid?: string;
  inline?: boolean;
};

export type FakeMessage = {
  /** Age of the message when the server is loaded (default 0). */
  minutesAgo?: number;
  /** Absolute date (tests); wins over `minutesAgo`. */
  date?: string | Date;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  /** `Name <address>` or the address. */
  from: string;
  to?: string[];
  cc?: string[];
  replyTo?: string[];
  subject?: string;
  flags?: string[];
  /** Extra headers as they would appear in the message; an array repeats the header. */
  headers?: Record<string, string | string[]>;
  text?: string;
  html?: string;
  attachments?: FakeAttachment[];
};

export type FakeFixture = {
  folders: { path: string; specialUse?: string; selectable?: boolean; messages?: FakeMessage[] }[];
};

type Part = { partId: string; mime: string; content: Buffer; filename?: string; cid?: string; inline: boolean; attachment: boolean };

type Stored = {
  uid: number;
  modseq: number;
  flags: Set<string>;
  receivedAt: Date;
  data: FakeMessage;
  parts: Part[];
  raw?: Buffer;
};

type Folder = {
  path: string;
  specialUse?: string;
  selectable: boolean;
  uidValidity: number;
  uidNext: number;
  messages: Map<number, Stored>;
  vanished: { uid: number; modseq: number }[];
};

function buildParts(m: FakeMessage): Part[] {
  const bodies: { mime: string; content: Buffer }[] = [];
  if (m.text !== undefined) bodies.push({ mime: "text/plain", content: Buffer.from(m.text, "utf8") });
  if (m.html !== undefined) bodies.push({ mime: "text/html", content: Buffer.from(m.html, "utf8") });
  const files = m.attachments ?? [];
  const prefix = files.length && bodies.length > 1 ? "1." : "";
  const parts: Part[] = bodies.map((b, i) => ({
    ...b,
    partId: prefix ? `${prefix}${i + 1}` : String(i + 1),
    inline: true,
    attachment: false,
  }));
  const first = files.length ? (bodies.length ? 2 : 1) : bodies.length + 1;
  files.forEach((a, i) => {
    parts.push({
      partId: String(first + i),
      mime: a.mime.toLowerCase(),
      content: a.base64 !== undefined ? Buffer.from(a.base64, "base64") : Buffer.from(a.text ?? "", "utf8"),
      filename: a.filename,
      cid: a.cid,
      inline: a.inline ?? !!a.cid,
      attachment: true,
    });
  });
  return parts;
}

const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?utf-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const base64Lines = (b: Buffer) => b.toString("base64").replace(/.{76}(?=.)/g, "$&\r\n");

/** The message as MIME, for `.eml` downloads and the headers view. */
function toMime(m: Stored): Buffer {
  if (m.raw) return m.raw;
  const d = m.data;
  const head: string[] = [];
  for (const [name, value] of Object.entries(d.headers ?? {})) for (const v of [value].flat()) head.push(`${name}: ${v}`);
  head.push(`Date: ${m.receivedAt.toUTCString().replace("GMT", "+0000")}`);
  head.push(`From: ${encodeWord(d.from)}`);
  if (d.to?.length) head.push(`To: ${d.to.map(encodeWord).join(", ")}`);
  if (d.cc?.length) head.push(`Cc: ${d.cc.map(encodeWord).join(", ")}`);
  head.push(`Subject: ${encodeWord(d.subject ?? "")}`);
  if (d.messageId) head.push(`Message-ID: ${d.messageId}`);
  if (d.inReplyTo) head.push(`In-Reply-To: ${d.inReplyTo}`);
  if (d.references?.length) head.push(`References: ${d.references.join(" ")}`);
  head.push("MIME-Version: 1.0");
  const part = (p: Part) =>
    [
      `Content-Type: ${p.mime}${p.mime.startsWith("text/") ? "; charset=utf-8" : ""}`,
      "Content-Transfer-Encoding: base64",
      ...(p.attachment ? [`Content-Disposition: ${p.inline ? "inline" : "attachment"}; filename="${encodeWord(p.filename ?? "file")}"`] : []),
      ...(p.cid ? [`Content-ID: <${p.cid}>`] : []),
      "",
      base64Lines(p.content),
    ].join("\r\n");
  if (m.parts.length === 1) return Buffer.from(`${head.join("\r\n")}\r\n${part(m.parts[0])}\r\n`);
  const boundary = "fake-boundary-7f3a";
  head.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const body = m.parts.map((p) => `--${boundary}\r\n${part(p)}\r\n`).join("");
  return Buffer.from(`${head.join("\r\n")}\r\n\r\n${body}--${boundary}--\r\n`);
}

// ── A small MIME reader, enough for what the CRM itself appends (nodemailer output) ─────────────

function decodeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset: string, enc: string, text: string) => {
      const bytes =
        enc.toLowerCase() === "b"
          ? Buffer.from(text, "base64")
          : decodeQuotedPrintable(text.replace(/_/g, " "));
      return new TextDecoder(charset.toLowerCase()).decode(bytes);
    });
}

function decodeQuotedPrintable(text: string): Buffer {
  const clean = text.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const hex = clean[i] === "=" ? clean.slice(i + 1, i + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else bytes.push(...Buffer.from(clean[i], "utf8"));
  }
  return Buffer.from(bytes);
}

function splitEntity(source: string): { headers: Map<string, string[]>; body: string } {
  const at = source.search(/\r?\n\r?\n/);
  const head = at < 0 ? source : source.slice(0, at);
  const body = at < 0 ? "" : source.slice(at).replace(/^\r?\n\r?\n/, "");
  const headers = new Map<string, string[]>();
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()]);
  }
  return { headers, body };
}

const parameter = (value: string, name: string) => new RegExp(`${name}="?([^";]+)"?`, "i").exec(value)?.[1];

function parseMime(raw: Buffer): FakeMessage {
  const { headers, body } = splitEntity(raw.toString("utf8"));
  const header = (name: string) => decodeWords(headers.get(name)?.[0] ?? "");
  const out: FakeMessage = {
    from: header("from"),
    to: parseAddressList(header("to")).addresses.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)),
    cc: parseAddressList(header("cc")).addresses.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)),
    subject: header("subject"),
    messageId: header("message-id") || undefined,
    inReplyTo: header("in-reply-to") || undefined,
    references: header("references") ? header("references").split(/\s+/) : undefined,
    attachments: [],
  };
  const walk = (h: Map<string, string[]>, content: string, depth: number) => {
    const type = h.get("content-type")?.[0] ?? "text/plain";
    const mime = type.split(";")[0].trim().toLowerCase();
    const boundary = parameter(type, "boundary");
    if (mime.startsWith("multipart/") && boundary && depth < 10) {
      for (const chunk of content.split(`--${boundary}`).slice(1)) {
        if (chunk.startsWith("--")) break;
        const entity = splitEntity(chunk.replace(/^\r?\n/, "").replace(/\r?\n$/, ""));
        walk(entity.headers, entity.body, depth + 1);
      }
      return;
    }
    const encoding = (h.get("content-transfer-encoding")?.[0] ?? "").toLowerCase();
    const bytes =
      encoding === "base64"
        ? Buffer.from(content, "base64")
        : encoding === "quoted-printable"
          ? decodeQuotedPrintable(content)
          : Buffer.from(content, "utf8");
    const disposition = h.get("content-disposition")?.[0] ?? "";
    const filename = decodeWords(parameter(disposition, "filename") ?? parameter(type, "name") ?? "");
    const isAttachment = /^attachment/i.test(disposition) || !!filename;
    if (!isAttachment && mime === "text/plain" && out.text === undefined) out.text = bytes.toString("utf8");
    else if (!isAttachment && mime === "text/html" && out.html === undefined) out.html = bytes.toString("utf8");
    else {
      out.attachments!.push({
        filename: filename || "allegato",
        mime,
        base64: bytes.toString("base64"),
        cid: h.get("content-id")?.[0]?.replace(/^<|>$/g, ""),
        inline: /^inline/i.test(disposition),
      });
    }
  };
  walk(headers, body, 0);
  return out;
}

// ── The server ───────────────────────────────────────────────────────────────────────────────

type Watcher = { path: string; events: ImapEvents };

const DEFAULT_FOLDERS: FakeFixture["folders"] = [
  { path: "INBOX", specialUse: "\\Inbox" },
  { path: "Sent", specialUse: "\\Sent" },
  { path: "Drafts", specialUse: "\\Drafts" },
  { path: "Junk", specialUse: "\\Junk" },
  { path: "Trash", specialUse: "\\Trash" },
];

export class FakeImapServer {
  /** Capabilities, switchable by tests. */
  condstore = true;
  qresync = true;
  uidplus = true;
  /** Thrown by every command (and by connecting) while set: tests of failures. */
  failure: ImapError | null = null;
  /** Commands run, `name path`: tests. */
  readonly log: string[] = [];

  private folders = new Map<string, Folder>();
  private watchers = new Set<Watcher>();
  private droppers = new Set<(e: ImapError) => void>();
  private modseq = 1;
  private validity = 1000;

  constructor(
    fixture: FakeFixture = { folders: DEFAULT_FOLDERS },
    private now: () => Date = () => new Date(),
  ) {
    for (const f of fixture.folders) {
      this.createFolder(f.path, f.specialUse, f.selectable ?? true);
      // oldest first, so that UIDs grow with time as on a real server
      const messages = [...(f.messages ?? [])].sort((a, b) => this.dateOf(a).getTime() - this.dateOf(b).getTime());
      for (const m of messages) this.store(f.path, m);
    }
  }

  private dateOf(m: FakeMessage): Date {
    return m.date ? new Date(m.date) : new Date(this.now().getTime() - (m.minutesAgo ?? 0) * 60_000);
  }

  createFolder(folderPath: string, specialUse?: string, selectable = true): void {
    if (this.folders.has(folderPath)) return;
    this.folders.set(folderPath, {
      path: folderPath,
      specialUse,
      selectable,
      uidValidity: ++this.validity,
      uidNext: 1,
      messages: new Map(),
      vanished: [],
    });
  }

  private folder(folderPath: string): Folder {
    const found = this.folders.get(folderPath);
    if (!found || !found.selectable) throw new ImapError("altro", "Cartella non trovata sul server", ref(mailErrors, "imap.folderMissing"));
    return found;
  }

  private store(folderPath: string, data: FakeMessage, raw?: Buffer, flags?: string[], receivedAt?: Date): number {
    const folder = this.folder(folderPath);
    const uid = folder.uidNext++;
    folder.messages.set(uid, {
      uid,
      modseq: ++this.modseq,
      flags: new Set(flags ?? data.flags ?? []),
      receivedAt: receivedAt ?? this.dateOf(data),
      data,
      parts: buildParts(data),
      raw,
    });
    return uid;
  }

  private notify(folderPath: string, event: keyof ImapEvents): void {
    for (const w of [...this.watchers]) if (w.path === folderPath) queueMicrotask(() => w.events[event]?.());
  }

  // ── Test helpers (what another mail client or the world would do) ──

  /** A new message arrives; returns its UID and wakes the IDLE watchers. */
  deliver(data: FakeMessage, folderPath = "INBOX"): number {
    const uid = this.store(folderPath, data);
    this.notify(folderPath, "onExists");
    return uid;
  }

  expunge(folderPath: string, uids: number[]): void {
    const folder = this.folder(folderPath);
    for (const uid of uids) if (folder.messages.delete(uid)) folder.vanished.push({ uid, modseq: ++this.modseq });
    this.notify(folderPath, "onExpunge");
  }

  setFlags(folderPath: string, uids: number[], flags: string[], add = true): void {
    const folder = this.folder(folderPath);
    for (const uid of uids) {
      const m = folder.messages.get(uid);
      if (!m) continue;
      for (const flag of flags) if (add) m.flags.add(flag);
      else m.flags.delete(flag);
      m.modseq = ++this.modseq;
    }
    this.notify(folderPath, "onFlags");
  }

  /** The folder is rebuilt: new UIDVALIDITY, UIDs from 1. */
  resetUidValidity(folderPath: string): void {
    const folder = this.folder(folderPath);
    const messages = [...folder.messages.values()];
    folder.uidValidity = ++this.validity;
    folder.uidNext = 1;
    folder.messages = new Map();
    folder.vanished = [];
    for (const m of messages) {
      const uid = folder.uidNext++;
      folder.messages.set(uid, { ...m, uid, modseq: ++this.modseq });
    }
  }

  /** Drops every IDLE connection, as a network failure would. */
  drop(): void {
    for (const reject of [...this.droppers]) reject(new ImapError("unreachable"));
  }

  /** Messages of a folder, ascending by UID (assertions). */
  messages(folderPath: string): { uid: number; flags: string[]; subject: string; messageId?: string }[] {
    return [...this.folder(folderPath).messages.values()]
      .sort((a, b) => a.uid - b.uid)
      .map((m) => ({ uid: m.uid, flags: [...m.flags], subject: m.data.subject ?? "", messageId: m.data.messageId }));
  }

  hasFolder(folderPath: string): boolean {
    return this.folders.has(folderPath);
  }

  // ── The port ──

  open(): ImapPort {
    let closed = false;
    const run = async <T>(command: string, fn: () => T | Promise<T>): Promise<T> => {
      if (closed) throw new ImapError("unreachable");
      this.log.push(command);
      if (this.failure) throw this.failure;
      return fn();
    };
    const message = (folderPath: string, uid: number): Stored => {
      const found = this.folder(folderPath).messages.get(uid);
      if (!found) throw new ImapError("altro", "Il messaggio non è più sul server", ref(mailErrors, "imap.messageGone"));
      return found;
    };

    return {
      listFolders: () =>
        run("listFolders", () => {
          const raw = [...this.folders.values()].map((f) => ({
            path: f.path,
            name: f.path.split("/").pop()!,
            delimiter: "/",
            specialUse: f.specialUse,
          }));
          const uses = assignSpecialUses(raw);
          return raw.map((f) => ({
            path: f.path,
            name: f.name,
            delimiter: "/",
            specialUse: uses.get(f.path)!,
            selectable: this.folders.get(f.path)!.selectable,
          }));
        }),

      status: (p) =>
        run(`status ${p}`, () => {
          const f = this.folder(p);
          return {
            uidValidity: f.uidValidity,
            uidNext: f.uidNext,
            highestModseq: this.condstore ? String(this.modseq) : null,
            total: f.messages.size,
            unread: [...f.messages.values()].filter((m) => !m.flags.has(IMAP_FLAGS.seen)).length,
          };
        }),

      fetchHeaders: (p, range) =>
        run(`fetchHeaders ${p}`, () => {
          const f = this.folder(p);
          const uids = "uids" in range ? range.uids : [...f.messages.keys()].filter((u) => u >= range.fromUid);
          return uids
            .map((uid) => f.messages.get(uid))
            .filter((m): m is Stored => !!m)
            .sort((a, b) => a.uid - b.uid)
            .map((m) => this.headerMessage(m));
        }),

      fetchChanges: (p, changedSince) =>
        run(`fetchChanges ${p}`, () => {
          const f = this.folder(p);
          const since = this.condstore ? Number(changedSince) : 0;
          return {
            changed: [...f.messages.values()]
              .filter((m) => m.modseq > since)
              .map((m) => ({ uid: m.uid, flags: [...m.flags], modseq: this.condstore ? String(m.modseq) : null })),
            vanished: this.qresync && since > 0 ? f.vanished.filter((v) => v.modseq > since).map((v) => v.uid) : null,
          };
        }),

      fetchBodyParts: (p, uid, partIds, { maxBytes }) =>
        run(`fetchBodyParts ${p}`, () => {
          const m = message(p, uid);
          const out: Record<string, { text: string; truncated: boolean }> = {};
          for (const part of m.parts) {
            if (!partIds.includes(part.partId)) continue;
            out[part.partId] = { text: part.content.subarray(0, maxBytes).toString("utf8"), truncated: part.content.length > maxBytes };
          }
          return out;
        }),

      downloadPart: (p, uid, partId) =>
        run(`downloadPart ${p}`, () => {
          const part = message(p, uid).parts.find((x) => x.partId === partId);
          if (!part) throw new ImapError("altro", "Il messaggio non è più sul server", ref(mailErrors, "imap.messageGone"));
          return {
            stream: Readable.from([part.content], { objectMode: false }),
            mime: part.mime,
            size: part.content.length,
            filename: part.filename ?? null,
          };
        }),

      downloadSource: (p, uid, maxBytes) =>
        run(`downloadSource ${p}`, () => {
          const raw = toMime(message(p, uid));
          const cut = raw.subarray(0, maxBytes);
          return { stream: Readable.from([cut], { objectMode: false }), size: raw.length };
        }),

      addFlags: (p, uids, flags) => run(`addFlags ${p}`, () => this.setFlags(p, uids, flags, true)),
      removeFlags: (p, uids, flags) => run(`removeFlags ${p}`, () => this.setFlags(p, uids, flags, false)),

      move: (p, uids, destination) =>
        run(`move ${p} → ${destination}`, () => {
          const from = this.folder(p);
          const to = this.folder(destination);
          const map = new Map<number, number>();
          for (const uid of uids) {
            const m = from.messages.get(uid);
            if (!m) continue;
            const newUid = to.uidNext++;
            to.messages.set(newUid, { ...m, uid: newUid, modseq: ++this.modseq, flags: new Set(m.flags) });
            map.set(uid, newUid);
          }
          this.expunge(p, [...map.keys()]);
          this.notify(destination, "onExists");
          return this.uidplus ? map : null;
        }),

      delete: (p, uids) => run(`delete ${p}`, () => this.expunge(p, uids)),

      append: (p, raw, flags) =>
        run(`append ${p}`, () => {
          const uid = this.store(p, parseMime(raw), Buffer.from(raw), flags, this.now());
          this.notify(p, "onExists");
          return { uid: this.uidplus ? uid : null };
        }),

      searchUids: (p, since) =>
        run(`searchUids ${p}`, () => {
          // IMAP SINCE has the precision of a day
          const from = since ? Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()) : 0;
          return [...this.folder(p).messages.values()]
            .filter((m) => m.receivedAt.getTime() >= from)
            .map((m) => m.uid)
            .sort((a, b) => a - b);
        }),

      idle: (p, events, signal) =>
        run(`idle ${p}`, () => {
          this.folder(p);
          return new Promise<void>((resolve, reject) => {
            if (signal.aborted) return resolve();
            const watcher = { path: p, events };
            this.watchers.add(watcher);
            const stop = () => {
              this.watchers.delete(watcher);
              this.droppers.delete(drop);
              signal.removeEventListener("abort", done);
            };
            const done = () => {
              stop();
              resolve();
            };
            const drop = (e: ImapError) => {
              stop();
              reject(e);
            };
            this.droppers.add(drop);
            signal.addEventListener("abort", done, { once: true });
          });
        }),

      createFolder: (p) =>
        run(`createFolder ${p}`, () => {
          this.createFolder(p, p === "Archive" ? "\\Archive" : undefined);
        }),

      close: async () => {
        closed = true;
      },
    };
  }

  private headerMessage(m: Stored): ImapHeaderMessage {
    const d = m.data;
    const headers: Record<string, string[]> = {};
    const add = (name: string, value: string | string[]) => {
      const key = name.toLowerCase();
      if ((FETCHED_HEADERS as readonly string[]).includes(key)) (headers[key] ??= []).push(...[value].flat());
    };
    for (const [name, value] of Object.entries(d.headers ?? {})) add(name, value);
    if (d.references?.length) add("references", d.references.join(" "));
    const addresses = (list: string[] | undefined) => normalizeAddressList((list ?? []).map(parseAddress));
    const text = m.parts.find((p) => !p.attachment && p.mime === "text/plain");
    const html = m.parts.find((p) => !p.attachment && p.mime === "text/html");
    const summary = (p: Part | undefined) => (p ? { partId: p.partId, mime: p.mime, size: p.content.length } : null);
    return {
      uid: m.uid,
      modseq: this.condstore ? String(m.modseq) : null,
      flags: [...m.flags],
      size: m.parts.reduce((n, p) => n + p.content.length, 500),
      receivedAt: m.receivedAt,
      envelope: {
        messageId: normalizeMessageId(d.messageId),
        inReplyTo: normalizeMessageId(d.inReplyTo),
        subject: d.subject ?? "",
        date: m.receivedAt,
        from: addresses([d.from]),
        to: addresses(d.to),
        cc: addresses(d.cc),
        replyTo: addresses(d.replyTo),
      },
      body: {
        text: summary(text),
        html: summary(html),
        attachments: m.parts
          .filter((p) => p.attachment)
          .map(
            (p): AttachmentMeta => ({
              partId: p.partId,
              filename: p.filename ?? "allegato",
              mime: p.mime,
              size: p.content.length,
              inline: p.inline,
              ...(p.cid ? { cid: p.cid } : {}),
            }),
          ),
      },
      headers: headers as MailHeaders,
    };
  }
}

// ── Registry ─────────────────────────────────────────────────────────────────────────────────

const g = globalThis as { __crmFakeImap?: Map<string, FakeImapServer> };
const servers = () => (g.__crmFakeImap ??= new Map<string, FakeImapServer>());

function loadFixture(email: string): FakeFixture | undefined {
  // the address names the file: never let it walk out of the fixtures folder
  if (!/^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(email)) return undefined;
  const file = path.join(/*turbopackIgnore: true*/ process.cwd(), "tests", "fixtures", "mail", `${email}.json`);
  if (!existsSync(/*turbopackIgnore: true*/ file)) return undefined;
  return JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8")) as FakeFixture;
}

/** The server of a mailbox address (created from its fixture the first time). */
export function fakeImapServer(email: string): FakeImapServer {
  const key = email.trim().toLowerCase();
  let server = servers().get(key);
  if (!server) servers().set(key, (server = new FakeImapServer(loadFixture(key))));
  return server;
}

/** Tests: use this server for the address. */
export function setFakeImapServer(email: string, server: FakeImapServer): void {
  servers().set(email.trim().toLowerCase(), server);
}

export function resetFakeImap(): void {
  servers().clear();
}

export async function openFakeImap(account: AccountCredentials): Promise<ImapPort> {
  if (account.password === "password-errata") throw new ImapError("auth");
  if (account.imapHost.startsWith("irraggiungibile.")) throw new ImapError("unreachable");
  const server = fakeImapServer(account.email);
  if (server.failure) throw server.failure;
  return server.open();
}
