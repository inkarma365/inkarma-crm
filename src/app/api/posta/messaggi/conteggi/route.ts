import { json } from "@/server/files/http";
import { getCounts } from "@/server/mail/queries";
import { withMailUser } from "../http";

/** Counters of views, mailboxes and folders, and the navigation badge (`MailCounts`). */
export async function GET() {
  return withMailUser((db, user) => json(200, getCounts(db, user)));
}
