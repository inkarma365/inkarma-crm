import { json } from "@/server/files/http";
import { getRawHeaders } from "@/server/mail/attachments";
import { withMailUser } from "../../http";

/** `{ headers }`: the header block of the message as text («Mostra intestazioni»). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMailUser(async (db, user) => json(200, { headers: await getRawHeaders(db, user, id) }));
}
