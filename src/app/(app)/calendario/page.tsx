import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";
import { getDb } from "@/db/client";
import { parseCalendarParams, viewRange } from "@/domain/calendar";
import { romeDateKey } from "@/domain/rome-time";
import { getT } from "@/i18n/server";
import calendarView from "@/i18n/messages/calendar-view";
import { requireUser } from "@/lib/session";
import { listCategories } from "@/server/categories";
import { listEvents } from "@/server/events";
import { listUsers } from "@/server/job-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(calendarView);
  return { title: t("pageTitle") };
}

/**
 * Unified calendar. `?vista=mese|settimana|agenda` (none: Agenda on phones, Month on desktop),
 * `?d=YYYY-MM-DD` (default today, Europe/Rome), `?filtro=miei` or `?persona=<user id>`, `?categoria=<id>` (repeatable).
 */
export default async function CalendarioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const today = romeDateKey(new Date());
  const parsed = parseCalendarParams(await searchParams, today);
  const { view, date } = parsed;
  const db = getDb();
  const categories = listCategories(db, { includeArchived: true, locale: me.locale });
  const categoryIds = parsed.categoryIds.filter((id) => categories.some((c) => c.id === id));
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
    categoryIds,
    userId: who === "miei" ? me.id : who === "tutti" ? undefined : who,
    locale: me.locale,
  });

  return (
    <CalendarView
      view={view}
      date={date}
      today={today}
      who={who}
      categoryIds={categoryIds}
      // an archived category only stays as a chip while it is selected, so the filter can be seen and removed
      categories={categories
        .filter((c) => !c.archived || categoryIds.includes(c.id))
        .map(({ id, label, color, archived }) => ({ id, label: archived ? `${label} (archiviata)` : label, color }))}
      events={events}
      users={users}
      meId={me.id}
    />
  );
}
