/**
 * What a person can do with a mass-mail sender (docs/posta/DESIGN.md «Iscrizioni»). SERVER ONLY.
 * A subscription is `(mailbox, key)`: the List-Id, else `from:<address>`.
 *
 * The `mailto:` unsubscribe is the one email sent without a draft approval: it only happens on the
 * explicit action of a person (checked here), who is recorded in `actedById`.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, notInArray, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailAccount, mailFolder, mailMessage, mailRule, mailSubscription } from "@/db/schema";
import { bestUnsubscribeMethod, parseListUnsubscribe } from "@/domain/mail/unsubscribe";
import type { SubscriptionStatus, UnsubscribeMailto, UnsubscribeMethod, UnsubscribeMethods } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref as messageRef } from "@/i18n/ref";
import { tFor } from "@/i18n/translate";
import { UserError, userError, userMessage } from "@/server/errors";
import { errorRef, type ErrorRef } from "./refs";
import { assertAccountAccess, userLocale, type MailUser } from "./access";
import { getAccountCredentials } from "./accounts";
import { assertPerson } from "./drafts";
import { inChunks, mailActions, type ActionResult, type MailActionsPort } from "./rules-service";
import { composeMail, newMessageId } from "./send/compose";
import { getSmtpPort, type SmtpPort } from "./send/smtp";
import { oneClickUnsubscribe, type OneClickOptions } from "./unsubscribe-http";

// Italian texts shown in the list; the thrown errors and results also carry a ref to the same keys.
const italian = tFor(mailErrors, "it");
export const SPAM_REFUSAL = italian("unsubscribe.spamRefusal");
export const SUBSCRIPTION_NOT_FOUND = italian("unsubscribe.notFound");

export type SubscriptionRef = { accountId: string; key: string };

export type UnsubscribeDeps = {
  now?: () => Date;
  smtp?: SmtpPort;
  oneClick?: OneClickOptions;
  secretsKey?: string;
};

type MessageRow = typeof mailMessage.$inferSelect;
type SubscriptionRow = typeof mailSubscription.$inferSelect;

const fromKey = (key: string) => (key.startsWith("from:") ? key.slice("from:".length) : null);

function ofList(ref: SubscriptionRef) {
  const address = fromKey(ref.key);
  return and(
    eq(mailMessage.accountId, ref.accountId),
    address !== null
      ? and(eq(mailMessage.fromAddress, address), or(isNull(mailMessage.listId), eq(mailMessage.listId, "")))
      : eq(mailMessage.listId, ref.key),
  );
}

/** Newest first, received mail only (never our Sent and Drafts). */
function listMail(db: Db, ref: SubscriptionRef) {
  return db
    .select({ message: mailMessage, folder: mailFolder.specialUse })
    .from(mailMessage)
    .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
    .where(and(ofList(ref), notInArray(mailFolder.specialUse, ["sent", "drafts"])))
    .orderBy(desc(mailMessage.receivedAt))
    .all();
}

/** Why unsubscribing would only tell a spammer the address is alive; null when it is fine. */
export function spamRefusal(
  message: Pick<MessageRow, "category" | "auth" | "triage" | "triageSource">,
  folder?: string,
): string | null {
  const flagged =
    message.category === "spam" ||
    message.category === "phishing" ||
    // the assistant's verdict, unless a person corrected it
    (message.triageSource !== "utente" && (message.triage?.isSpam || message.triage?.isPhishing)) ||
    folder === "junk" ||
    message.auth?.dkim === "fail";
  return flagged ? SPAM_REFUSAL : null;
}

export type UnsubscribeInfo = {
  fromName: string;
  fromAddress: string;
  listId: string | null;
  methods: UnsubscribeMethods;
  /** The one `unsubscribe` picks by itself. */
  method: UnsubscribeMethod | null;
  /** What the `mailto` method would send, for the confirmation. */
  mailto: Required<UnsubscribeMailto> | null;
  refusal: string | null;
  subscription: SubscriptionRow | undefined;
};

/** The email the `mailto` method sends. */
/**
 * The email sent for a `mailto:` unsubscribe. The body is always «unsubscribe»: the sender's own
 * `body=` could make our mailbox say anything (the dialog shows only recipient and subject).
 */
export const mailtoMessage = (m: UnsubscribeMailto): Required<UnsubscribeMailto> => ({
  to: m.to,
  subject: m.subject || "unsubscribe",
  body: "unsubscribe",
});

/** A `mailto` unsubscribe sent this recently is not sent again (two tabs, a double click). */
const MAILTO_RESEND_MS = 10 * 60_000;

