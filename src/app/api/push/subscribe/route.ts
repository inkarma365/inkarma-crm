import apiMessages from "@/i18n/messages/server-api";
import { tFor } from "@/i18n/translate";
import { getLocale } from "@/i18n/server";
import type { Locale } from "@/i18n/locales";
import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import {
  deletePushSubscription,
  pushSubscriptionInput,
  pushUnsubscribeInput,
  savePushSubscription,
} from "@/server/push";

const MAX_BODY = 8 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/**
 * JSON body of a same-origin fetch, or an error response. Requiring application/json also keeps
 * cross-site forms out (they cannot send it without a CORS preflight).
 */
async function readJson(request: NextRequest, locale: Locale): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  const t = tFor(apiMessages, locale);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { ok: false, res: json({ error: t("unsupported") }, 415) };
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return { ok: false, res: json({ error: t("tooLarge") }, 413) };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, res: json({ error: t("invalidRequest") }, 400) };
  }
}

/** POST /api/push/subscribe: saves this browser's PushSubscription for the current user (upsert by endpoint). */
export async function POST(request: NextRequest) {
  // Same check as requireUser(), but an API answers 401 instead of redirecting to /login.
  const user = await getSessionUser();
  const locale = user?.locale ?? await getLocale().catch(() => "it" as const);
  const t = tFor(apiMessages, locale);
  if (!user) return json({ error: t("unauthenticated") }, 401);
  const body = await readJson(request, locale);
  if (!body.ok) return body.res;
  const parsed = pushSubscriptionInput.safeParse(body.value);
  if (!parsed.success) return json({ error: t("invalidSubscription") }, 400);
  savePushSubscription(getDb(), user.id, parsed.data, new Date());
  return json({ ok: true });
}

/** DELETE /api/push/subscribe `{endpoint}`: removes the current user's subscription for this browser. */
export async function DELETE(request: NextRequest) {
  const user = await getSessionUser();
  const locale = user?.locale ?? await getLocale().catch(() => "it" as const);
  const t = tFor(apiMessages, locale);
  if (!user) return json({ error: t("unauthenticated") }, 401);
  const body = await readJson(request, locale);
  if (!body.ok) return body.res;
  const parsed = pushUnsubscribeInput.safeParse(body.value);
  if (!parsed.success) return json({ error: t("invalidRequest") }, 400);
  const deleted = deletePushSubscription(getDb(), user.id, parsed.data.endpoint);
  return json({ ok: true, deleted });
}
