import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { ZodError } from "zod";
import { getDb, type Db } from "@/db/client";
import { eventAssignee, googleCalendarLink, googleEventLink, user } from "@/db/schema";
import {
  fromGoogle,
  googleIdFor,
  hashOf,
  isRecurring,
  patchBody,
  sameShape,
  toCrmShape,
  toGooglePayload,
  type GoogleEvent,
  type GooglePayload,
  type ReminderPrefs,
} from "@/domain/google-event";
import { addDaysKey, romeDateKey, romeToUtc } from "@/domain/rome-time";
import { getDeps, type Deps } from "@/server/deps";
import { isLocale, type Locale } from "@/i18n/locales";
import notifyCalendar from "@/i18n/messages/notify-calendar";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { UserError } from "@/server/errors";
import {
  createEvent,
  deleteEvent,
  eventToInput,
  getEvent,
  listEvents,
  updateEvent,
  withCategoryLabelsHr,
  type CalendarEvent,
  type EventInput,
} from "@/server/events";
import { fireNotify } from "@/server/jobs";
import { createGoogleCalendarClient, GoogleApiError, isInvalidGrant, isRateLimit, type GoogleCalendarClient, type GoogleSession } from "./api";
import { googleCalendarConfig } from "./config";
import { decryptRefreshToken } from "./links";

/*
 * Two-way sync of one user's appointments with the "inKarma CRM" Google calendar:
 * pull (Google changes since syncToken → CRM) and then push (CRM → Google, by payload hash).
 * The CRM wins every conflict. See docs/google-calendar/design.md.
 */

const CALENDAR_NAME = "inKarma CRM";
const PAST_DAYS = 30;
const FUTURE_DAYS = 365;

// i18n: data (the messages below are stored in google_calendar_link.lastError)
export const MSG_REVOKED = "Google Calendar scollegato: ricollegalo dal Profilo";
const MSG_DECRYPT = "Impossibile leggere il collegamento: ricollega Google Calendar dal Profilo";
const MSG_FORBIDDEN = "Google ha rifiutato l'accesso al calendario: ricollega l'account dal Profilo";
const MSG_DOWN = "Google Calendar non risponde: riprovo a breve";
const MSG_GENERIC = "Sincronizzazione con Google non riuscita: riprovo a breve";

/** The calendar was deleted on Google (404 on its own resource): recreate it and start over. */
class CalendarGone extends Error {}

type Ctx = {
  db: Db;
  userId: string;
  deps: Deps;
  google: GoogleCalendarClient;
  session: GoogleSession;
  calendarId: string;
  prefs: ReminderPrefs;
  /** The owner's language: the description of the events we write. */
  locale: Locale;
  now: Date;
};

const isGone = (e: unknown) => e instanceof GoogleApiError && (e.status === 404 || e.status === 410);
const isStatus = (e: unknown, status: number) => e instanceof GoogleApiError && e.status === status;

/** Deps for the CRM calls made on behalf of a pull: the user being synced is not kicked again (their push follows anyway). */
function depsWithoutSelf(deps: Deps, userId: string): Deps {
  const kick = deps.calendarChanged;
  return { ...deps, calendarChanged: kick && ((ids) => kick(ids.filter((u) => u !== userId))) };
}

// --- link rows ---

const getLink = (db: Db, userId: string) => db.select().from(googleCalendarLink).where(eq(googleCalendarLink.userId, userId)).get();

function setLink(db: Db, userId: string, set: Partial<typeof googleCalendarLink.$inferInsert>) {
  db.update(googleCalendarLink).set(set).where(eq(googleCalendarLink.userId, userId)).run();
}

const eventLinkByGoogleId = (c: Ctx, gid: string) =>
  c.db
    .select()
    .from(googleEventLink)
    .where(and(eq(googleEventLink.userId, c.userId), eq(googleEventLink.googleEventId, gid)))
    .get();

function saveEventLink(c: Ctx, eventId: string, gid: string, etag: string | null, hash: string | null) {
  c.db
    .insert(googleEventLink)
    .values({ userId: c.userId, eventId, googleEventId: gid, etag, hash, updatedAt: c.now })
    .onConflictDoUpdate({
      target: [googleEventLink.userId, googleEventLink.eventId],
      set: { googleEventId: gid, etag, hash, updatedAt: c.now },
    })
    .run();
}

