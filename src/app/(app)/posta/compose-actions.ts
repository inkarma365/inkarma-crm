"use server";

/**
 * Server actions of the composer, the assistant panel and the approval desk. They only wrap the
 * draft functions: every check (access, version, status) lives in `server/mail/drafts.ts`, and
 * nothing here sends — `approveDraftAction` schedules, the worker sends.
 *
 * No `revalidatePath`: the screens keep their own state, and an autosave must not re-render the page.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { composeContext } from "@/components/mail/compose/context";
import type { ComposeContext, DraftReply, DraftView, Failure, ModelChoice } from "@/components/mail/compose/types";
import { getDb, type Db } from "@/db/client";
import { mailDraft, mailMessage } from "@/db/schema";
import { DRAFT_KINDS, type DraftKind } from "@/domain/mail/types";
import type { DraftUpdateInput } from "@/domain/mail/validation";
import { getLocale } from "@/i18n/server";
import mailCompose from "@/i18n/messages/mail-compose";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { requireUser, type SessionUser } from "@/lib/session";
import { listModels } from "@/server/ai/models";
import { userError, userMessage, UserError } from "@/server/errors";
import { accessibleAccountIds } from "@/server/mail/access";
import {
  approveDraft,
  cancelSend,
  createDraft,
  discardDraft,
  getDraft,
  listDrafts,
  retrySend,
  STALE_DRAFT,
  updateDraft,
} from "@/server/mail/drafts";

const reply = (draft: DraftView): DraftReply => ({ ok: true, draft, now: Date.now() });

/** `stale`: the error is the server's «modified elsewhere», whatever language it is shown in. */
async function failure(e: unknown, context: string): Promise<Failure> {
  const error = userMessage(e, context, await getLocale());
  return { ok: false, error, ...(e instanceof UserError && e.message === STALE_DRAFT ? { stale: true } : {}) };
}

async function wrap(context: string, run: (db: Db, user: SessionUser) => DraftView): Promise<DraftReply> {
  const user = await requireUser();
  try {
    return reply(run(getDb(), user));
  } catch (e) {
    return await failure(e, context);
  }
}

/** The draft to show under an email: the given one, else the latest open draft of the conversation. */
export async function draftPanelAction(input: {
  messageId: string;
  threadId: string;
  draftId?: string;
}): Promise<{ ok: true; context: ComposeContext; draft: DraftView | null; now: number } | Failure> {
  const user = await requireUser();
  try {
    const db = getDb();
    let id: string | undefined = input.draftId;
    if (!id) {
      const open = listDrafts(db, user)
        .filter((d) => d.threadId === input.threadId || d.replyToMessageId === input.messageId)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      id = open[0]?.id;
    }
    return { ok: true, context: composeContext(db, user), draft: id ? getDraft(db, user, id) : null, now: Date.now() };
  } catch (e) {
    return await failure(e, "posta/bozza");
  }
}

/**
 * Opens a composer: the given draft, an open draft of the same kind for that email, or a new one
 * (`created`, so that closing it untouched can throw it away).
 */
export async function openDraftAction(input: {
  kind: DraftKind;
  accountId?: string;
  replyToMessageId?: string;
  draftId?: string;
}): Promise<{ ok: true; context: ComposeContext; draft: DraftView; created: boolean; now: number } | Failure> {
  const user = await requireUser();
  try {
    const db = getDb();
    const context = composeContext(db, user);
    const done = (draft: DraftView, created: boolean) => ({ ok: true as const, context, draft, created, now: Date.now() });
    if (input.draftId) return done(getDraft(db, user, input.draftId), false);

    const kind = DRAFT_KINDS.includes(input.kind) ? input.kind : "nuova";
    const mine = accessibleAccountIds(db, user);
    let accountId = input.accountId && mine.includes(input.accountId) ? input.accountId : undefined;
    if (kind !== "nuova") {
      const message = input.replyToMessageId
        ? db.select({ accountId: mailMessage.accountId }).from(mailMessage).where(eq(mailMessage.id, input.replyToMessageId)).get()
        : undefined;
      if (!message || !mine.includes(message.accountId)) throw userError(mailErrors, "message.notFound");
      // a reply leaves from the mailbox that received the email
      accountId ??= message.accountId;
      const open = db
        .select({ id: mailDraft.id })
        .from(mailDraft)
        .where(
          and(
            eq(mailDraft.replyToMessageId, input.replyToMessageId!),
            eq(mailDraft.kind, kind),
            inArray(mailDraft.accountId, mine),
            inArray(mailDraft.status, ["bozza", "da_approvare", "errore"]),
          ),
        )
        .orderBy(desc(mailDraft.updatedAt))
        .get();
      if (open) return done(getDraft(db, user, open.id), false);
    }
    accountId ??= context.accounts.find((a) => a.enabled)?.id ?? context.accounts[0]?.id;
    if (!accountId) throw userError(mailCompose, "errors.noMailbox");
    return done(createDraft(db, user, { accountId, kind, replyToMessageId: input.replyToMessageId ?? null }), true);
  } catch (e) {
    return await failure(e, "posta/scrivi");
  }
}

export async function loadDraftAction(id: string): Promise<DraftReply> {
  return wrap("posta/bozza", (db, user) => getDraft(db, user, id));
}

export async function saveDraftAction(id: string, version: number, patch: Omit<DraftUpdateInput, "version">): Promise<DraftReply> {
  return wrap("posta/salva-bozza", (db, user) => updateDraft(db, user, id, version, patch));
}

/** «Approva e invia» (and «Invia più tardi» with `sendAt`, epoch ms). */
export async function approveDraftAction(id: string, version: number, sendAt?: number): Promise<DraftReply> {
  return wrap("posta/approva", (db, user) =>
    approveDraft(db, user, id, version, sendAt === undefined ? {} : { sendAt: new Date(sendAt) }),
  );
}

export async function cancelSendAction(id: string): Promise<DraftReply> {
  return wrap("posta/annulla-invio", (db, user) => cancelSend(db, user, id));
}

export async function retrySendAction(id: string): Promise<DraftReply> {
  return wrap("posta/riprova-invio", (db, user) => retrySend(db, user, id));
}

export async function discardDraftAction(id: string): Promise<{ ok: true } | Failure> {
  const user = await requireUser();
  try {
    await discardDraft(getDb(), user, id);
    return { ok: true };
  } catch (e) {
    return await failure(e, "posta/scarta");
  }
}

/** The drafts waiting for approval, for the desk to refresh itself. */
export async function listQueueAction(): Promise<{ ok: true; drafts: DraftView[]; now: number } | Failure> {
  const user = await requireUser();
  try {
    return { ok: true, drafts: listDrafts(getDb(), user, { status: "da_approvare" }), now: Date.now() };
  } catch (e) {
    return await failure(e, "posta/approvare");
  }
}

/** The models offered for one draft. */
export async function listDraftModelsAction(): Promise<{ ok: true; models: ModelChoice[] } | Failure> {
  await requireUser();
  try {
    const models = await listModels();
    return { ok: true, models: models.map((m) => ({ id: m.id, name: m.name })) };
  } catch (e) {
    return await failure(e, "posta/modelli");
  }
}
