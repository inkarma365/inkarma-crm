"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/mail/settings/logic";
import type { Cleanup } from "@/components/mail/subscriptions/logic";
import { getDb, type Db } from "@/db/client";
import { UNSUBSCRIBE_METHODS, type UnsubscribeMethod } from "@/domain/mail/types";
import { getLocale } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { z } from "@/lib/zod-it";
import { userMessage } from "@/server/errors";
import type { MailUser } from "@/server/mail/access";
import { renderErrorRef } from "@/server/mail/refs";
import {
  blockSender,
  bulkCleanup,
  confirmUnsubscribe,
  keepSubscription,
  unsubscribe,
  type SubscriptionRef,
} from "@/server/mail/unsubscribe";

const refSchema = z.object({ accountId: z.string().min(1).max(64), key: z.string().min(1).max(1000) });
const methodSchema = z.enum(UNSUBSCRIBE_METHODS).optional();
const cleanupSchema = z.enum(["archive", "trash"]).optional();

// every server function checks the user's access to the mailbox
async function attempt<T extends object = object>(context: string, fn: (user: MailUser, db: Db) => T | Promise<T>): Promise<ActionState<T>> {
  const user = await requireUser();
  try {
    const data = await fn(user, getDb());
    revalidatePath("/posta", "layout");
    return { ok: true, ...data };
  } catch (e) {
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

export type UnsubscribeOutcome = {
  failed: boolean;
  message: string;
  cleanup?: { ok: number; failed: number };
};

/** One sender. The clean-up runs only when the unsubscribe did not fail. */
export async function unsubscribeAction(
  ref: SubscriptionRef,
  options: { method?: UnsubscribeMethod; mailtoTo?: string; cleanup?: Cleanup } = {},
): Promise<ActionState<UnsubscribeOutcome>> {
  return attempt("mail:unsubscribe", async (user, db) => {
    const target = refSchema.parse(ref);
    const cleanup = cleanupSchema.parse(options.cleanup);
    const result = await unsubscribe(db, user, {
      ...target,
      method: methodSchema.parse(options.method),
      mailtoTo: z.string().max(320).optional().parse(options.mailtoTo),
    });
    const failed = result.status === "errore";
    const message = renderErrorRef(result.messageRef, result.message, await getLocale());
    if (failed || !cleanup) return { failed, message };
    const done = await bulkCleanup(db, user, { ...target, action: cleanup });
    return { failed, message, cleanup: { ok: done.ok.length, failed: done.failed.length } };
  });
}

export async function confirmUnsubscribeAction(ref: SubscriptionRef, done: boolean): Promise<ActionState> {
  return attempt("mail:unsubscribe-confirm", (user, db) => {
    confirmUnsubscribe(db, user, refSchema.parse(ref), !!done);
    return {};
  });
}

export async function keepSubscriptionAction(ref: SubscriptionRef): Promise<ActionState> {
  return attempt("mail:subscription-keep", (user, db) => {
    keepSubscription(db, user, refSchema.parse(ref));
    return {};
  });
}

export async function blockSenderAction(ref: SubscriptionRef): Promise<ActionState> {
  return attempt("mail:subscription-block", (user, db) => {
    blockSender(db, user, refSchema.parse(ref));
    return {};
  });
}