const dropEventLink = (c: Ctx, eventId: string) =>
  c.db.delete(googleEventLink).where(and(eq(googleEventLink.userId, c.userId), eq(googleEventLink.eventId, eventId))).run();

function isAssigned(db: Db, eventId: string, userId: string): boolean {
  return !!db
    .select({ id: eventAssignee.eventId })
    .from(eventAssignee)
    .where(and(eq(eventAssignee.eventId, eventId), eq(eventAssignee.userId, userId)))
    .get();
}

const payloadFor = (c: Ctx, e: CalendarEvent): GooglePayload =>
  toGooglePayload(c.locale === "hr" ? withCategoryLabelsHr(c.db, [e])[0] : e, c.prefs, c.deps.baseUrl, c.userId, c.locale);

/**
 * Change-detection hash of an event. Always computed on the Italian rendering: switching the
 * user's language changes only the wording, so it must not make every event look modified (no
 * mass re-sync). Events that really change are re-sent in the new language.
 */
const hashFor = (c: Ctx, e: CalendarEvent): string => hashOf(toGooglePayload(e, c.prefs, c.deps.baseUrl, c.userId));

// --- pull: Google → CRM ---

async function listAll(c: Ctx, syncToken: string | null): Promise<{ items: GoogleEvent[]; nextSyncToken: string | null }> {
  let token = syncToken;
  let items: GoogleEvent[] = [];
  let pageToken: string | undefined;
  for (;;) {
    try {
      const page = await c.google.listEvents(c.session, c.calendarId, { syncToken: token, pageToken });
      items = items.concat(page.items);
      if (page.nextPageToken) {
        pageToken = page.nextPageToken;
        continue;
      }
      return { items, nextSyncToken: page.nextSyncToken ?? null };
    } catch (e) {
      if (isStatus(e, 410) && token) {
        // stale sync token: Google asks for a full resync
        token = null;
        items = [];
        pageToken = undefined;
        continue;
      }
      if (isStatus(e, 404)) throw new CalendarGone();
      throw e;
    }
  }
}

/** A pulled change the CRM refused (closed job, ...): log without the content, the push restores the CRM version. */
function warnRefused(e: unknown) {
  console.warn("[google-calendar] modifica da Google rifiutata:", e instanceof Error ? e.message : "errore");
}

const isRefusal = (e: unknown) => e instanceof UserError || e instanceof ZodError;

/** The user cancelled the event on Google: leave it (or delete it when nobody else is on it). */
function removeUserFromEvent(c: Ctx, ev: CalendarEvent) {
  const inner = depsWithoutSelf(c.deps, c.userId);
  if (ev.assignees.length <= 1) {
    deleteEvent(c.db, ev.id, c.userId, inner);
    return;
  }
  const input = eventToInput(ev);
  updateEvent(c.db, ev.id, { ...input, assigneeIds: input.assigneeIds.filter((u) => u !== c.userId) }, c.userId, inner);
}

function pullLinked(c: Ctx, g: GoogleEvent, link: typeof googleEventLink.$inferSelect) {
  const ev = getEvent(c.db, link.eventId);
  // gone or no longer mine: the push deletes it on Google
  if (!ev || !ev.assignees.some((a) => a.id === c.userId)) return;
  if (g.etag && g.etag === link.etag) return; // our own write
  if (g.status === "cancelled") {
    try {
      removeUserFromEvent(c, ev);
      dropEventLink(c, ev.id);
    } catch (e) {
      if (!isRefusal(e)) throw e;
      warnRefused(e);
      saveEventLink(c, ev.id, link.googleEventId, g.etag ?? null, null); // CRM wins: the push restores it
    }
    return;
  }
  const shape = fromGoogle(g);
  if (!shape || sameShape(shape, toCrmShape(ev))) {
    // not importable (recurring can't be undone by a patch) or unchanged: only remember the version.
    // An unrepresentable shape (multi-day) is overwritten by the CRM version.
    const revert = !shape && !isRecurring(g);
    saveEventLink(c, ev.id, link.googleEventId, g.etag ?? null, revert ? null : link.hash);
    return;
  }
  // changed in the CRM and not yet sent: the CRM wins, the push overwrites Google
  if (hashFor(c, ev) !== link.hash) {
    saveEventLink(c, ev.id, link.googleEventId, g.etag ?? null, null);
    return;
  }
  try {
    const next = updateEvent(c.db, ev.id, { ...eventToInput(ev), ...shape } as EventInput, c.userId, depsWithoutSelf(c.deps, c.userId));
    saveEventLink(c, ev.id, link.googleEventId, g.etag ?? null, hashFor(c, next));
  } catch (e) {
    if (!isRefusal(e)) throw e;
    warnRefused(e);
    saveEventLink(c, ev.id, link.googleEventId, g.etag ?? null, null);
  }
}

