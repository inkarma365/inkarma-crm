import apiMessages from "@/i18n/messages/server-api";
import { tFor } from "@/i18n/translate";
import { getLocale } from "@/i18n/server";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { searchAll } from "@/server/search";
import { canUseTickets } from "@/server/tickets/core";
import { searchTickets } from "@/server/tickets/staff";

/**
 * GET /api/search?q=…[&open=1] → SearchResult (⌘K; `open=1`: non-terminal jobs only). A route handler, not a server action: server
 * actions run one at a time per tab, so search would queue behind a slow mutation.
 */
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const user = await getSessionUser();
  if (!user) return Response.json({ error: tFor(apiMessages, await getLocale().catch(() => "it" as const))("unauthenticated") }, { status: 401, headers });
  const sp = new URL(req.url).searchParams;
  const db = getDb();
  const openOnly = sp.get("open") === "1";
  const found = searchAll(db, sp.get("q") ?? "", { openOnly, locale: user.locale });
  // support requests: only for who may use the support desk, never in the project picker
  const tickets = !openOnly && canUseTickets(db, user) ? searchTickets(db, user, sp.get("q") ?? "").map((t) => ({ id: t.id, code: t.code, subject: t.subject, requester: t.requester })) : [];
  return Response.json(tickets.length ? { ...found, tickets } : found, { headers });
}