/** What is known about a subscription (also what the confirmation dialog shows). */
export function unsubscribeInfo(db: Db, user: MailUser, ref: SubscriptionRef): UnsubscribeInfo {
  assertAccountAccess(db, user, ref.accountId);
  const mail = listMail(db, ref);
  const subscription = db
    .select()
    .from(mailSubscription)
    .where(and(eq(mailSubscription.accountId, ref.accountId), eq(mailSubscription.key, ref.key)))
    .get();
  const latest = mail[0];
  if (!latest && !subscription) throw userError(mailErrors, "unsubscribe.notFound");
  const header = mail.find((m) => m.message.listUnsubscribe)?.message;
  const methods = header
    ? parseListUnsubscribe(header.listUnsubscribe, header.listUnsubscribePost)
    : (subscription?.methods ?? {});
  return {
    fromName: latest?.message.fromName ?? subscription!.fromName,
    fromAddress: latest?.message.fromAddress ?? subscription!.fromAddress,
    listId: fromKey(ref.key) === null ? ref.key : null,
    methods,
    method: bestUnsubscribeMethod(methods),
    mailto: methods.mailto ? mailtoMessage(methods.mailto) : null,
    refusal: latest ? spamRefusal(latest.message, latest.folder) : null,
    subscription,
  };
}

function save(db: Db, ref: SubscriptionRef, info: UnsubscribeInfo, patch: Partial<typeof mailSubscription.$inferInsert>) {
  const identity = { fromName: info.fromName, fromAddress: info.fromAddress, listId: info.listId, methods: info.methods };
  db.insert(mailSubscription)
    .values({ id: randomUUID(), accountId: ref.accountId, key: ref.key, ...identity, ...patch })
    .onConflictDoUpdate({ target: [mailSubscription.accountId, mailSubscription.key], set: { ...identity, ...patch } })
    .run();
}

export type UnsubscribeResult = {
  status: SubscriptionStatus;
  method: UnsubscribeMethod;
  /** Outcome to show in the row. */
  message: string;
  /** The same outcome as a reference, for the user's language (`renderErrorRef`). */
  messageRef?: ErrorRef;
  /** Page to open in a new tab (link method, or a way out when one-click fails). */
  openUrl?: string;
};

export async function unsubscribe(
  db: Db,
  user: MailUser,
  /** `method` and `mailtoTo`: what the person confirmed; a different situation on the server is refused. */
  input: SubscriptionRef & { method?: UnsubscribeMethod; mailtoTo?: string },
  deps: UnsubscribeDeps = {},
): Promise<UnsubscribeResult> {
  const now = deps.now ?? (() => new Date());
  const ref = { accountId: input.accountId, key: input.key };
  const info = unsubscribeInfo(db, user, ref);
  assertPerson(db, user);
  if (info.refusal) throw userError(mailErrors, "unsubscribe.spamRefusal");
  const method = input.method ?? info.method;
  const offered = { one_click: info.methods.oneClickUrl, mailto: info.methods.mailto, link: info.methods.httpUrl };
  if (!method || !offered[method]) throw userError(mailErrors, "unsubscribe.noMethod");
  // the stored `error` stays Italian; what goes back is in the language of the user
  const locale = userLocale(db, user.id);
  const say = tFor(mailErrors, locale);
  if (method === "mailto") {
    if (input.mailtoTo !== undefined && input.mailtoTo.toLowerCase() !== info.mailto!.to.toLowerCase()) {
      throw userError(mailErrors, "unsubscribe.senderChanged");
    }
    const last = info.subscription;
    if (last?.status === "in_corso" && last.method === "mailto" && last.actedAt && now().getTime() - last.actedAt.getTime() < MAILTO_RESEND_MS) {
      return {
        status: "in_corso",
        method,
        message: say("unsubscribe.mailAlreadySent"),
        messageRef: errorRef(messageRef(mailErrors, "unsubscribe.mailAlreadySent")),
      };
    }
  }
  const record = (status: SubscriptionStatus, error: string | null = null) =>
    save(db, ref, info, { status, method, error, actedAt: now(), actedById: user.id, seenAfterAt: null });

  if (method === "link") {
    record("da_confermare");
    return {
      status: "da_confermare",
      method,
      message: say("unsubscribe.completeOnSite"),
      messageRef: errorRef(messageRef(mailErrors, "unsubscribe.completeOnSite")),
      openUrl: info.methods.httpUrl,
    };
  }

  try {
    if (method === "one_click") {
      await oneClickUnsubscribe(info.methods.oneClickUrl!, deps.oneClick);
      record("disiscritta");
      return {
        status: "disiscritta",
        method,
        message: say("unsubscribe.done"),
        messageRef: errorRef(messageRef(mailErrors, "unsubscribe.done")),
      };
    }
    const account = db.select().from(mailAccount).where(eq(mailAccount.id, ref.accountId)).get()!;
    if (!account.enabled) throw userError(mailErrors, "drafts.accountDisabledSend");
    const content = info.mailto!;
    record("in_corso");
    const mail = await composeMail({
      from: { name: account.displayName, address: account.email },
      to: [{ name: "", address: content.to }],
      subject: content.subject,
      text: content.body,
      messageId: newMessageId(account.email),
      date: now(),
    });
    await (deps.smtp ?? getSmtpPort()).send(getAccountCredentials(db, account.id, { secretsKey: deps.secretsKey }), mail);
    return {
      status: "in_corso",
      method,
      message: say("unsubscribe.mailSent"),
      messageRef: errorRef(messageRef(mailErrors, "unsubscribe.mailSent")),
    };
  } catch (e) {
    if (!(e instanceof UserError)) {
      console.error(`[mail:unsubscribe] ${e instanceof Error ? `${e.name}: ${e.message}` : "errore sconosciuto"}`);
    }
    const failure = e instanceof UserError ? e : userError(mailErrors, "unsubscribe.failed");
    record("errore", failure.message);
    return {
      status: "errore",
      method,
      message: userMessage(failure, "mail:unsubscribe", locale),
      messageRef: errorRef(failure.ref),
      openUrl: info.methods.httpUrl,
    };
  }
}

