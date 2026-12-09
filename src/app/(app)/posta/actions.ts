"use server";

/**
 * What the mail client does to messages. Every action checks the session; the services check the
 * access to each mailbox. Nothing here revalidates: the client updates itself and listens to the
 * live events.
 */
import { getDb } from "@/db/client";
import type { Category, Priority } from "@/domain/mail/types";
import { getLocale, getT } from "@/i18n/server";
import mailCompose from "@/i18n/messages/mail-compose";
import { requireUser, type SessionUser } from "@/lib/session";
import { retriage } from "@/server/ai/triage";
import { userMessage } from "@/server/errors";
import {
  archive,
  deleteForever,
  markNotSpam,
  markRead,
  markSpam,
  moveTo,
  setFlagged,
  setTriageOverride,
  snooze,
  trash,
  type ActionResult,
} from "@/server/mail/actions";
import { setSenderImages } from "@/server/mail/body";
import { requireMessage } from "@/server/mail/message-access";

type Fail = { ok: false; error: string };
export type MailActionResult = { ok: true; done: string[]; failed: ActionResult["failed"] } | Fail;
export type SimpleResult = { ok: true } | Fail;

const bad = async (): Promise<Fail> => ({ ok: false, error: (await getT(mailCompose))("errors.badRequest") });
const MAX_IDS = 500;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= MAX_IDS && v.every(isId);

async function onMessages(
  ids: unknown,
  context: string,
  run: (user: SessionUser, ids: string[]) => Promise<ActionResult>,
): Promise<MailActionResult> {
  const user = await requireUser();
  if (!isIds(ids)) return bad();
  try {
    const result = await run(user, ids);
    return { ok: true, done: result.ok, failed: result.failed };
  } catch (e) {
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

export async function markReadAction(ids: string[], seen: boolean): Promise<MailActionResult> {
  return onMessages(ids, "posta:letto", (user, list) => markRead(getDb(), user, list, seen === true));
}

export async function setFlaggedAction(ids: string[], flagged: boolean): Promise<MailActionResult> {
  return onMessages(ids, "posta:stella", (user, list) => setFlagged(getDb(), user, list, flagged === true));
}

export async function archiveAction(ids: string[]): Promise<MailActionResult> {
  return onMessages(ids, "posta:archivia", (user, list) => archive(getDb(), user, list));
}

export async function trashAction(ids: string[]): Promise<MailActionResult> {
  return onMessages(ids, "posta:elimina", (user, list) => trash(getDb(), user, list));
}

export async function deleteForeverAction(ids: string[]): Promise<MailActionResult> {
  return onMessages(ids, "posta:elimina-per-sempre", (user, list) => deleteForever(getDb(), user, list));
}

/** `target`: a folder id of the message's mailbox, or a special use (`inbox`, `archive`…). */
export async function moveAction(ids: string[], target: string): Promise<MailActionResult> {
  if (!isId(target)) return bad();
  return onMessages(ids, "posta:sposta", (user, list) => moveTo(getDb(), user, list, target));
}

export async function spamAction(ids: string[]): Promise<MailActionResult> {
  return onMessages(ids, "posta:spam", (user, list) => markSpam(getDb(), user, list));
}

export async function notSpamAction(ids: string[]): Promise<MailActionResult> {
  return onMessages(ids, "posta:non-spam", (user, list) => markNotSpam(getDb(), user, list));
}

/** `until`: epoch ms, or null to bring the conversations back now. */
export async function snoozeAction(ids: string[], until: number | null): Promise<MailActionResult> {
  if (until !== null && (typeof until !== "number" || !Number.isFinite(until))) return bad();
  return onMessages(ids, "posta:rimanda", (user, list) => snooze(getDb(), user, list, until === null ? null : new Date(until)));
}

export async function correctTriageAction(ids: string[], change: { category?: Category; priority?: Priority }): Promise<MailActionResult> {
  if (!change || typeof change !== "object") return bad();
  const { category, priority } = change;
  return onMessages(ids, "posta:correggi", (user, list) => setTriageOverride(getDb(), user, list, { category, priority }));
}

export async function retriageAction(messageId: string): Promise<SimpleResult> {
  const user = await requireUser();
  if (!isId(messageId)) return bad();
  try {
    await retriage(getDb(), user, messageId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "posta:smista", await getLocale()) };
  }
}

/** «Sempre da questo mittente»: the address comes from the stored message, never from the browser. */
export async function alwaysShowImagesAction(messageId: string): Promise<SimpleResult> {
  const user = await requireUser();
  if (!isId(messageId)) return bad();
  try {
    const db = getDb();
    const { message } = requireMessage(db, user, messageId);
    setSenderImages(db, message.fromAddress, true);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "posta:immagini", await getLocale()) };
  }
}