/** An event created on the phone in the CRM calendar becomes an "appuntamento" assigned to the user. */
function importNew(c: Ctx, g: GoogleEvent) {
  if (g.status === "cancelled") return;
  const shape = fromGoogle(g);
  if (!shape) return;
  try {
    const created = createEvent(
      c.db,
      { ...shape, kind: "appuntamento", jobId: null, assigneeIds: [c.userId] } as EventInput,
      c.userId,
      depsWithoutSelf(c.deps, c.userId),
    );
    // hash null: the push patches it with the full CRM payload (crmEventId, reminders, description)
    saveEventLink(c, created.id, g.id, g.etag ?? null, null);
  } catch (e) {
    if (!isRefusal(e)) throw e;
    warnRefused(e);
  }
}

function pullItem(c: Ctx, g: GoogleEvent) {
  let link = eventLinkByGoogleId(c, g.id);
  const crmId = g.extendedProperties?.private?.crmEventId;
  // an insert that succeeded but whose link row was lost (crash): the id is deterministic, adopt it
  if (!link && crmId && g.status !== "cancelled" && g.id === googleIdFor(crmId) && isAssigned(c.db, crmId, c.userId)) {
    saveEventLink(c, crmId, g.id, null, null);
    link = eventLinkByGoogleId(c, g.id);
  }
  if (link) pullLinked(c, g, link);
  else importNew(c, g);
}

async function pull(c: Ctx) {
  const { items, nextSyncToken } = await listAll(c, getLink(c.db, c.userId)?.syncToken ?? null);
  for (const g of items) pullItem(c, g);
  // saved only after every item is applied: a failure re-reads the same changes (etags make that idempotent)
  setLink(c.db, c.userId, { syncToken: nextSyncToken });
}

// --- push: CRM → Google ---

/** Insert-or-patch one event; returns the Google id and etag now holding it. */
async function writeEvent(c: Ctx, eventId: string, payload: GooglePayload, knownId?: string): Promise<{ gid: string; etag: string | null }> {
  const body = patchBody(payload);
  const patch = (gid: string) => c.google.patchEvent(c.session, c.calendarId, gid, body);
  const insert = async (gid: string) => {
    try {
      return await c.google.insertEvent(c.session, c.calendarId, { ...payload, id: gid });
    } catch (e) {
      if (isStatus(e, 404)) throw new CalendarGone(); // a 404 on insert can only be the calendar
      throw e;
    }
  };
  if (knownId) {
    try {
      const g = await patch(knownId);
      return { gid: knownId, etag: g.etag ?? null };
    } catch (e) {
      if (!isGone(e)) throw e;
    }
  }
  const id = googleIdFor(eventId);
  try {
    const g = await insert(id);
    return { gid: id, etag: g.etag ?? null };
  } catch (e) {
    if (!isStatus(e, 409)) throw e;
  }
  // the deterministic id exists (an earlier insert whose answer was lost, or a deleted event): patch it back
  try {
    const g = await patch(id);
    return { gid: id, etag: g.etag ?? null };
  } catch (e) {
    if (!isGone(e)) throw e;
  }
  // a tombstone that cannot be restored: fall back to a fresh id, recorded in the link
  const fresh = randomUUID().replaceAll("-", "");
  const g = await insert(fresh);
  return { gid: fresh, etag: g.etag ?? null };
}

async function removeFromGoogle(c: Ctx, gid: string) {
  try {
    await c.google.deleteEvent(c.session, c.calendarId, gid);
  } catch (e) {
    if (!isGone(e)) throw e;
  }
}

