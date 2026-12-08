import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { AppBadgeSync } from "@/components/today/app-badge-sync";
import { ApprovalsCard } from "@/components/today/approvals-card";
import { MailCard } from "@/components/today/mail-card";
import { TicketsCard } from "@/components/today/tickets-card";
import { QuickAddTask } from "@/components/today/quick-add-task";
import { TodoList } from "@/components/today/todo-list";
import { getDb } from "@/db/client";
import { categoryColorClass } from "@/domain/categories";
import { dayLabel } from "@/domain/calendar";
import { romeDateKey, romeParts } from "@/domain/rome-time";
import { cn } from "@/lib/utils";
import { requireUser } from "@/lib/session";
import { listCategories } from "@/server/categories";
import { getDeps } from "@/server/deps";
import { listUsers } from "@/server/job-list";
import { getTodo } from "@/server/todo";

export const metadata: Metadata = { title: "Oggi · inKarma CRM" };

function greeting(now: Date): string {
  const h = romeParts(now).hour;
  return h < 13 ? "Buongiorno" : h < 18 ? "Buon pomeriggio" : "Buonasera";
}

/**
 * Home = the personal "Da fare" list of whoever is logged in (Task 15b): today's appointments,
 * pinned items, the rest by priority, then the projects waiting on the customer.
 */
export default async function OggiPage() {
  const me = await requireUser();
  const db = getDb();
  const now = new Date();
  const data = getTodo(db, me.id, now, { baseUrl: getDeps().baseUrl });
  const categories = listCategories(db, { includeArchived: true });
  const firstName = me.name.trim().split(/\s+/)[0] ?? "";

  return (
    // a reading column on wide screens: rows stretched to 1100 px are hard to scan
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Oggi"
        description={`${greeting(now)}${firstName ? `, ${firstName}` : ""} · ${dayLabel(romeDateKey(now))}`}
        actions={<QuickAddTask users={listUsers(db)} meId={me.id} />}
      />
      <AppBadgeSync count={data.badgeCount} />
      <nav aria-label="I miei progetti aperti" className="-mt-3 mb-6 flex flex-wrap gap-2">
        <Link
          href="/progetti?assegnatario=me"
          className="inline-flex h-11 items-center gap-2 rounded-full border bg-card px-3.5 text-sm shadow-xs transition-colors hover:bg-muted md:h-8 md:px-3"
        >
          Progetti aperti
          <span className="font-semibold tabular-nums">{data.openJobs}</span>
        </Link>
        {categories
          .filter((c) => (data.counts[c.id] ?? 0) > 0)
          .map((c) => (
            <Link
              key={c.id}
              href={`/progetti?assegnatario=me&categoria=${encodeURIComponent(c.id)}`}
              className="inline-flex h-11 items-center gap-2 rounded-full border bg-card px-3.5 text-sm shadow-xs transition-colors hover:bg-muted md:h-8 md:px-3"
            >
              <span className={cn("size-2 rounded-full", categoryColorClass(c.color).dot)} aria-hidden />
              {c.label}
              <span className="font-semibold tabular-nums">{data.counts[c.id]}</span>
            </Link>
          ))}
      </nav>
      <ApprovalsCard db={db} user={me} />
      <MailCard db={db} user={me} />
      <TicketsCard db={db} user={me} />
      <TodoList data={data} />
    </div>
  );
}
