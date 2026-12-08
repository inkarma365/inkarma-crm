import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { json } from "@/server/files/http";
import { canUseTickets } from "@/server/tickets/core";
import { badgeCount } from "@/server/tickets/staff";

/** `GET /api/assistenza/conteggio` → `{ badge }`: the navigation badge (0 for who has no access). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return json(401, { error: "Non autenticato" });
  const db = getDb();
  return json(200, { badge: canUseTickets(db, user) ? badgeCount(db, user) : 0 });
}