const CHUNK = 400;

async function push(c: Ctx) {
  const today = romeDateKey(c.now);
  const desired = listEvents(c.db, {
    from: romeToUtc(addDaysKey(today, -PAST_DAYS)),
    to: romeToUtc(addDaysKey(today, FUTURE_DAYS)),
    userId: c.userId,
  });
  const links = new Map(c.db.select().from(googleEventLink).where(eq(googleEventLink.userId, c.userId)).all().map((l) => [l.eventId, l]));

  for (const ev of desired) {
    const payload = payloadFor(c, ev);
    const hash = hashFor(c, ev);
    const link = links.get(ev.id);
    if (link && link.hash === hash) continue;
    const { gid, etag } = await writeEvent(c, ev.id, payload, link?.googleEventId);
    saveEventLink(c, ev.id, gid, etag, hash);
  }

  // Links whose event is gone or no longer mine. Past events outside the window stay on Google.
  const wanted = new Set(desired.map((e) => e.id));
  const candidates = [...links.keys()].filter((id) => !wanted.has(id));
  const stillMine = new Set<string>();
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const rows = c.db
      .select({ id: eventAssignee.eventId })
      .from(eventAssignee)
      .where(and(eq(eventAssignee.userId, c.userId), inArray(eventAssignee.eventId, candidates.slice(i, i + CHUNK))))
      .all();
    for (const r of rows) stillMine.add(r.id);
  }
  for (const id of candidates) {
    if (stillMine.has(id)) continue;
    await removeFromGoogle(c, links.get(id)!.googleEventId);
    dropEventLink(c, id);
  }
}

// --- one run ---

function resetCalendar(db: Db, userId: string) {
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    setLink(t, userId, { calendarId: null, syncToken: null });
    t.delete(googleEventLink).where(eq(googleEventLink.userId, userId)).run();
  });
}

function ownerLocale(db: Db, userId: string): Locale {
  const row = db.select({ locale: user.locale }).from(user).where(eq(user.id, userId)).get();
  return isLocale(row?.locale) ? row.locale : "it";
}

async function runPass(db: Db, userId: string, deps: Deps, google: GoogleCalendarClient, session: GoogleSession) {
  let link = getLink(db, userId)!;
  if (!link.calendarId) {
    const description = tFor(notifyCalendar, ownerLocale(db, userId))("google.calendarDescription");
    const cal = await google.insertCalendar(session, { summary: CALENDAR_NAME, timeZone: "Europe/Rome", description });
    setLink(db, userId, { calendarId: cal.id, syncToken: null });
    link = getLink(db, userId)!;
  }
  const c: Ctx = {
    db,
    userId,
    deps: depsWithoutSelf(deps, userId),
    google,
    session,
    calendarId: link.calendarId!,
    prefs: { timedReminderMin: link.timedReminderMin, allDayReminderMin: link.allDayReminderMin },
    locale: ownerLocale(db, userId),
    now: deps.now(),
  };
  await pull(c);
  await push(c);
}

function failureMessage(e: unknown): string {
  if (e instanceof GoogleApiError) {
    if (e.status === 401 || e.status === 403) return MSG_FORBIDDEN;
    if (e.status === 0 || e.status >= 500) return MSG_DOWN;
  }
  return MSG_GENERIC;
}

/** Logs without tokens: Google errors carry only status and reason. */
function logFailure(userId: string, e: unknown) {
  const what = e instanceof GoogleApiError ? e.message : e instanceof Error ? `${e.name}: ${e.message.slice(0, 200)}` : "errore";
  console.error(`[google-calendar] sync ${userId}: ${what}`);
}

/**
 * One pull-then-push round for a user. Records the outcome in the link (`status`, `lastError`,
 * `lastSyncAt`); never throws on Google errors. Callers that may overlap use `syncGoogleCalendarUser`.
 */
