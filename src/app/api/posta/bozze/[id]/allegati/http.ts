/** Shared by the two attachment routes. */
import type { Locale } from "@/i18n/locales";
import { userMessage, UserError } from "@/server/errors";
import { json } from "@/server/files/http";
import { DRAFT_NOT_FOUND } from "@/server/mail/drafts";

/** The cookie is SameSite=Lax already; this refuses a cross-origin request as well. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

/** 404 for a draft (or attachment) the user cannot see, 400 for the rest. */
export function draftRequestFailure(e: unknown, locale: Locale = "it"): Response {
  const status = !(e instanceof UserError) ? 500 : e.message === DRAFT_NOT_FOUND || e.message === "Allegato non trovato" ? 404 : 400;
  return json(status, { ok: false, error: userMessage(e, "posta/allegati", locale) });
}
