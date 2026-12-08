"use server";

/**
 * Server actions of the support desk. They only wrap `server/tickets/staff.ts` and C's reply/AI
 * functions: every check (access, status rules, locks) lives there. Notices (push) are sent after the
 * change is committed. Errors reach the screen as Italian messages, never raw.
 */
import { revalidatePath } from "next/cache";
import { getLocale } from "@/i18n/server";
import ticketsActions from "@/i18n/messages/tickets-actions";
import { getDb, type Db } from "@/db/client";
import { requireUser, type SessionUser } from "@/lib/session";
import type { DraftTone } from "@/domain/mail/types";
import type { TicketCategory, TicketPriority, TicketStatus } from "@/domain/tickets/types";
import { getDeps } from "@/server/deps";
import { userError, userMessage } from "@/server/errors";
import { STALE_DRAFT, discardDraft, getDraft, updateDraft } from "@/server/mail/drafts";
import { findTicket, notifyTicket, type TicketNotice } from "@/server/tickets/core";
import { generateTicketDraft, retriageTicket } from "@/server/tickets/ai";
import { assertTicketDraft, cancelTicketReply, openReplyDraft, retryTicketReply, sendTicketReply, stripReplyFooter, ticketReplyFooter, type ReplyAfter } from "@/server/tickets/replies";
import {
  addNote,
  bulkUpdate,
  createTicketTask,
  markSpam,
  mergePreview,
  mergeTickets,
  notSpam,
  updateTicketFields,
  type BulkAction,
  type FieldsPatch,
  type MergePreview,
} from "@/server/tickets/staff";
import { toReplyDraft, type ReplyDraftDto } from "@/server/tickets/staff-reply";

export type Done<T = object> = ({ ok: true } & T) | { ok: false; error: string; stale?: boolean };

async function run<T extends object>(context: string, fn: (db: Db, user: SessionUser) => Promise<T> | T): Promise<Done<T>> {
  const user = await requireUser();
  try {
    const out = await fn(getDb(), user);
    return { ok: true, ...out };
  } catch (e) {
    const stale = e instanceof Error && e.message === STALE_DRAFT;
    const error = userMessage(e, context, await getLocale());
    return { ok: false, error, ...(stale ? { stale: true } : {}) };
  }
}

async function send(db: Db, notices: TicketNotice[]): Promise<void> {
  for (const n of notices) await notifyTicket(db, n);
}

const refresh = (code?: string) => {
  revalidatePath("/assistenza");
  if (code) revalidatePath(`/assistenza/${code}`);
};

// ── Fields ───────────────────────────────────────────────────────────────────────────────────

export type TicketPatchInput = {
  subject?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  category?: TicketCategory;
  assigneeId?: string | null;
  tags?: string[];
  customerId?: string | null;
  jobId?: string | null;
  domain?: string;
};

export async function updateTicketAction(ticket: string, patch: TicketPatchInput): Promise<Done> {
  return run("assistenza/campi", async (db, user) => {
    const { notices } = updateTicketFields(db, user, ticket, patch as FieldsPatch);
    await send(db, notices);
    refresh(ticket);
    return {};
  });
}

export async function addNoteAction(ticket: string, body: string): Promise<Done> {
  return run("assistenza/nota", (db, user) => {
    addNote(db, user, ticket, body);
    refresh(ticket);
    return {};
  });
}

