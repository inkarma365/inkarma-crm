import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { googleCalendarLink, googleEventLink } from "@/db/schema";
import { decryptSecret } from "@/domain/crypto";
import { createGoogleCalendarClient, GoogleApiError } from "@/server/google-calendar/api";
import { googleCalendarConfig } from "@/server/google-calendar/config";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  saveGoogleCalendarLink,
  updateGoogleReminders,
} from "@/server/google-calendar/links";
import { buildGoogleAuthUrl, exchangeGoogleCode, GOOGLE_CALENDAR_SCOPES, GoogleOAuthError } from "@/server/google-calendar/oauth";
import { createTestDb } from "../helpers/db";
import { createFakeGoogle } from "../helpers/fake-google-calendar";

const KEY = Buffer.alloc(32, 7).toString("base64");
const cfg = { clientId: "cid", clientSecret: "csecret", redirectUri: "https://crm.example.it/api/google-calendar/callback" };
const now = new Date("2026-12-02T09:00:00Z");

beforeEach(() => {
  process.env.SECRETS_KEY = KEY;
});

function idToken(payload: object): string {
  return `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
}

function tokenFetch(body: object, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("googleCalendarConfig", () => {
  it("is null without the client id or secret, else carries the redirect URI", () => {
    expect(googleCalendarConfig({})).toBeNull();
    expect(googleCalendarConfig({ GOOGLE_CALENDAR_CLIENT_ID: "a" })).toBeNull();
    expect(
      googleCalendarConfig({ GOOGLE_CALENDAR_CLIENT_ID: "a", GOOGLE_CALENDAR_CLIENT_SECRET: "b", PUBLIC_BASE_URL: "https://crm.example.it/" }),
    ).toEqual({ clientId: "a", clientSecret: "b", redirectUri: "https://crm.example.it/api/google-calendar/callback" });
  });
});

describe("buildGoogleAuthUrl", () => {
  it("asks for offline access with PKCE, the minimal scope and a forced consent", () => {
    const u = new URL(buildGoogleAuthUrl(cfg, { state: "st", codeChallenge: "ch" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = u.searchParams;
    expect(q.get("scope")).toBe(GOOGLE_CALENDAR_SCOPES);
    expect(q.get("scope")).toContain("calendar.app.created");
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("prompt")).toBe("consent");
    expect(q.get("include_granted_scopes")).toBe("false");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe("ch");
    expect(q.get("state")).toBe("st");
    expect(q.get("redirect_uri")).toBe(cfg.redirectUri);
  });
});

describe("exchangeGoogleCode", () => {
  const scope = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.app.created";

  it("returns the tokens and the email from the id_token", async () => {
    const f = tokenFetch({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope, id_token: idToken({ email: "anna@gmail.com" }) });
    const r = await exchangeGoogleCode(cfg, { code: "c", codeVerifier: "v" }, f);
    expect(r).toMatchObject({ refreshToken: "rt", accessToken: "at", email: "anna@gmail.com" });
    expect(r.expiresAt.getTime()).toBeGreaterThan(Date.now());
    const sent = new URLSearchParams(String((f.mock.calls[0] as unknown[])[1] && ((f.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(sent.get("code_verifier")).toBe("v");
    expect(sent.get("grant_type")).toBe("authorization_code");
  });

  it("rejects a grant without the calendar scope", async () => {
    const f = tokenFetch({ access_token: "at", refresh_token: "rt", scope: "openid email", id_token: idToken({ email: "a@b.it" }) });
    await expect(exchangeGoogleCode(cfg, { code: "c", codeVerifier: "v" }, f)).rejects.toMatchObject({ code: "scope_mancante" });
  });

  it("maps failures to codes without leaking tokens", async () => {
    await expect(exchangeGoogleCode(cfg, { code: "c", codeVerifier: "v" }, tokenFetch({ error: "invalid_grant" }, 400))).rejects.toMatchObject({ code: "scambio_fallito" });
    const noEmail = tokenFetch({ access_token: "at", refresh_token: "rt", scope, id_token: idToken({}) });
    await expect(exchangeGoogleCode(cfg, { code: "c", codeVerifier: "v" }, noEmail)).rejects.toBeInstanceOf(GoogleOAuthError);
    const boom = vi.fn(async () => { throw new Error("rt-secret"); }) as unknown as typeof fetch;
    const err = await exchangeGoogleCode(cfg, { code: "c", codeVerifier: "v" }, boom).catch((e) => e);
    expect(err.code).toBe("scambio_fallito");
    expect(err.message).not.toContain("rt-secret");
  });
});

describe("GoogleCalendarClient", () => {
  function setup() {
    const fake = createFakeGoogle();
    let t = 1_000_000;
    const client = createGoogleCalendarClient({ clientId: "cid", clientSecret: "cs", fetch: fake.fetch, now: () => t });
    return { fake, client, advance: (ms: number) => (t += ms) };
  }
  const s = { userId: "u1", refreshToken: "rt" };

  it("caches the access token until a minute before it expires", async () => {
    const { fake, client, advance } = setup();
    await client.insertCalendar(s, { summary: "x", timeZone: "Europe/Rome" });
    await client.insertCalendar(s, { summary: "y", timeZone: "Europe/Rome" });
    const tokenCalls = () => fake.calls.filter((c) => c.path === "token").length;
    expect(tokenCalls()).toBe(1);
    advance(3600_000 - 61_000);
    await client.insertCalendar(s, { summary: "z", timeZone: "Europe/Rome" });
    expect(tokenCalls()).toBe(1);
    advance(2_000);
    await client.insertCalendar(s, { summary: "w", timeZone: "Europe/Rome" });
    expect(tokenCalls()).toBe(2);
  });

  it("drops the cached token and retries once on a 401", async () => {
    const { fake, client } = setup();
    await client.insertCalendar(s, { summary: "x", timeZone: "Europe/Rome" });
    fake.expireAccessTokens();
    await expect(client.insertCalendar(s, { summary: "y", timeZone: "Europe/Rome" })).resolves.toBeTruthy();
    expect(fake.calls.filter((c) => c.path === "token")).toHaveLength(2);
  });

  it("turns invalid_grant into a typed error, and encodes ids in the path", async () => {
    const { fake, client } = setup();
    fake.setInvalidGrant();
    const e = await client.insertCalendar(s, { summary: "x", timeZone: "Europe/Rome" }).catch((x) => x);
    expect(e).toBeInstanceOf(GoogleApiError);
    expect(e).toMatchObject({ status: 400, reason: "invalid_grant" });
    expect(e.message).not.toContain("rt");
    fake.setInvalidGrant(false);
    const cal = await client.insertCalendar(s, { summary: "x", timeZone: "Europe/Rome" });
    fake.resetCalls();
    await client.listEvents(s, cal.id, {});
    expect(fake.calls[0].path).toBe(`/calendars/${cal.id}/events`); // decoded by the fake: the @ was encoded on the wire
  });

  it("parses the Google error reason and reports transport failures", async () => {
    const { fake, client } = setup();
    const cal = await client.insertCalendar(s, { summary: "x", timeZone: "Europe/Rome" });
    fake.fail("GET", 403, "rateLimitExceeded");
    await expect(client.listEvents(s, cal.id, {})).rejects.toMatchObject({ status: 403, reason: "rateLimitExceeded" });
    const down = createGoogleCalendarClient({ clientId: "a", clientSecret: "b", fetch: (async () => { throw new Error("ECONNRESET"); }) as typeof fetch });
    await expect(down.revoke("tok")).rejects.toMatchObject({ status: 0, reason: "network" });
  });
});

describe("links", () => {
  it("saves an encrypted refresh token bound to the user", () => {
    const db = createTestDb();
    saveGoogleCalendarLink(db, "u1", { googleEmail: "anna@gmail.com", refreshToken: "rt-secret" }, now);
    const row = db.select().from(googleCalendarLink).get()!;
    expect(row.refreshTokenEnc).not.toContain("rt-secret");
    expect(row.refreshTokenEnc.startsWith("v2.")).toBe(true);
    expect(decryptSecret(row.refreshTokenEnc, KEY, "google-calendar:u1")).toBe("rt-secret");
    expect(() => decryptSecret(row.refreshTokenEnc, KEY, "google-calendar:u2")).toThrow();
    expect(row).toMatchObject({ status: "active", timedReminderMin: 30, allDayReminderMin: 900 });
    expect(getGoogleCalendarStatus(db, "u1")).toMatchObject({ googleEmail: "anna@gmail.com", status: "active", lastError: null });
    expect(getGoogleCalendarStatus(db, "nobody")).toBeNull();
  });

  it("a reconnect with the same account keeps the calendar, another account resets it", () => {
    const db = createTestDb();
    saveGoogleCalendarLink(db, "u1", { googleEmail: "anna@gmail.com", refreshToken: "a" }, now);
    db.update(googleCalendarLink).set({ calendarId: "cal", syncToken: "st", status: "revoked", lastError: "x", timedReminderMin: 10 }).run();
    db.insert(googleEventLink).values({ userId: "u1", eventId: "e1", googleEventId: "g1", updatedAt: now }).run();
    saveGoogleCalendarLink(db, "u1", { googleEmail: "Anna@gmail.com", refreshToken: "b" }, now);
    expect(db.select().from(googleCalendarLink).get()).toMatchObject({ calendarId: "cal", syncToken: "st", status: "active", lastError: null, timedReminderMin: 10 });
    expect(db.select().from(googleEventLink).all()).toHaveLength(1);
    saveGoogleCalendarLink(db, "u1", { googleEmail: "altro@gmail.com", refreshToken: "c" }, now);
    expect(db.select().from(googleCalendarLink).get()).toMatchObject({ calendarId: null, syncToken: null, googleEmail: "altro@gmail.com" });
    expect(db.select().from(googleEventLink).all()).toHaveLength(0);
  });

  it("validates reminder choices and marks every event to be re-sent", () => {
    const db = createTestDb();
    saveGoogleCalendarLink(db, "u1", { googleEmail: "a@gmail.com", refreshToken: "a" }, now);
    db.insert(googleEventLink).values({ userId: "u1", eventId: "e1", googleEventId: "g1", hash: "h", updatedAt: now }).run();
    expect(() => updateGoogleReminders(db, "u1", { timedReminderMin: 7, allDayReminderMin: null })).toThrow("Promemoria non valido");
    expect(() => updateGoogleReminders(db, "u1", { timedReminderMin: null, allDayReminderMin: 5 })).toThrow("Promemoria non valido");
    expect(() => updateGoogleReminders(db, "nobody", { timedReminderMin: null, allDayReminderMin: null })).toThrow("non collegato");
    updateGoogleReminders(db, "u1", { timedReminderMin: 60, allDayReminderMin: null });
    expect(getGoogleCalendarStatus(db, "u1")).toMatchObject({ timedReminderMin: 60, allDayReminderMin: null });
    expect(db.select().from(googleEventLink).get()!.hash).toBeNull();
  });

  it("disconnect deletes the calendar, revokes the token and clears the rows, tolerating Google errors", async () => {
    const db = createTestDb();
    const fake = createFakeGoogle();
    const client = createGoogleCalendarClient({ clientId: "a", clientSecret: "b", fetch: fake.fetch });
    saveGoogleCalendarLink(db, "u1", { googleEmail: "a@gmail.com", refreshToken: "rt-1" }, now);
    const cal = await client.insertCalendar({ userId: "u1", refreshToken: "rt-1" }, { summary: "inKarma CRM", timeZone: "Europe/Rome" });
    db.update(googleCalendarLink).set({ calendarId: cal.id }).where(eq(googleCalendarLink.userId, "u1")).run();
    db.insert(googleEventLink).values({ userId: "u1", eventId: "e1", googleEventId: "g1", updatedAt: now }).run();
    await disconnectGoogleCalendar(db, "u1", client);
    expect(fake.calendars()).toHaveLength(0);
    expect(fake.revoked).toEqual(["rt-1"]);
    expect(db.select().from(googleCalendarLink).all()).toHaveLength(0);
    expect(db.select().from(googleEventLink).all()).toHaveLength(0);

    // every Google call failing still disconnects locally; null client too
    saveGoogleCalendarLink(db, "u1", { googleEmail: "a@gmail.com", refreshToken: "rt-2" }, now);
    db.update(googleCalendarLink).set({ calendarId: "cal-x" }).run();
    fake.setInvalidGrant();
    await disconnectGoogleCalendar(db, "u1", client);
    expect(db.select().from(googleCalendarLink).all()).toHaveLength(0);
    saveGoogleCalendarLink(db, "u1", { googleEmail: "a@gmail.com", refreshToken: "rt-3" }, now);
    await disconnectGoogleCalendar(db, "u1", null);
    expect(db.select().from(googleCalendarLink).all()).toHaveLength(0);
  });
});