export async function syncUser(db: Db, userId: string, deps: Deps, google: GoogleCalendarClient): Promise<void> {
  const link = getLink(db, userId);
  if (!link || link.status === "revoked") return;
  let session: GoogleSession;
  try {
    session = { userId, refreshToken: decryptRefreshToken(userId, link.refreshTokenEnc) };
  } catch {
    setLink(db, userId, { status: "error", lastError: MSG_DECRYPT });
    return;
  }
  try {
    try {
      await runPass(db, userId, deps, google, session);
    } catch (e) {
      if (!(e instanceof CalendarGone)) throw e;
      // calendar deleted on the phone: forget the mappings and rebuild everything in a new one
      resetCalendar(db, userId);
      await runPass(db, userId, deps, google, session);
    }
    setLink(db, userId, { status: "active", lastError: null, lastSyncAt: deps.now() });
  } catch (e) {
    if (isInvalidGrant(e)) {
      setLink(db, userId, { status: "revoked", lastError: MSG_REVOKED });
      fireNotify(deps, {
        userIds: [userId],
        text: (locale) => ({
          title: tFor(notifyText, locale)("google.revokedTitle"),
          body: tFor(notifyText, locale)("google.revokedBody"),
        }),
        url: "/profilo#profilo-google",
      });
      return;
    }
    if (isRateLimit(e)) return; // resume next round, not an error for the person
    logFailure(userId, e);
    setLink(db, userId, { status: "error", lastError: e instanceof CalendarGone ? MSG_GENERIC : failureMessage(e) });
  }
}

// --- scheduling ---

const running = new Map<string, { rerun: boolean; done: Promise<void> }>();

/**
 * Syncs one user and waits for the end. Runs for the same user never overlap (one pm2 process):
 * a call during a run sets the "rerun" flag and shares that run's promise, so the changes that
 * triggered it are seen by one more round. Never throws.
 */
export function syncGoogleCalendarUser(db: Db, userId: string, deps: Deps, client: GoogleCalendarClient): Promise<void> {
  const cur = running.get(userId);
  if (cur) {
    cur.rerun = true;
    return cur.done;
  }
  const state = { rerun: false, done: Promise.resolve() };
  running.set(userId, state);
  state.done = (async () => {
    try {
      do {
        state.rerun = false;
        await syncUser(db, userId, deps, client);
      } while (state.rerun);
    } catch (e) {
      logFailure(userId, e);
    } finally {
      running.delete(userId);
    }
  })();
  return state.done;
}

let cached: { key: string; client: GoogleCalendarClient } | null = null;

/** Production client singleton (keeps the access-token cache); null when the OAuth client is not configured. */
export function getGoogleCalendarClient(): GoogleCalendarClient | null {
  const cfg = googleCalendarConfig();
  if (!cfg) return null;
  const key = `${cfg.clientId}:${cfg.clientSecret}`;
  if (cached?.key !== key) cached = { key, client: createGoogleCalendarClient({ clientId: cfg.clientId, clientSecret: cfg.clientSecret }) };
  return cached.client;
}

/** Fire-and-forget: sync these users right away (only the connected ones). Never throws. */
export function kickGoogleCalendarSync(userIds: string[]): void {
  try {
    const client = getGoogleCalendarClient();
    if (!client || userIds.length === 0) return;
    const ids = [...new Set(userIds)];
    setTimeout(() => {
      void (async () => {
        const db = getDb();
        const deps = getDeps();
        const linked = db
          .select({ userId: googleCalendarLink.userId })
          .from(googleCalendarLink)
          .where(and(inArray(googleCalendarLink.userId, ids), ne(googleCalendarLink.status, "revoked")))
          .all();
        await Promise.all(linked.map((l) => syncGoogleCalendarUser(db, l.userId, deps, client)));
      })().catch((e) => logFailure("kick", e));
    }, 0);
  } catch (e) {
    logFailure("kick", e);
  }
}

/** Worker step: every active or errored link of a user who is not banned, one after the other. */
export async function runGoogleCalendarSync(db: Db, deps: Deps, client: GoogleCalendarClient | null = getGoogleCalendarClient()): Promise<void> {
  if (!client) return;
  const rows = db
    .select({ userId: googleCalendarLink.userId })
    .from(googleCalendarLink)
    .innerJoin(user, eq(user.id, googleCalendarLink.userId))
    .where(and(ne(googleCalendarLink.status, "revoked"), sql`coalesce(${user.banned}, 0) = 0`))
    .all();
  for (const r of rows) await syncGoogleCalendarUser(db, r.userId, deps, client);
}
