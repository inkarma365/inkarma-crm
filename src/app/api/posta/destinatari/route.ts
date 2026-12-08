import { json } from "@/server/files/http";
import { suggestRecipients } from "@/server/mail/queries";
import { withMailUser } from "../messaggi/http";

/** `?q=` → `{ items: { name, address, source }[] }`, at most 10. */
export async function GET(req: Request) {
  return withMailUser((db, user) => json(200, { items: suggestRecipients(db, user, new URL(req.url).searchParams.get("q") ?? "") }));
}
