/**
 * `ImapPort` on a real server, with imapflow. Its logger stays off (at debug level it logs the
 * credentials) and no server text, hostname or password ever reaches an error message.
 */
import { Transform, type TransformCallback } from "node:stream";
import { ImapFlow, type FetchMessageObject, type ImapFlowOptions, type MessageStructureObject } from "imapflow";
import { normalizeAddressList } from "@/domain/mail/addresses";
import type { MailHeaders } from "@/domain/mail/heuristics";
import { normalizeMessageId } from "@/domain/mail/thread";
import type { AttachmentMeta } from "@/domain/mail/types";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref } from "@/i18n/ref";
import type { AccountCredentials } from "@/server/mail/accounts";
import { assignSpecialUses } from "./common";
import {
  FETCHED_HEADERS,
  ImapError,
  type ImapBodyContent,
  type ImapBodySummary,
  type ImapEvents,
  type ImapHeaderMessage,
  type ImapPort,
} from "./types";

export const IMAP_TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000 } as const;
/** IDLE is restarted at least this often (the NOOP of DESIGN «Connessioni»). */
const MAX_IDLE_MS = 4 * 60_000;
const LOGOUT_TIMEOUT_MS = 3_000;

export function imapflowOptions(account: AccountCredentials): ImapFlowOptions {
  const tls = account.imapSecurity === "tls";
  return {
    host: account.imapHost,
    port: account.imapPort,
    secure: tls,
    // STARTTLS is required, never optional: the password must not travel in clear
    ...(tls ? {} : { doSTARTTLS: true }),
    auth: { user: account.username, pass: account.password },
    logger: false,
    qresync: true,
    disableAutoIdle: true,
    maxIdleTime: MAX_IDLE_MS,
    ...IMAP_TIMEOUTS,
  };
}

const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME|certificate/i;
const TIMEOUT = /TIMEOUT|ETIMEDOUT|ETIMEOUT/;
const UNREACHABLE = /ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EAI_AGAIN|EPIPE|NoConnection|ConnectionClosed|ClosedAfterConnect/;

/** Any failure of imapflow or of the socket → `ImapError` with a fixed Italian sentence. */
export function toImapError(e: unknown): ImapError {
  if (e instanceof ImapError) return e;
  const err = (e ?? {}) as { code?: unknown; message?: unknown; authenticationFailed?: unknown; tlsFailed?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? err.message : "";
  if (err.authenticationFailed) return new ImapError("auth");
  if (CERTIFICATE.test(code) || /certificate|self.signed|altnames/i.test(message)) return new ImapError("certificate");
  if (TIMEOUT.test(code)) return new ImapError("unreachable", "Connessione scaduta", ref(mailErrors, "imap.timeout"));
  if (UNREACHABLE.test(code) || err.tlsFailed) return new ImapError("unreachable");
  return new ImapError("altro");
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw toImapError(e);
  }
}

/** Header block → lowercase names, one entry per occurrence, topmost first. */
export function parseHeaderBlock(block: Buffer | undefined): MailHeaders {
  const out: Record<string, string[]> = {};
  if (!block) return out;
  const unfolded = block.toString("utf8").replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    (out[name] ??= []).push(line.slice(colon + 1).trim().slice(0, 20_000));
  }
  return out;
}

/** BODYSTRUCTURE → the first readable text and HTML parts, everything else as attachments. */
export function summarizeStructure(root: MessageStructureObject | undefined): ImapBodySummary {
  const out: ImapBodySummary = { text: null, html: null, attachments: [] };
  let unnamed = 0;
  const walk = (node: MessageStructureObject, depth: number) => {
    const mime = (node.type || "application/octet-stream").toLowerCase();
    if (mime.startsWith("multipart/")) {
      if (depth < 20) for (const child of node.childNodes ?? []) walk(child, depth + 1);
      return;
    }
    const partId = node.part || "1";
    const filename = node.dispositionParameters?.filename || node.parameters?.name || "";
    const disposition = node.disposition?.toLowerCase();
    const size = node.encoding?.toLowerCase() === "base64" ? Math.floor(((node.size ?? 0) * 3) / 4) : (node.size ?? 0);
    if (disposition !== "attachment" && !filename) {
      if (mime === "text/plain" && !out.text) {
        out.text = { partId, mime, size };
        return;
      }
      if (mime === "text/html" && !out.html) {
        out.html = { partId, mime, size };
        return;
      }
    }
    const cid = node.id?.replace(/^<|>$/g, "").trim();
    const meta: AttachmentMeta = {
      partId,
      filename: filename || (mime === "message/rfc822" ? "messaggio.eml" : `allegato-${++unnamed}`),
      mime,
      size,
      inline: disposition === "inline" || (!!cid && mime.startsWith("image/") && disposition !== "attachment"),
      ...(cid ? { cid } : {}),
    };
    out.attachments.push(meta);
  };
  if (root) walk(root, 0);
  return out;
}

