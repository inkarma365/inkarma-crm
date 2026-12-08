/* eslint-disable @typescript-eslint/no-explicit-any -- a fake of Google's loosely typed JSON */
import { randomUUID } from "node:crypto";

/**
 * In-memory Google (OAuth token + revoke + Calendar v3 calendars/events) behind an injectable
 * `fetch`. Mirrors the behaviours the sync relies on: etags that change on every write,
 * `updated`, deleted events kept as `status: "cancelled"` tombstones, a global change counter
 * behind syncToken (stale token → 410), 409 on a duplicate insert id, 404/410 on unknown or
 * deleted ids, and error injection. "phone*" helpers simulate edits made in the Google app.
 */

export type FakeEvent = Record<string, any> & { id: string; etag: string; status: string; updated: string; seq: number };
type FakeCalendar = { id: string; summary: string; timeZone?: string; description?: string; events: Map<string, FakeEvent> };
export type FakeCall = { method: string; path: string; body: any };
type Injected = { match: string | ((c: FakeCall) => boolean); status: number; reason: string; times: number };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** PATCH semantics: objects merge recursively, `null` deletes a key, arrays and scalars replace. */
function merge(target: Record<string, any>, patch: Record<string, any>) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete target[k];
    else if (isObj(v) && isObj(target[k])) merge(target[k], v);
    else target[k] = isObj(v) ? merge({}, v) : v;
  }
  return target;
}

