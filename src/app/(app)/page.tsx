import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { WS_DOT } from "@/components/shell/nav-items";
import { AppBadgeSync } from "@/components/today/app-badge-sync";
import { QuickAddTask } from "@/components/today/quick-add-task";
import { TodoList } from "@/components/today/todo-list";
import { getDb } from "@/db/client";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { dayLabel } from "@/domain/calendar";
import { romeDateKey, romeParts } from "@/domain/rome-time";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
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
  const firstName = me.name.trim().split(/\s+/)[0] ?? "";
  const wsKeys = Object.keys(WORKSPACES) as Workspace[];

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
        {wsKeys.map((ws) => (
          <Link
            key={ws}
            href={`/w/${ws}?assegnatario=${encodeURIComponent(me.id)}`}
            className="inline-flex h-11 items-center gap-2 rounded-full border bg-card px-3.5 text-sm shadow-xs transition-colors hover:bg-muted md:h-8 md:px-3"
          >
            <span className={cn("size-2 rounded-full", WS_DOT[ws])} aria-hidden />
            {WORKSPACES[ws].label}
            <span className="font-semibold tabular-nums">{data.counts[ws]}</span>
          </Link>
        ))}
      </nav>
      <TodoList data={data} />
    </div>
  );
}