function toHeaderMessage(m: FetchMessageObject): ImapHeaderMessage {
  const e = m.envelope ?? {};
  const date = e.date ? new Date(e.date) : null;
  const received = m.internalDate ? new Date(m.internalDate) : null;
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null;
  return {
    uid: m.uid,
    modseq: m.modseq === undefined ? null : String(m.modseq),
    flags: [...(m.flags ?? [])],
    size: m.size ?? 0,
    receivedAt: received && !Number.isNaN(received.getTime()) ? received : (validDate ?? new Date(0)),
    envelope: {
      messageId: normalizeMessageId(e.messageId),
      inReplyTo: normalizeMessageId(e.inReplyTo),
      subject: e.subject ?? "",
      date: validDate,
      from: normalizeAddressList(e.from),
      to: normalizeAddressList(e.to),
      cc: normalizeAddressList(e.cc),
      replyTo: normalizeAddressList(e.replyTo),
    },
    body: summarizeStructure(m.bodyStructure),
    headers: parseHeaderBlock(m.headers),
  };
}

/** Passes at most `maxBytes` through. */
function limitBytes(maxBytes: number): Transform {
  let left = maxBytes;
  return new Transform({
    transform(chunk: Buffer, _enc, done: TransformCallback) {
      const part = chunk.length > left ? chunk.subarray(0, left) : chunk;
      left -= part.length;
      done(null, part.length ? part : undefined);
    },
  });
}

