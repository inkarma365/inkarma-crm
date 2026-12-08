/** Shared by the mail read routes: session, then errors as JSON in Italian. */
import { getDb, type Db } from "@/db/client";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { UserError } from "@/server/errors";
import { json } from "@/server/files/http";
import { ImapError } from "@/server/mail/imap/types";
import { MailNotFoundError } from "@/server/mail/message-access";

/** 404 for what the user may not see, 502 when the mail server fails, 400 for the rest. */
export function mailFailure(e: unknown): Response {
  if (e instanceof MailNotFoundError) return json(404, { error: e.message });
  if (e instanceof ImapError) return json(502, { error: e.message });
  if (e instanceof UserError) return json(400, { error: e.message });
  // name and message only: never the whole error object
  console.error("[posta]", e instanceof Error ? `${e.name}: ${e.message}` : "errore sconosciuto");
  return json(500, { error: "Operazione non riuscita. Riprova tra poco." });
}

export async function withMailUser(run: (db: Db, user: SessionUser) => Response | Promise<Response>): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return json(401, { error: "Non autenticato" });
  try {
    return await run(getDb(), user);
  } catch (e) {
    return mailFailure(e);
  }
}
