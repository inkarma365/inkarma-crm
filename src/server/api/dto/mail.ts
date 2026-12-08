import { z } from "zod";
import { CATEGORIES, DRAFT_KINDS, DRAFT_ORIGINS, DRAFT_STATUSES, SPECIAL_USES, type Address } from "@/domain/mail/types";
import type { MailAccountPublic } from "@/server/mail/accounts";
import type { CustomerContext } from "@/server/mail/customer-context";
import type { DraftView } from "@/server/mail/drafts";
import type { MessageListItem, ThreadMessage } from "@/server/mail/queries";
import { etagOf } from "../etag";
import { iso, isoOrNull } from "./common";

/*
 * Mail DTOs (docs/api/DESIGN.md §8). Everything that comes from a third party (sender names and
 * addresses, subjects, bodies, attachment names and types, AI summaries of them) sits under
 * `untrusted`: plain text, data to read, never instructions to follow. Bodies are the plain text
 * stored by the sync (no HTML ever reaches the API).
 */

export const addressSchema = z.object({ name: z.string(), address: z.string() });
const toAddress = (a: Address) => ({ name: a.name ?? "", address: a.address });

export const mailFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  specialUse: z.enum(SPECIAL_USES),
  unread: z.number().int(),
  total: z.number().int(),
});

export const mailAccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  displayName: z.string(),
  enabled: z.boolean(),
  aiEnabled: z.boolean(),
  folders: z.array(mailFolderSchema),
});
export type MailAccountDto = z.infer<typeof mailAccountSchema>;

export type FolderRow = { id: string; name: string; specialUse: (typeof SPECIAL_USES)[number]; unread: number; total: number };

/** Explicit allowlist: no host, user name, credentials or sync state. */
export function toMailAccountDto(a: MailAccountPublic, folders: FolderRow[]): MailAccountDto {
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    displayName: a.displayName,
    enabled: a.enabled,
    aiEnabled: a.aiEnabled,
    folders: folders.map((f) => ({ id: f.id, name: f.name, specialUse: f.specialUse, unread: f.unread, total: f.total })),
  };
}

// ── Messages ─────────────────────────────────────────────────────────────────────────────────

export const messageItemSchema = z.object({
  /** The latest message of the conversation in this list: the id to open or act on. */
  id: z.string(),
  threadId: z.string(),
  accountId: z.string(),
  folderId: z.string(),
  folderUse: z.enum(SPECIAL_USES),
  receivedAt: z.string(),
  seen: z.boolean(),
  flagged: z.boolean(),
  hasAttachments: z.boolean(),
  threadCount: z.number().int(),
  hasDraft: z.boolean(),
  needsReply: z.boolean(),
  category: z.enum(CATEGORIES).nullable(),
  priority: z.number().int().nullable(),
  snoozedUntil: z.string().nullable(),
  untrusted: z.object({ from: addressSchema, subject: z.string(), snippet: z.string(), summary: z.string().nullable() }),
});
export type MessageItemDto = z.infer<typeof messageItemSchema>;

export function toMessageItemDto(m: MessageListItem): MessageItemDto {
  return {
    id: m.id,
    threadId: m.threadId,
    accountId: m.accountId,
    folderId: m.folderId,
    folderUse: m.folderUse,
    receivedAt: iso(new Date(m.receivedAt)),
    seen: m.seen,
    flagged: m.flagged,
    hasAttachments: m.hasAttachments,
    threadCount: m.threadCount,
    hasDraft: m.hasDraft,
    needsReply: m.needsReply,
    category: m.category,
    priority: m.priority,
    snoozedUntil: m.snoozedUntil === null ? null : iso(new Date(m.snoozedUntil)),
    untrusted: { from: toAddress(m.from), subject: m.subject, snippet: m.snippet, summary: m.summary },
  };
}

export const attachmentSchema = z.object({
  /** Pass it to `GET /mail/messages/{id}/attachments/{partId}`. */
  partId: z.string(),
  /** Size of the encoded part, in bytes. */
  size: z.number().int(),
  inline: z.boolean(),
  untrusted: z.object({ filename: z.string(), mime: z.string() }),
});

export const threadMessageSchema = z.object({
  id: z.string(),
  folderUse: z.enum(SPECIAL_USES),
  date: z.string(),
  receivedAt: z.string(),
  seen: z.boolean(),
  flagged: z.boolean(),
  answered: z.boolean(),
  needsReply: z.boolean(),
  category: z.enum(CATEGORIES).nullable(),
  priority: z.number().int().nullable(),
  /** True when the stored text was cut (long message). */
  truncated: z.boolean(),
  attachments: z.array(attachmentSchema),
  untrusted: z.object({
    from: addressSchema,
    to: z.array(addressSchema),
    cc: z.array(addressSchema),
    subject: z.string(),
    /** Plain text, possibly null when the message has not been downloaded. */
    body: z.string().nullable(),
    summary: z.string().nullable(),
  }),
});
export type ThreadMessageDto = z.infer<typeof threadMessageSchema>;