export async function openImapflow(
  account: AccountCredentials,
  create: (options: ImapFlowOptions) => ImapFlow = (options) => new ImapFlow(options),
): Promise<ImapPort> {
  const client = create(imapflowOptions(account));
  // without a listener an 'error' event would crash the process; commands reject on their own
  client.on("error", () => {});
  try {
    await client.connect();
  } catch (e) {
    client.close();
    throw toImapError(e);
  }

  /** Runs `fn` with the folder selected. */
  async function inFolder<T>(path: string, fn: () => Promise<T>): Promise<T> {
    return guard(async () => {
      const lock = await client.getMailboxLock(path);
      try {
        return await fn();
      } finally {
        lock.release();
      }
    });
  }

  /** A stream out of the selected folder: the lock lasts until it ends or is destroyed. */
  async function streamFrom(path: string, uid: number, part: string | undefined, maxBytes?: number) {
    return guard(async () => {
      const lock = await client.getMailboxLock(path);
      try {
        const found = await client.download(String(uid), part, {
          uid: true,
          decodeText: false,
          ...(maxBytes ? { maxBytes } : {}),
        });
        if (!found.content) throw new ImapError("altro", "Il messaggio non è più sul server", ref(mailErrors, "imap.messageGone"));
        const content = found.content;
        const out = limitBytes(maxBytes ?? Number.POSITIVE_INFINITY);
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          lock.release();
        };
        content.on("error", (e) => out.destroy(toImapError(e)));
        out.on("close", () => {
          if (!content.readableEnded) content.destroy();
          release();
        });
        out.on("end", release);
        content.pipe(out);
        return { stream: out, meta: found.meta };
      } catch (e) {
        lock.release();
        throw e;
      }
    });
  }

  const ok = (result: unknown) => {
    if (result === false || result === undefined) throw new ImapError("altro");
  };

  return {
    listFolders: () =>
      guard(async () => {
        const list = await client.list();
        const uses = assignSpecialUses(list);
        return list.map((f) => ({
          path: f.path,
          name: f.name,
          delimiter: f.delimiter || "/",
          specialUse: uses.get(f.path) ?? "altro",
          selectable: !f.flags.has("\\Noselect") && !f.flags.has("\\NonExistent"),
        }));
      }),

    status: (path) =>
      guard(async () => {
        const s = await client.status(path, { messages: true, unseen: true, uidNext: true, uidValidity: true, highestModseq: true });
        if (!s || s.uidValidity === undefined || s.uidNext === undefined) throw new ImapError("altro");
        return {
          uidValidity: Number(s.uidValidity),
          uidNext: s.uidNext,
          highestModseq: s.highestModseq ? String(s.highestModseq) : null,
          total: s.messages ?? 0,
          unread: s.unseen ?? 0,
        };
      }),

    fetchHeaders: async (path, range) => {
      const set = "uids" in range ? range.uids.join(",") : `${range.fromUid}:*`;
      if (!set) return [];
      return inFolder(path, async () => {
        const rows = await client.fetchAll(
          set,
          { uid: true, flags: true, size: true, internalDate: true, envelope: true, bodyStructure: true, headers: [...FETCHED_HEADERS] },
          { uid: true },
        );
        // `n:*` always includes the last message, even below n
        const from = "fromUid" in range ? range.fromUid : 0;
        return rows.filter((m) => m.uid >= from).map(toHeaderMessage);
      });
    },

    fetchChanges: (path, changedSince) =>
      inFolder(path, async () => {
        const since = BigInt(changedSince);
        const condstore = client.capabilities.has("CONDSTORE") || client.capabilities.has("QRESYNC");
        const qresync = since > BigInt(0) && client.enabled.has("QRESYNC");
        const vanished: number[] = [];
        const onExpunge = (e: { uid?: number; vanished?: boolean }) => {
          if (e.vanished && e.uid) vanished.push(e.uid);
        };
        client.on("expunge", onExpunge);
        try {
          const rows = await client.fetchAll(
            "1:*",
            { uid: true, flags: true },
            { uid: true, ...(condstore && since > BigInt(0) ? { changedSince: since } : {}) },
          );
          return {
            changed: rows.map((m) => ({ uid: m.uid, flags: [...(m.flags ?? [])], modseq: m.modseq === undefined ? null : String(m.modseq) })),
            vanished: qresync ? vanished : null,
          };
        } finally {
          client.off("expunge", onExpunge);
        }
      }),

    fetchBodyParts: (path, uid, partIds, { maxBytes }) =>
      inFolder(path, async () => {
        const out: Record<string, ImapBodyContent> = {};
        for (const partId of partIds) {
          // text parts arrive decoded to UTF-8; a few bytes more tell whether the part was cut
          const found = await client.download(String(uid), partId, { uid: true, maxBytes: maxBytes + 4 });
          if (!found.content) continue;
          const chunks: Buffer[] = [];
          for await (const chunk of found.content) chunks.push(chunk as Buffer);
          const all = Buffer.concat(chunks);
          const truncated = all.length > maxBytes;
          out[partId] = { text: (truncated ? all.subarray(0, maxBytes) : all).toString("utf8"), truncated };
        }
        return out;
      }),

    downloadPart: async (path, uid, partId) => {
      const { stream, meta } = await streamFrom(path, uid, partId);
      const expected = meta.expectedSize;
      return {
        stream,
        mime: (meta.contentType || "application/octet-stream").toLowerCase(),
        size: expected === undefined ? null : meta.encoding?.toLowerCase() === "base64" ? Math.floor((expected * 3) / 4) : expected,
        filename: meta.filename ?? null,
      };
    },

    downloadSource: async (path, uid, maxBytes) => {
      const { stream, meta } = await streamFrom(path, uid, undefined, maxBytes);
      return { stream, size: meta.expectedSize ?? null };
    },

    addFlags: async (path, uids, flags) => {
      if (!uids.length) return;
      await inFolder(path, async () => ok(await client.messageFlagsAdd(uids.join(","), flags, { uid: true })));
    },

    removeFlags: async (path, uids, flags) => {
      if (!uids.length) return;
      await inFolder(path, async () => ok(await client.messageFlagsRemove(uids.join(","), flags, { uid: true })));
    },

    move: async (path, uids, destination) => {
      if (!uids.length) return new Map();
      return inFolder(path, async () => {
        const result = await client.messageMove(uids.join(","), destination, { uid: true });
        if (!result) throw new ImapError("altro", "Il server non ha spostato il messaggio", ref(mailErrors, "imap.notMoved"));
        return result.uidMap && result.uidMap.size ? result.uidMap : null;
      });
    },

    delete: async (path, uids) => {
      if (!uids.length) return;
      await inFolder(path, async () => ok(await client.messageDelete(uids.join(","), { uid: true })));
    },

    append: (path, raw, flags) =>
      guard(async () => {
        const result = await client.append(path, raw, flags);
        if (!result) throw new ImapError("altro", "Il server non ha salvato il messaggio", ref(mailErrors, "imap.notSaved"));
        return { uid: result.uid ?? null };
      }),

    searchUids: (path, since) =>
      inFolder(path, async () => {
        const found = await client.search(since ? { since } : { all: true }, { uid: true });
        // a failed search must never read as «the folder is empty»
        if (!Array.isArray(found)) throw new ImapError("altro");
        return found.sort((a, b) => a - b);
      }),

    idle: (path, events: ImapEvents, signal) =>
      inFolder(path, async () => {
        if (signal.aborted) return;
        const onExists = () => events.onExists?.();
        const onExpunge = () => events.onExpunge?.();
        const onFlags = () => events.onFlags?.();
        client.on("exists", onExists);
        client.on("expunge", onExpunge);
        client.on("flags", onFlags);
        let stop = () => {};
        const stopped = new Promise<void>((resolve) => (stop = resolve));
        signal.addEventListener("abort", stop, { once: true });
        client.once("close", stop);
        try {
          while (!signal.aborted && client.usable) {
            const started = Date.now();
            const idling = client.idle();
            idling.catch(() => {}); // still pending when we leave: close() settles it
            await Promise.race([idling, stopped]);
            // a server that refuses IDLE must not turn this into a busy loop
            if (Date.now() - started < 1000) await Promise.race([new Promise((r) => setTimeout(r, 5000).unref()), stopped]);
          }
          if (!signal.aborted) throw new ImapError("unreachable");
        } finally {
          signal.removeEventListener("abort", stop);
          client.off("close", stop);
          client.off("exists", onExists);
          client.off("expunge", onExpunge);
          client.off("flags", onFlags);
        }
      }),

    createFolder: (path) =>
      guard(async () => {
        await client.mailboxCreate(path);
      }),

    close: async () => {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          client.logout(),
          new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("logout timeout")), LOGOUT_TIMEOUT_MS))),
        ]);
      } catch {
        client.close();
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