/** The answer to «Hai completato la disiscrizione sul sito?». */
export function confirmUnsubscribe(
  db: Db,
  user: MailUser,
  ref: SubscriptionRef,
  done: boolean,
  opts: { now?: Date } = {},
): void {
  const info = unsubscribeInfo(db, user, ref);
  const status = info.subscription?.status;
  if (status !== "da_confermare" && status !== "errore") throw userError(mailErrors, "unsubscribe.nothingToConfirm");
  save(db, ref, info, {
    status: done ? "disiscritta" : "errore",
    error: done ? null : italian("unsubscribe.notCompleted"), // i18n: data (stored)
    method: info.subscription?.method ?? "link",
    actedAt: opts.now ?? new Date(),
    actedById: user.id,
  });
}

const blockCondition = (ref: SubscriptionRef) => {
  const address = fromKey(ref.key);
  return address !== null ? { fromAddress: address } : { listId: ref.key };
};

function blockRules(db: Db, ref: SubscriptionRef) {
  const wanted = JSON.stringify(blockCondition(ref));
  return db
    .select()
    .from(mailRule)
    .where(and(eq(mailRule.accountId, ref.accountId), eq(mailRule.origin, "blocco")))
    .all()
    .filter((r) => JSON.stringify(r.conditions) === wanted);
}

/** «Tieni»: do not suggest it any more (and lift a block put on it). */
export function keepSubscription(db: Db, user: MailUser, ref: SubscriptionRef, opts: { now?: Date } = {}): void {
  const info = unsubscribeInfo(db, user, ref);
  for (const rule of blockRules(db, ref)) db.delete(mailRule).where(eq(mailRule.id, rule.id)).run();
  save(db, ref, info, { status: "tenuta", error: null, seenAfterAt: null, actedAt: opts.now ?? new Date(), actedById: user.id });
}

/** «Blocca»: a rule that bins what arrives from now on, in this mailbox. */
export function blockSender(db: Db, user: MailUser, ref: SubscriptionRef, opts: { now?: Date } = {}): void {
  const info = unsubscribeInfo(db, user, ref);
  const now = opts.now ?? new Date();
  if (blockRules(db, ref).length === 0) {
    // first in the list: for a move the first matching rule wins
    const first = db.select({ sortOrder: mailRule.sortOrder }).from(mailRule).orderBy(mailRule.sortOrder).limit(1).get();
    db.insert(mailRule)
      .values({
        id: randomUUID(),
        accountId: ref.accountId,
        name: `Blocca ${info.fromName || info.fromAddress}`.slice(0, MAIL_LIMITS.ruleName),
        sortOrder: (first?.sortOrder ?? 1) - 1,
        conditions: blockCondition(ref),
        actions: { moveTo: "trash", markRead: true, skipAi: true, noAutoDraft: true },
        origin: "blocco",
        createdAt: now,
      })
      .run();
  }
  save(db, ref, info, { status: "bloccata", error: null, seenAfterAt: null, actedAt: now, actedById: user.id });
}

/** Archives or bins every message of the sender or list in that mailbox. */
export async function bulkCleanup(
  db: Db,
  user: MailUser,
  input: SubscriptionRef & { action: "archive" | "trash" },
  opts: { actions?: MailActionsPort } = {},
): Promise<ActionResult> {
  assertAccountAccess(db, user, input.accountId);
  if (input.action !== "archive" && input.action !== "trash") throw userError(mailErrors, "unsubscribe.invalidAction");
  // never from the bin: there «trash» would delete for good
  const leave = input.action === "archive" ? ["archive", "junk", "trash"] : ["trash"];
  const ids = listMail(db, input)
    .filter((m) => !leave.includes(m.folder))
    .map((m) => m.message.id);
  if (ids.length === 0) return { ok: [], failed: [] };
  const actions = opts.actions ?? (await mailActions());
  return inChunks(ids, (chunk) => actions[input.action](db, user, chunk));
}
