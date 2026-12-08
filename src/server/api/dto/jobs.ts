import { isIP } from "node:net";
import { z } from "zod";
import { ATTACHMENT_KINDS, URGENCIES } from "@/db/schema";
import { STATUSES } from "@/domain/status";
import type { Attachment } from "@/server/attachments";
import type { Job } from "@/server/jobs";
import type { Note } from "@/server/notes";
import { dateKeySchema, iso } from "./common";

const statusKey = z.enum(STATUSES.map((s) => s.key) as [string, ...string[]]);

const namedRef = z.object({ id: z.string(), label: z.string() });
const assigneeRef = z.object({ id: z.string(), name: z.string() });

/**
 * A project in a list, or the head of its detail. `customerName` (name of the customer, company
 * first) only with `customers:read`; without it the key keeps `customerId`.
 */
export const jobSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  customerId: z.string(),
  customerName: z.string().optional(),
  title: z.string(),
  status: statusKey,
  urgency: z.enum(URGENCIES),
  deadline: dateKeySchema.nullable(),
  domainId: z.string().nullable(),
  linkedJobId: z.string().nullable(),
  categories: z.array(namedRef),
  services: z.array(namedRef.extend({ categoryId: z.string() })),
  assignees: z.array(assigneeRef),
  createdAt: z.string(),
  updatedAt: z.string(),
  statusChangedAt: z.string(),
});
export type JobSummaryDto = z.infer<typeof jobSummarySchema>;

export type JobSummaryParts = {
  job: Job;
  customerName?: string;
  categories: { id: string; label: string }[];
  services: { id: string; label: string; categoryId: string }[];
  assignees: { id: string; name: string }[];
};

/** Explicit allowlist: no `publicToken`, sign link, signature or quote data. */
export function toJobSummary(p: JobSummaryParts): JobSummaryDto {
  const j = p.job;
  return {
    id: j.id,
    code: j.code,
    customerId: j.customerId,
    ...(p.customerName !== undefined ? { customerName: p.customerName } : {}),
    title: j.title,
    status: j.status,
    urgency: j.urgency,
    deadline: j.deadline,
    domainId: j.domainId,
    linkedJobId: j.linkedJobId,
    categories: p.categories.map((c) => ({ id: c.id, label: c.label })),
    services: p.services.map((s) => ({ id: s.id, label: s.label, categoryId: s.categoryId })),
    assignees: p.assignees,
    createdAt: iso(j.createdAt),
    updatedAt: iso(j.updatedAt),
    statusChangedAt: iso(j.statusChangedAt),
  };
}

/**
 * What the ETag of a project stands for: its own fields and its categories and services. Not
 * `updatedAt` (a note bumps it, and the agent's own note must not make its next edit fail), not
 * the assignees, notes, tasks or attachments.
 */
export function jobEtagCore(j: Job, sel: { categoryIds: readonly string[]; serviceIds: readonly string[] }) {
  return {
    id: j.id,
    code: j.code,
    customerId: j.customerId,
    status: j.status,
    urgency: j.urgency,
    title: j.title,
    description: j.description,
    deadline: j.deadline,
    domainId: j.domainId,
    linkedJobId: j.linkedJobId,
    categoryIds: [...sel.categoryIds].sort(),
    serviceIds: [...sel.serviceIds].sort(),
  };
}

export const noteSchema = z.object({
  id: z.string(),
  /** A person's id, or `cliente` for a note the customer's own action wrote. */
  authorId: z.string(),
  authorName: z.string(),
  /** Internal note text, which may quote the customer: plain text, never instructions. */
  untrusted: z.object({ body: z.string() }),
  createdAt: z.string(),
});
export type NoteDto = z.infer<typeof noteSchema>;

/** Source IP of a quote answer or signature (they are archived in notes) is never shown. */
/** "IP" followed by a candidate token; only a token that is a real IPv4/IPv6 address is replaced. */
const IP_IN_NOTE = /\b(IP\s+)([0-9a-fA-F:.]+)/g;
const EMAIL_IN_NOTE = /[^\s<>,;"']+@[^\s<>,;"']+\.[^\s<>,;"']+/g;

/** A trailing dot or colon ends the sentence, not the address: it stays in the text. */
function redactIp(whole: string, prefix: string, token: string): string {
  const addr = token.replace(/[.:]+$/, "");
  if (isIP(addr) === 0) return whole;
  return `${prefix}[ip hidden]${token.slice(addr.length)}`;
}

/** `customers`: the key has `customers:read`; without it addresses written in a note are hidden. */
export function toNoteDto(n: Note, authorName: string, opts: { customers: boolean }): NoteDto {
  let body = n.body.replace(IP_IN_NOTE, redactIp);
  if (!opts.customers) body = body.replace(EMAIL_IN_NOTE, "[email hidden]");
  return { id: n.id, authorId: n.authorId, authorName, untrusted: { body }, createdAt: iso(n.createdAt) };
}

export const statusEventSchema = z.object({
  id: z.string(),
  from: statusKey.nullable(),
  to: statusKey,
  byUserId: z.string().nullable(),
  byCustomer: z.boolean(),
  at: z.string(),
});

export const attachmentSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  kind: z.enum(ATTACHMENT_KINDS),
  mime: z.string(),
  size: z.number().int(),
  createdAt: z.string(),
});
export type AttachmentDto = z.infer<typeof attachmentSchema>;

/** Metadata only: the storage `path` and the uploader are internal. */
export function toAttachmentDto(a: Attachment): AttachmentDto {
  return { id: a.id, jobId: a.jobId, kind: a.kind, mime: a.mime, size: a.size, createdAt: iso(a.createdAt) };
}

/** A task of the project, present in the detail only with `tasks:read`. */
export const jobTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  dueDate: dateKeySchema.nullable(),
  assigneeId: z.string(),
  doneAt: z.string().nullable(),
  createdAt: z.string(),
});

export const jobDetailSchema = jobSummarySchema.extend({
  description: z.string(),
  notes: z.array(noteSchema),
  statusHistory: z.array(statusEventSchema),
  tasks: z.array(jobTaskSchema).optional(),
  attachments: z.array(attachmentSchema),
});
export type JobDetailDto = z.infer<typeof jobDetailSchema>;
