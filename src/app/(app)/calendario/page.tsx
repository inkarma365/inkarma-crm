import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";
import { getDb } from "@/db/client";
import { parseCalendarParams, viewRange } from "@/domain/calendar";
import { romeDateKey } from "@/domain/rome-time";
import { requireUser } from "@/lib/session";
import { listEvents } from "@/server/events";
import { listUsers } from "@/server/job-list";

export const metadata: Metadata = { title: "Calendario · inKarma CRM" };

/**
 * Unified calendar. `?vista=mese|settimana|agenda` (none: Agenda on phones, Month on desktop),
 * `?d=YYYY-MM-DD` (default today, Europe/Rome), `?filtro=miei` or `?persona=<user id>`, `?ws=web|mkt`.
 */
export default async function CalendarioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const today = romeDateKey(new Date());
  const parsed = parseCalendarParams(await searchParams, today);
  const { view, date, ws } = parsed;
  const db = getDb();
  const users = listUsers(db);
  // a person chip for myself is "Solo miei"; an unknown or deactivated id falls back to everyone
  const who = parsed.who === me.id ? "miei" : parsed.who === "miei" || users.some((u) => u.id === parsed.who) ? parsed.who : "tutti";

  // automatic view: load what both the phone Agenda and the desktop Month show
  const ranges = view ? [viewRange(view, date)] : [viewRange("agenda", date), viewRange("mese", date)];
  const from = new Date(Math.min(...ranges.map((r) => r.from.getTime())));
  const to = new Date(Math.max(...ranges.map((r) => r.to.getTime())));
  const events = listEvents(db, {
    from,
    to,
    workspace: ws ?? undefined,
    userId: who === "miei" ? me.id : who === "tutti" ? undefined : who,
  });

  return (
    <CalendarView
      view={view}
      date={date}
      today={today}
      who={who}
      ws={ws}
      events={events}
      users={users}
      meId={me.id}
    />
  );
}
