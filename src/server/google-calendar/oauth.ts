import type { GoogleCalendarConfig } from "./config";

export const GOOGLE_CALENDAR_SCOPES = "openid email https://www.googleapis.com/auth/calendar.app.created";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * Authorization URL (code flow with PKCE S256). `access_type=offline` + `prompt=consent` make
 * Google return a refresh token every time; `include_granted_scopes=false` keeps the grant to
 * the calendar scope only.
 */
export function buildGoogleAuthUrl(cfg: GoogleCalendarConfig, p: { state: string; codeChallenge: string }): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state: p.state,
    code_challenge: p.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${q}`;
}

export class GoogleOAuthError extends Error {
  constructor(public code: "scope_mancante" | "scambio_fallito" | "email_mancante") {
    super(`Google OAuth: ${code}`);
    this.name = "GoogleOAuthError";
  }
}

/**
 * The account email, from the id_token payload. The signature is NOT verified on purpose: the
 * token comes straight from Google's token endpoint over TLS, and the email is only a label.
 */
function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const email = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown }).email;
    return typeof email === "string" && email ? email : null;
  } catch {
    return null;
  }
}

/** Exchanges the authorization code. Never includes tokens or response bodies in errors. */
export async function exchangeGoogleCode(
  cfg: GoogleCalendarConfig,
  p: { code: string; codeVerifier: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ refreshToken: string; accessToken: string; expiresAt: Date; email: string }> {
  let res: Response;
  try {
    res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: p.code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: "authorization_code",
        code_verifier: p.codeVerifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GoogleOAuthError("scambio_fallito");
  }
  if (!res.ok) throw new GoogleOAuthError("scambio_fallito");
  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    id_token?: string;
  } | null;
  if (!data?.access_token || !data.refresh_token) throw new GoogleOAuthError("scambio_fallito");
  // granular consent: the person may have unticked the calendar permission
  if (!(data.scope ?? "").split(/\s+/).includes(CALENDAR_SCOPE)) throw new GoogleOAuthError("scope_mancante");
  const email = emailFromIdToken(data.id_token);
  if (!email) throw new GoogleOAuthError("email_mancante");
  return {
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000),
    email,
  };
}
