import { publicBaseUrl } from "@/server/deps";

export type GoogleCalendarConfig = { clientId: string; clientSecret: string; redirectUri: string };

/**
 * OAuth client settings, or null when `GOOGLE_CALENDAR_CLIENT_ID` / `_SECRET` are missing (the
 * feature stays off: the profile says "not configured" and the worker does nothing).
 * The redirect URI must be registered identically in the Google Cloud Console.
 */
export function googleCalendarConfig(env: Record<string, string | undefined> = process.env): GoogleCalendarConfig | null {
  const clientId = env.GOOGLE_CALENDAR_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const base = (env.PUBLIC_BASE_URL?.trim() || publicBaseUrl()).replace(/\/+$/, "");
  return { clientId, clientSecret, redirectUri: `${base}/api/google-calendar/callback` };
}
