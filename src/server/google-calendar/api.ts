import type { GoogleEvent, GooglePayload } from "@/domain/google-event";
import { GOOGLE_TOKEN_URL } from "./oauth";

/**
 * Thin Google OAuth + Calendar v3 client over an injected `fetch` (tests use
 * tests/helpers/fake-google-calendar.ts). Tokens never appear in errors or logs.
 */

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 20_000;
/** Refresh the access token this long before it expires. */
const EXPIRY_MARGIN_MS = 60_000;

/** An HTTP error from Google. `reason` is Google's machine reason (e.g. `invalid_grant`, `rateLimitExceeded`), `network` for transport failures. */
export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(`Google API ${status} ${reason}`);
    this.name = "GoogleApiError";
  }
}

export const isInvalidGrant = (e: unknown): boolean => e instanceof GoogleApiError && e.reason === "invalid_grant";

/** 429, or 403 with a rate-limit reason: wait for the next round instead of reporting an error. */
export function isRateLimit(e: unknown): boolean {
  if (!(e instanceof GoogleApiError)) return false;
  return e.status === 429 || (e.status === 403 && ["rateLimitExceeded", "userRateLimitExceeded"].includes(e.reason));
}

/** Whom the call is made for: the cache key and the refresh token to trade for an access token. */
export type GoogleSession = { userId: string; refreshToken: string };

export type GoogleEventsPage = { items: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string };

export type GoogleCalendarClient = {
  accessToken(userId: string, refreshToken: string): Promise<string>;
  insertCalendar(s: GoogleSession, body: { summary: string; timeZone: string; description?: string }): Promise<{ id: string }>;
  deleteCalendar(s: GoogleSession, calendarId: string): Promise<void>;
  listEvents(s: GoogleSession, calendarId: string, q: { syncToken?: string | null; pageToken?: string }): Promise<GoogleEventsPage>;
  insertEvent(s: GoogleSession, calendarId: string, body: GooglePayload & { id: string }): Promise<GoogleEvent>;
  patchEvent(s: GoogleSession, calendarId: string, eventId: string, body: Record<string, unknown>): Promise<GoogleEvent>;
  deleteEvent(s: GoogleSession, calendarId: string, eventId: string): Promise<void>;
  revoke(token: string): Promise<void>;
  /** Drops the cached access token of a user (disconnect / reconnect). */
  forget(userId: string): void;
};

async function readReason(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: string | { errors?: { reason?: string }[]; status?: string } };
    if (typeof j.error === "string") return j.error;
    return j.error?.errors?.[0]?.reason ?? j.error?.status?.toLowerCase() ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function createGoogleCalendarClient(opts: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  now?: () => number;
}): GoogleCalendarClient {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const cache = new Map<string, { refreshToken: string; token: string; expiresAt: number }>();

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new GoogleApiError(0, "network");
    }
  }

  async function accessToken(userId: string, refreshToken: string): Promise<string> {
    const hit = cache.get(userId);
    if (hit && hit.refreshToken === refreshToken && hit.expiresAt - EXPIRY_MARGIN_MS > now()) return hit.token;
    const res = await send(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) throw new GoogleApiError(res.status, await readReason(res));
    const j = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!j?.access_token) throw new GoogleApiError(res.status, "bad_response");
    cache.set(userId, { refreshToken, token: j.access_token, expiresAt: now() + (j.expires_in ?? 3600) * 1000 });
    return j.access_token;
  }

  /** Calendar API call; a 401 drops the cached token and retries once with a fresh one. */
  async function call<T>(s: GoogleSession, method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(s.userId, s.refreshToken);
      const res = await send(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 401 && attempt === 0) {
        cache.delete(s.userId);
        continue;
      }
      if (!res.ok) throw new GoogleApiError(res.status, await readReason(res));
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
  }

  const cal = (id: string) => `/calendars/${encodeURIComponent(id)}`;

  return {
    accessToken,
    insertCalendar: (s, body) => call(s, "POST", "/calendars", body),
    async deleteCalendar(s, id) {
      await call(s, "DELETE", cal(id));
    },
    listEvents(s, id, q) {
      const p = new URLSearchParams({ showDeleted: "true", maxResults: "250", singleEvents: "false" });
      if (q.syncToken) p.set("syncToken", q.syncToken);
      if (q.pageToken) p.set("pageToken", q.pageToken);
      return call(s, "GET", `${cal(id)}/events?${p}`).then((r) => {
        const page = r as GoogleEventsPage;
        return { ...page, items: page.items ?? [] };
      });
    },
    insertEvent: (s, id, body) => call(s, "POST", `${cal(id)}/events`, body),
    patchEvent: (s, id, eventId, body) => call(s, "PATCH", `${cal(id)}/events/${encodeURIComponent(eventId)}`, body),
    async deleteEvent(s, id, eventId) {
      await call(s, "DELETE", `${cal(id)}/events/${encodeURIComponent(eventId)}`);
    },
    async revoke(token) {
      const res = await send(REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
      });
      if (!res.ok) throw new GoogleApiError(res.status, await readReason(res));
    },
    forget: (userId) => void cache.delete(userId),
  };
}