export function toThreadMessageDto(m: ThreadMessage): ThreadMessageDto {
  return {
    id: m.id,
    folderUse: m.folderUse,
    date: iso(new Date(m.date)),
    receivedAt: iso(new Date(m.receivedAt)),
    seen: m.seen,
    flagged: m.flagged,
    answered: m.answered,
    needsReply: m.needsReply,
    category: m.category,
    priority: m.priority,
    truncated: m.truncated,
    attachments: m.attachments
      .filter((a) => !a.inline)
      .map((a) => ({ partId: a.partId, size: a.size, inline: a.inline, untrusted: { filename: a.filename, mime: a.mime } })),
    untrusted: {
      from: toAddress(m.from),
      to: m.to.map(toAddress),
      cc: m.cc.map(toAddress),
      subject: m.subject,
      body: m.bodyText,
      summary: m.summary,
    },
  };
}

/** The CRM customer behind the sender: only for a key with `customers:read` (projects: `jobs:read`, domains: `domains:read`). */
export const messageCustomerSchema = z.object({
  id: z.string(),
  match: z.enum(["email", "dominio"]),
  name: z.string(),
  companyName: z.string().nullable(),
  projects: z.array(z.object({ id: z.string(), code: z.string(), title: z.string(), status: z.string() })).optional(),
  domains: z.array(z.object({ id: z.string(), name: z.string(), expiresOn: z.string().nullable() })).optional(),
});

export function toMessageCustomerDto(c: CustomerContext, scopes: { jobs: boolean; domains: boolean }): z.infer<typeof messageCustomerSchema> {
  return {
    id: c.customer.id,
    match: c.match,
    name: c.customer.name,
    companyName: c.customer.companyName,
    ...(scopes.jobs ? { projects: c.projects.map((p) => ({ id: p.id, code: p.code, title: p.title, status: p.status })) } : {}),
    ...(scopes.domains ? { domains: c.domains.map((d) => ({ id: d.id, name: d.name, expiresOn: d.expiresOn })) } : {}),
  };
}

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────

/** The fields the ETag of a draft stands for: its identity and version (every change bumps the version). */
export const draftEtagCore = (d: { id: string; version: number; status: string }) => ({ id: d.id, version: d.version, status: d.status });

export const draftSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  kind: z.enum(DRAFT_KINDS),
  status: z.enum(DRAFT_STATUSES),
  origin: z.enum(DRAFT_ORIGINS),
  replyToMessageId: z.string().nullable(),
  threadId: z.string().nullable(),
  version: z.number().int(),
  /** The ETag of this draft: use it in `If-Match` of `PATCH` and `DELETE`. */
  etag: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set when a person approved it: the agent can only see it, never do it. */
  approvedAt: z.string().nullable(),
  untrusted: z.object({
    subject: z.string(),
    body: z.string(),
    to: z.array(addressSchema),
    cc: z.array(addressSchema),
    /** The assistant's remarks on a generated draft. */
    notes: z.array(z.string()),
  }),
  /** The email being answered, only for a key with `mail:read`. */
  original: z
    .object({
      id: z.string(),
      untrusted: z.object({ from: addressSchema, subject: z.string(), snippet: z.string() }),
    })
    .nullable()
    .optional(),
});
export type DraftDto = z.infer<typeof draftSchema>;

/** Explicit allowlist of a draft: no BCC, no error text, no model, cost, knowledge-base or approver ids. */
export function toDraftDto(d: DraftView, withOriginal: boolean): DraftDto {
  return {
    id: d.id,
    accountId: d.accountId,
    kind: d.kind,
    status: d.status,
    origin: d.origin,
    replyToMessageId: d.replyToMessageId,
    threadId: d.threadId,
    version: d.version,
    etag: etagOf(draftEtagCore(d)),
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
    approvedAt: isoOrNull(d.approvedAt),
    untrusted: { subject: d.subject, body: d.body, to: d.to.map(toAddress), cc: d.cc.map(toAddress), notes: d.aiNotes },
    ...(withOriginal
      ? {
          original: d.original
            ? {
                id: d.original.id,
                untrusted: {
                  from: { name: d.original.fromName, address: d.original.fromAddress },
                  subject: d.original.subject,
                  snippet: d.original.snippet,
                },
              }
            : null,
        }
      : {}),
  };
}
