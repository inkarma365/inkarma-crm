import apiMessages from "@/i18n/messages/server-api";
import { getLocale } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { pendingCountFor } from "@/server/api/approvals";
import { json } from "@/server/files/http";

/** `GET /api/approvazioni/conteggio` → `{ badge }`: the requests waiting for this person (0 when none may be decided by them). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return json(401, { error: tFor(apiMessages, await getLocale().catch(() => "it" as const))("unauthenticated") });
  return json(200, { badge: pendingCountFor(getDb(), user.id, new Date()) });
}
