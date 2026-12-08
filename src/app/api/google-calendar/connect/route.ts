import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { publicBaseUrl } from "@/server/deps";
import { googleCalendarConfig } from "@/server/google-calendar/config";
import { buildGoogleAuthUrl } from "@/server/google-calendar/oauth";
import { createOAuthState, OAUTH_COOKIE } from "@/server/google-calendar/oauth-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Starts the Google Calendar OAuth flow for the signed-in user: stores `state` + the PKCE verifier
 * in a short-lived signed cookie and sends the browser to Google. Not a public path: the proxy
 * already bounces visitors without a session cookie. Absolute URLs come from publicBaseUrl(),
 * not from the Host header (behind the proxy it may be internal).
 */
export async function GET() {
  const base = publicBaseUrl();
  const redirect = (path: string) => NextResponse.redirect(`${base}${path}`, { status: 302, headers: NO_STORE });

  const user = await getSessionUser();
  if (!user) return redirect("/login?next=/profilo");

  const cfg = googleCalendarConfig();
  if (!cfg) return redirect("/profilo?google=errore&motivo=non_configurato");

  const { cookieValue, state, codeChallenge } = createOAuthState(user.id);
  const res = NextResponse.redirect(buildGoogleAuthUrl(cfg, { state, codeChallenge }), { status: 302, headers: NO_STORE });
  res.cookies.set(OAUTH_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/google-calendar",
    secure: process.env.NODE_ENV === "production",
    maxAge: 600,
  });
  return res;
}
