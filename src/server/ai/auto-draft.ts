/**
 * Drafts the assistant prepares on its own after the triage (DESIGN «Bozze automatiche»): they wait
 * for approval like any other. Never more than one automatic draft per thread.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiRun, mailAccount, mailDraft, mailFolder, mailMessage, mailRule } from "@/db/schema";
import { normalizeEmail } from "@/domain/mail/addresses";
import { matchRules } from "@/domain/mail/rules";
import type { DraftStatus } from "@/domain/mail/types";
import { getSettings } from "@/server/settings";
import { ownAddresses, type MessageRow } from "./context";
import { llmOf, type AiDeps } from "./deps";
import { draftErrorMessage, writeDraft } from "./draft-generate";
import { budgetState } from "./usage";

/** The identity automatic work runs as; the draft it creates has no owner (`createdById` null). */
export const SYSTEM_USER = { id: "system", role: "admin" } as const;

const OPEN: DraftStatus[] = ["generazione", "da_approvare", "bozza", "programmata", "in_invio", "errore"];

export function ruleSubject(m: MessageRow, category: MessageRow["category"] = m.category) {
  return {
    accountId: m.accountId,
    fromAddress: m.fromAddress,
    fromName: m.fromName,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    listId: m.listId,
    category,
  };
}

/** The thread already has an automatic draft (even one thrown away), or one still being worked on. */
function threadHasDraft(db: Db, m: MessageRow): boolean {
  const drafts = db
    .select({ status: mailDraft.status, origin: mailDraft.origin, createdById: mailDraft.createdById })
    .from(mailDraft)
    .where(and(eq(mailDraft.accountId, m.accountId), eq(mailDraft.threadId, m.threadId)))
    .all();
  if (drafts.some((d) => OPEN.includes(d.status) || (d.origin === "ai" && d.createdById === null))) return true;
  // sent and discarded drafts are cleaned up after a week: the record of the call stays
  const ids = db
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .where(and(eq(mailMessage.accountId, m.accountId), eq(mailMessage.threadId, m.threadId)));
  return !!db
    .select({ id: aiRun.id })
    .from(aiRun)
    .where(and(eq(aiRun.kind, "bozza"), isNull(aiRun.userId), eq(aiRun.status, "ok"), inArray(aiRun.messageId, ids)))
    .get();
}

/** Whether this message gets an automatic draft. */
export function wantsAutoDraft(db: Db, messageId: string, now: Date): boolean {
  const m = db.select().from(mailMessage).where(eq(mailMessage.id, messageId)).get();
  if (!m || !m.needsReply || m.answered || m.draft) return false;
  if (m.category === "spam" || m.category === "phishing") return false;
  if (m.triageSource !== "utente" && (m.triage?.isSpam || m.triage?.isPhishing)) return false;
  // a person already handled this message by correcting it: they answer it when they want to
  if (m.triageSource === "utente") return false;
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, m.accountId)).get();
  if (!account?.enabled || !account.aiEnabled || account.autoDraft === "mai") return false;
  if ((m.priority ?? 0) < (account.autoDraft === "importanti" ? 2 : 1)) return false;
  const folder = db.select({ specialUse: mailFolder.specialUse }).from(mailFolder).where(eq(mailFolder.id, m.folderId)).get();
  if (folder?.specialUse !== "inbox") return false;
  if (ownAddresses(db).has(normalizeEmail(m.fromAddress))) return false;
  if (matchRules(db.select().from(mailRule).all(), ruleSubject(m)).actions.noAutoDraft) return false;
  if (threadHasDraft(db, m)) return false;
  return !budgetState(db, getSettings(db), now).exceeded;
}

/** The new draft's id, or null when none was due or it failed. Never throws. */
export async function maybeAutoDraft(db: Db, messageId: string, deps: AiDeps): Promise<string | null> {
  try {
    if (!llmOf(deps) || !wantsAutoDraft(db, messageId, deps.now())) return null;
    const done = await writeDraft(db, SYSTEM_USER, { messageId, kind: "risposta" }, deps, () => {}, { automatic: true });
    return done.draftId;
  } catch (e) {
    draftErrorMessage(e); // logs what is unexpected
    return null;
  }
}
