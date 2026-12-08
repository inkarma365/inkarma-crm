import { json } from "@/server/files/http";
import { getCustomerContext } from "@/server/mail/customer-context";
import { getThread } from "@/server/mail/queries";
import { withMailUser } from "../http";

/**
 * `{ thread, customer, customerAddress }`: the conversation and what the CRM knows about who is on
 * the other side. Marks nothing as read.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMailUser(async (db, user) => {
    const thread = await getThread(db, user, id);
    // the other side: who wrote last, else whom we wrote to
    const inbound = thread.messages.findLast((m) => m.folderUse !== "sent" && m.from.address !== thread.account.email);
    const address = inbound?.from.address ?? thread.messages.at(-1)?.to[0]?.address ?? null;
    return json(200, { thread, customer: address ? getCustomerContext(db, address) : null, customerAddress: address });
  });
}
