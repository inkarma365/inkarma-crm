import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobsTable } from "@/components/job/jobs-table";
import { FilterChips, FilterMenu, type FilterOption } from "@/components/job/list-filters";
import { STATUS_TONE } from "@/components/job/status-badge";
import { PageHeader } from "@/components/shell/page-header";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { isWorkspace, PROJECT_TYPES, WORKSPACES, type Workspace } from "@/domain/catalog";
import { URGENCY_OPTIONS } from "@/domain/intake";
import { isTerminal, STATUSES } from "@/domain/status";
import { requireUser } from "@/lib/session";
import {
  LIST_LIMIT,
  listJobs,
  listUsers,
  parseProjectType,
  parseStatusFilter,
  parseUrgency,
  statusCounts,
} from "@/server/job-list";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Progetti · inKarma CRM" };

type Params = { stato?: string; assegnatario?: string; urgenza?: string; tipo?: string; q?: string };

/** Project list of a work line `/w/web|mkt`. Filters live in the URL: `?stato=…&assegnatario=<userId>&urgenza=…&tipo=…&q=…`. */
export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { ws } = await params;
  if (!isWorkspace(ws)) notFound();
  const workspace = ws as Workspace;
  const sp = await searchParams;
  const db = getDb();

  const status = parseStatusFilter(sp.stato);
  const urgency = parseUrgency(sp.urgenza);
  const users = listUsers(db);
  const assigneeId = typeof sp.assegnatario === "string" && users.some((u) => u.id === sp.assegnatario) ? sp.assegnatario : undefined;

  const type = parseProjectType(workspace, sp.tipo);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) || undefined : undefined;

  const counts = statusCounts(db, { workspace, assigneeId, urgency, type, q });
  const rows = listJobs(db, { workspace, status, assigneeId, urgency, type, q });
  const { staleDays } = getSettings(db);

  const current: Params = {
    stato: status === "aperte" ? undefined : status,
    assegnatario: assigneeId,
    urgenza: urgency,
    tipo: type,
    q,
  };
  const href = (patch: Params) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) q.set(k, v);
    const s = q.toString();
    return `/w/${workspace}${s ? `?${s}` : ""}`;
  };

  const open = STATUSES.filter((s) => !isTerminal(s.key)).reduce((n, s) => n + counts[s.key], 0);
  const all = STATUSES.reduce((n, s) => n + counts[s.key], 0);
  const statusOptions: FilterOption[] = [
    { href: href({ stato: undefined }), label: "Aperti", count: open, active: status === "aperte" },
    ...STATUSES.filter((s) => counts[s.key] > 0 || status === s.key).map((s) => ({
      href: href({ stato: s.key }),
      label: s.label,
      count: counts[s.key],
      active: status === s.key,
      dot: STATUS_TONE[s.key].dot,
    })),
    { href: href({ stato: "tutte" }), label: "Tutte", count: all, active: status === "tutte" },
  ];
  const others = users.filter((u) => u.id !== me.id);
  const assigneeOptions: FilterOption[] = [
    { href: href({ assegnatario: undefined }), label: "Tutti", active: !assigneeId },
    { href: href({ assegnatario: me.id }), label: "Me", active: assigneeId === me.id },
    ...others.map((u) => ({ href: href({ assegnatario: u.id }), label: u.name, active: assigneeId === u.id })),
  ];
  const urgencyOptions: FilterOption[] = [
    { href: href({ urgenza: undefined }), label: "Tutte", active: !urgency },
    ...URGENCY_OPTIONS.map((o) => ({ href: href({ urgenza: o.key }), label: o.label, active: urgency === o.key })),
  ];
  const typeOptions: FilterOption[] = [
    { href: href({ tipo: undefined }), label: "Tutti", active: !type },
    ...PROJECT_TYPES[workspace].map((t) => ({ href: href({ tipo: t.key }), label: t.label, active: type === t.key })),
  ];
  const filtered = status !== "aperte" || !!assigneeId || !!urgency || !!type || !!q;

  return (
    <>
      <PageHeader title={WORKSPACES[workspace].label} />
      <div className="mb-4 space-y-3">
        <FilterChips label="Filtra per stato" options={statusOptions} />
        <div className="flex flex-wrap items-center gap-2">
          <FilterMenu label="Tipo" options={typeOptions} />
          <FilterMenu label="Assegnatario" options={assigneeOptions} />
          <FilterMenu label="Urgenza" options={urgencyOptions} />
          <form action={`/w/${workspace}`} method="get" role="search" className="flex items-center gap-1.5">
            {/* the other filters stay when searching */}
            {Object.entries({ ...current, q: undefined }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
            <Input type="search" name="q" defaultValue={q ?? ""} placeholder="Cerca progetto o cliente" aria-label="Cerca progetti" className="h-11 w-56 md:h-8" />
            <Button type="submit" variant="outline" className="h-11 md:h-8">
              Cerca
            </Button>
          </form>
          {filtered && (
            <Link href={`/w/${workspace}`} className="inline-flex h-11 items-center px-2 text-sm text-muted-foreground underline-offset-4 hover:underline md:h-8">
              Azzera filtri
            </Link>
          )}
        </div>
      </div>
      <JobsTable
        rows={rows}
        staleDays={staleDays}
        empty={filtered ? "Nessun progetto con questi filtri." : "Nessun progetto"}
      />
      {rows.length === LIST_LIMIT && (
        <p className="mt-3 text-center text-xs text-muted-foreground">
          Mostrati i primi {LIST_LIMIT} progetti: usa i filtri o la ricerca per trovarne altre.
        </p>
      )}
    </>
  );
}
