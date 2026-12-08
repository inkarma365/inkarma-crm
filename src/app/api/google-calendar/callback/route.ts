import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { publicBaseUrl } from "@/server/deps";
import { googleCalendarConfig } from "@/server/google-calendar/config";
import { saveGoogleCalendarLink } from "@/server/google-calendar/links";
import { exchangeGoogleCode, GoogleOAuthError } from "@/server/google-calendar/oauth";
import { OAUTH_COOKIE, readOAuthState } from "@/server/google-calendar/oauth-state";
import { kickGoogleCalendarSync } from "@/server/google-calendar/sync";

export const dynamic = "force-dynamic";

/**
 * OAuth redirect target. Not a public path: the user's session cookie is sent (sameSite=lax
 * survives the top-level redirect from Google). Checks session, signed cookie and `state`, swaps
 * the code for tokens, stores the link and starts a sync. Failures redirect to /profilo with a
 * short `motivo` code; the query string (code, state) is never logged or echoed.
 */
export async function GET(req: NextRequest) {
  const base = publicBaseUrl();
  const done = (path: string) => {
    const res = NextResponse.redirect(`${base}${path}`, { status: 302, headers: { "Cache-Control": "no-store" } });
    res.cookies.set(OAUTH_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/api/google-calendar", secure: process.env.NODE_ENV === "production", maxAge: 0 });
    return res;
  };
  const fail = (motivo: string) => done(`/profilo?google=errore&motivo=${motivo}#profilo-google`);

  const user = await getSessionUser();
  if (!user) return done("/login?next=/profilo");

  const params = req.nextUrl.searchParams;
  if (params.get("error") === "access_denied") return fail("annullato");

  const code = params.get("code");
  let verifier: { codeVerifier: string } | null = null;
  try {
    verifier = readOAuthState(req.cookies.get(OAUTH_COOKIE)?.value, user.id, params.get("state"));
  } catch (e) {
    console.error("[google-calendar callback] state", e instanceof Error ? e.message : "errore");
  }
  if (!code || !verifier) return fail("sessione");

  const cfg = googleCalendarConfig();
  if (!cfg) return fail("non_configurato");

  try {
    const tokens = await exchangeGoogleCode(cfg, { code, codeVerifier: verifier.codeVerifier });
    saveGoogleCalendarLink(getDb(), user.id, { googleEmail: tokens.email, refreshToken: tokens.refreshToken }, new Date());
  } catch (e) {
    if (e instanceof GoogleOAuthError) return fail(e.code);
    // message only: never the request URL, the code or tokens
    console.error("[google-calendar callback] scambio fallito:", e instanceof Error ? e.message : "errore");
    return fail("scambio_fallito");
  }
  kickGoogleCalendarSync([user.id]);
  return done("/profilo?google=collegato#profilo-google");
}