export async function mergeAction(ticket: string, target: string): Promise<Done<{ code: string }>> {
  return run("assistenza/unisci", async (db, user) => {
    const code = target.trim().replace(/^#/, "");
    if (!code) throw userError(ticketsActions, "codeMissing");
    const found = findTicket(db, code);
    if (!found) throw userError(ticketsActions, "codeUnknown");
    const { target: t } = await mergeTickets(db, user, ticket, found.id);
    refresh(ticket);
    return { code: `T-${t.number}` };
  });
}

export async function mergePreviewAction(ticket: string, target: string): Promise<Done<{ preview: MergePreview }>> {
  return run("assistenza/anteprima-unione", (db, user) => {
    const code = target.trim().replace(/^#/, "");
    if (!code) throw userError(ticketsActions, "codeMissing");
    const found = findTicket(db, code);
    if (!found) throw userError(ticketsActions, "codeUnknown");
    return { preview: mergePreview(db, user, ticket, found.id) };
  });
}

export async function spamAction(ticket: string, block?: "email" | "dominio"): Promise<Done> {
  return run("assistenza/spam", (db, user) => {
    markSpam(db, user, ticket, block ? { block } : {});
    refresh(ticket);
    return {};
  });
}

export async function notSpamAction(ticket: string): Promise<Done> {
  return run("assistenza/non-spam", (db, user) => {
    notSpam(db, user, ticket);
    refresh(ticket);
    return {};
  });
}

export async function createTaskAction(ticket: string): Promise<Done<{ title: string }>> {
  return run("assistenza/attivita", (db, user) => {
    const task = createTicketTask(db, user, ticket, getDeps());
    revalidatePath("/attivita");
    return { title: task.title };
  });
}

export async function bulkAction(ids: string[], action: BulkAction): Promise<Done<{ done: number; failed: { id: string; error: string }[] }>> {
  return run("assistenza/massa", async (db, user) => {
    const r = bulkUpdate(db, user, ids, action);
    await send(db, r.notices);
    refresh();
    return { done: r.done.length, failed: r.failed };
  });
}

export async function retriageAction(ticket: string): Promise<Done> {
  return run("assistenza/rianalizza", (db, user) => {
    const t = findTicket(db, ticket);
    if (!t) throw userError(ticketsActions, "notFound");
    if (t.status === "da_confermare") throw userError(ticketsActions, "unconfirmed");
    retriageTicket(db, user, t.id);
    refresh(ticket);
    return {};
  });
}

// ── Reply composer ───────────────────────────────────────────────────────────────────────────

function dto(db: Db, user: SessionUser, ticketId: string, draftId: string): ReplyDraftDto {
  const t = findTicket(db, ticketId);
  if (!t) throw userError(ticketsActions, "notFound");
  return toReplyDraft(t, getDraft(db, user, draftId));
}

/** Gets or creates the ticket's open reply draft. */
export async function openReplyAction(ticket: string): Promise<Done<{ draft: ReplyDraftDto }>> {
  return run("assistenza/bozza", (db, user) => {
    const d = openReplyDraft(db, user, ticket);
    return { draft: dto(db, user, ticket, d.id) };
  });
}

/** Saves the text of the reply (the portal footer is added here, never typed). */
export async function saveReplyAction(ticket: string, draftId: string, version: number, text: string): Promise<Done<{ draft: ReplyDraftDto }>> {
  return run("assistenza/salva", (db, user) => {
    assertTicketDraft(db, user, ticket, draftId);
    const t = findTicket(db, ticket)!;
    const clean = stripReplyFooter(text);
    const body = `${clean}\n\n${ticketReplyFooter(t)}`;
    updateDraft(db, user, draftId, version, { body });
    return { draft: dto(db, user, ticket, draftId) };
  });
}

export async function generateReplyAction(ticket: string, input: { instructions?: string; tone?: DraftTone }): Promise<Done<{ draft: ReplyDraftDto }>> {
  return run("assistenza/bozza-ai", async (db, user) => {
    const d = await generateTicketDraft(db, user, ticket, input);
    return { draft: dto(db, user, ticket, d.id) };
  });
}

/** Sends: the text on screen is saved first, so nothing is approved that the person did not see. */
export async function sendReplyAction(input: { ticket: string; draftId: string; version: number; text: string; after: ReplyAfter }): Promise<Done<{ draft: ReplyDraftDto; status: TicketStatus }>> {
  return run("assistenza/invia", (db, user) => {
    assertTicketDraft(db, user, input.ticket, input.draftId);
    const t0 = findTicket(db, input.ticket)!;
    const clean = stripReplyFooter(input.text);
    if (!clean) throw userError(ticketsActions, "replyEmpty");
    const saved = updateDraft(db, user, input.draftId, input.version, { body: `${clean}\n\n${ticketReplyFooter(t0)}` });
    const r = sendTicketReply(db, user, { ticketId: t0.id, draftId: input.draftId, version: saved.version, after: input.after });
    refresh(input.ticket);
    return { draft: toReplyDraft(r.ticket, r.draft), status: r.ticket.status };
  });
}

export async function cancelReplyAction(ticket: string, draftId: string): Promise<Done<{ draft: ReplyDraftDto }>> {
  return run("assistenza/annulla", (db, user) => {
    const d = cancelTicketReply(db, user, ticket, draftId);
    refresh(ticket);
    return { draft: dto(db, user, ticket, d.id) };
  });
}

export async function retryReplyAction(ticket: string, draftId: string): Promise<Done<{ draft: ReplyDraftDto }>> {
  return run("assistenza/riprova", (db, user) => {
    const d = retryTicketReply(db, user, ticket, draftId);
    refresh(ticket);
    return { draft: dto(db, user, ticket, d.id) };
  });
}

/** A draft thrown away from the composer («Scarta»): only an unsent draft of this ticket. */
export async function discardReplyAction(ticket: string, draftId: string): Promise<Done> {
  return run("assistenza/scarta", async (db, user) => {
    assertTicketDraft(db, user, ticket, draftId);
    await discardDraft(db, user, draftId);
    return {};
  });
}