export function createFakeGoogle(opts: { pageSize?: number; now?: () => Date } = {}) {
  const clock = opts.now ?? (() => new Date());
  const calendars = new Map<string, FakeCalendar>();
  const calls: FakeCall[] = [];
  const injected: Injected[] = [];
  const revoked: string[] = [];
  let seq = 0;
  let minSyncSeq = 0;
  let etagN = 0;
  let calN = 0;
  let tokenN = 0;
  let grantInvalid = false;
  const validAccess = new Set<string>();
  const pageSize = opts.pageSize ?? 250;

  const touch = (e: FakeEvent) => {
    e.seq = ++seq;
    e.etag = `"etag-${++etagN}"`;
    e.updated = clock().toISOString();
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const apiError = (status: number, reason: string) =>
    json(status, { error: { code: status, message: reason, errors: [{ reason, message: reason }] } });

  function takeInjected(c: FakeCall): Response | null {
    const i = injected.findIndex((x) => (typeof x.match === "string" ? `${c.method} ${c.path}`.includes(x.match) : x.match(c)));
    if (i < 0) return null;
    const x = injected[i];
    if (--x.times <= 0) injected.splice(i, 1);
    return c.path === "token" ? json(x.status, { error: x.reason }) : apiError(x.status, x.reason);
  }

  async function handle(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    const bodyText = typeof init.body === "string" ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : "";
    const form = init.body instanceof URLSearchParams ? init.body : null;
    const isForm = (init.headers as Record<string, string> | undefined)?.["Content-Type"]?.includes("x-www-form-urlencoded");
    const body = bodyText && !isForm && !form ? JSON.parse(bodyText) : null;
    const formParams = form ?? (isForm ? new URLSearchParams(bodyText) : null);

    if (url.host === "oauth2.googleapis.com") {
      const path = url.pathname === "/token" ? "token" : "revoke";
      const call: FakeCall = { method, path, body: null };
      calls.push(call);
      const inj = takeInjected(call);
      if (inj) return inj;
      if (path === "revoke") {
        revoked.push(formParams?.get("token") ?? "");
        return json(200, {});
      }
      if (grantInvalid) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      const access = `access-${++tokenN}`;
      validAccess.add(access);
      return json(200, { access_token: access, expires_in: 3600, token_type: "Bearer" });
    }

    const path = decodeURIComponent(url.pathname.replace(/^\/calendar\/v3/, ""));
    const call: FakeCall = { method, path, body };
    calls.push(call);
    const auth = new Headers(init.headers as HeadersInit).get("Authorization")?.replace(/^Bearer /, "");
    if (!auth || !validAccess.has(auth)) return apiError(401, "authError");
    const inj = takeInjected(call);
    if (inj) return inj;

    if (method === "POST" && path === "/calendars") {
      const id = `cal-${++calN}@group.calendar.google.com`;
      calendars.set(id, { id, summary: body.summary, timeZone: body.timeZone, description: body.description, events: new Map() });
      return json(200, { kind: "calendar#calendar", id, summary: body.summary });
    }
    const m = /^\/calendars\/([^/]+)(?:\/events(?:\/([^/]+))?)?$/.exec(path);
    if (!m) return apiError(404, "notFound");
    const cal = calendars.get(m[1]);
    if (!cal) return apiError(404, "notFound");
    if (method === "DELETE" && !path.includes("/events")) {
      calendars.delete(cal.id);
      return new Response(null, { status: 204 });
    }
    const eventId = m[2];

    if (method === "GET" && !eventId) {
      const token = url.searchParams.get("syncToken");
      const from = token ? Number(/^st-(\d+)$/.exec(token)?.[1] ?? NaN) : 0;
      if (token && (Number.isNaN(from) || from < minSyncSeq)) return apiError(410, "fullSyncRequired");
      const showDeleted = url.searchParams.get("showDeleted") === "true" || !!token;
      const all = [...cal.events.values()].filter((e) => e.seq > from && (showDeleted || e.status !== "cancelled")).sort((a, b) => a.seq - b.seq);
      const offset = Number(url.searchParams.get("pageToken")?.replace(/^p/, "") ?? 0);
      const size = Math.min(Number(url.searchParams.get("maxResults") ?? 250), pageSize);
      const items = all.slice(offset, offset + size);
      const more = offset + size < all.length;
      return json(200, {
        kind: "calendar#events",
        items,
        ...(more ? { nextPageToken: `p${offset + size}` } : { nextSyncToken: `st-${seq}` }),
      });
    }
    if (method === "POST" && !eventId) {
      if (cal.events.has(body.id)) return apiError(409, "duplicate");
      const e = { ...structuredClone(body), status: body.status ?? "confirmed" } as FakeEvent;
      touch(e);
      cal.events.set(e.id, e);
      return json(200, e);
    }
    const cur = eventId ? cal.events.get(eventId) : undefined;
    if (method === "PATCH" && eventId) {
      if (!cur) return apiError(404, "notFound");
      if (cur.status === "cancelled" && body.status !== "confirmed") return apiError(404, "notFound");
      merge(cur, structuredClone(body));
      touch(cur);
      return json(200, cur);
    }
    if (method === "DELETE" && eventId) {
      if (!cur) return apiError(404, "notFound");
      if (cur.status === "cancelled") return apiError(410, "deleted");
      cur.status = "cancelled";
      touch(cur);
      return new Response(null, { status: 204 });
    }
    return apiError(404, "notFound");
  }

  const cal = (id?: string): FakeCalendar => {
    const c = id ? calendars.get(id) : [...calendars.values()][0];
    if (!c) throw new Error("fake google: no calendar");
    return c;
  };

  return {
    fetch: handle as typeof fetch,
    calls,
    revoked,
    // --- inspection ---
    /** The first (or given) calendar id. */
    calendarId: (): string | undefined => [...calendars.keys()][0],
    calendars: () => [...calendars.values()],
    /** Live (not cancelled) events of the calendar. */
    events: (calendarId?: string) => [...cal(calendarId).events.values()].filter((e) => e.status !== "cancelled"),
    event: (id: string, calendarId?: string) => cal(calendarId).events.get(id),
    /** Write requests seen (everything but GET and the token endpoint). */
    writes: () => calls.filter((c) => c.path !== "token" && c.method !== "GET"),
    resetCalls: () => void (calls.length = 0),
    // --- failure injection ---
    /** Next `times` requests matching `"METHOD /path"` (substring) or a predicate fail with this status and reason. */
    fail: (match: Injected["match"], status: number, reason: string, times = 1) => void injected.push({ match, status, reason, times }),
    /** The refresh token is no longer valid: the token endpoint answers 400 invalid_grant. */
    setInvalidGrant: (on = true) => void (grantInvalid = on),
    /** Every access token expires: the next call gets a 401 and must refresh. */
    expireAccessTokens: () => validAccess.clear(),
    /** Every issued syncToken becomes stale (410). */
    expireSyncTokens: () => void (minSyncSeq = seq + 1),
    // --- "the user did this on the phone" ---
    phoneEdit(eventId: string, changes: Record<string, any>, calendarId?: string) {
      const e = cal(calendarId).events.get(eventId);
      if (!e) throw new Error(`fake google: no event ${eventId}`);
      merge(e, structuredClone(changes));
      touch(e);
      return e;
    },
    phoneDelete(eventId: string, calendarId?: string) {
      const e = cal(calendarId).events.get(eventId);
      if (!e) throw new Error(`fake google: no event ${eventId}`);
      e.status = "cancelled";
      touch(e);
    },
    /** A new event typed into the calendar app (no extendedProperties). */
    phoneCreate(ev: Record<string, any>, calendarId?: string) {
      const e = { id: randomUUID().replaceAll("-", ""), status: "confirmed", ...structuredClone(ev) } as FakeEvent;
      touch(e);
      cal(calendarId).events.set(e.id, e);
      return e;
    },
    /** The person removed the whole calendar in Google. */
    phoneDeleteCalendar(calendarId?: string) {
      calendars.delete(cal(calendarId).id);
    },
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;
