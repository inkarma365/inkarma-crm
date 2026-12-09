/** «This message, if this person may see it»: the check shared by the reader, the actions and the routes. */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mailFolder, mailMessage } from "@/db/schema";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { ref, type MessageRef } from "@/i18n/ref";
import { tFor } from "@/i18n/translate";
import { UserError, userError } from "@/server/errors";
import { accessibleAccountIds, type MailUser } from "./access";

const italian = tFor(mailErrors, "it");
export const MESSAGE_NOT_FOUND = italian("message.notFound");
export const MESSAGE_MOVING = italian("message.moving");

/** Routes answer 404: a mailbox of others and a missing message look the same. */
export class MailNotFoundError extends UserError {
  constructor(message = MESSAGE_NOT_FOUND, reference?: MessageRef) {
    super(message, reference ?? (message === MESSAGE_NOT_FOUND ? ref(mailErrors, "message.notFound") : undefined));
    this.name = "MailNotFoundError";
  }
}

export function requireMessage(db: Db, user: MailUser, messageId: string) {
  const accounts = accessibleAccountIds(db, user);
  const row = accounts.length
    ? db
        .select({ message: mailMessage, folder: mailFolder })
        .from(mailMessage)
        .innerJoin(mailFolder, eq(mailFolder.id, mailMessage.folderId))
        .where(and(eq(mailMessage.id, messageId), inArray(mailMessage.accountId, accounts)))
        .get()
    : undefined;
  if (!row) throw new MailNotFoundError();
  return row;
}

/** The same, for commands that need the message's UID on the server. */
export function requireMessageOnServer(db: Db, user: MailUser, messageId: string) {
  const row = requireMessage(db, user, messageId);
  if (row.message.uid <= 0) throw userError(mailErrors, "message.moving");
  return row;
}
