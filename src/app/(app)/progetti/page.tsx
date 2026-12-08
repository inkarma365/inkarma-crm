import type { Metadata } from "next";
import Link from "next/link";
import { JobsTable } from "@/components/job/jobs-table";
import { FilterChips, FilterGroupMenu, FilterMenu, type FilterGroup, type FilterOption } from "@/components/job/list-filters";
import { STATUS_TONE } from "@/components/job/status-badge";
import { PageHeader } from "@/components/shell/page-header";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { categoryColorClass } from "@/domain/categories";
import { URGENCY_OPTIONS } from "@/domain/intake";
import { isTerminal, STATUSES } from "@/domain/status";
import { requireUser } from "@/lib/session";
import {
  categoryCounts,
  LIST_LIMIT,
  listJobs,
  listUsers,
  parseIdList,
  parseStatusFilter,
  parseUrgency,
  statusCounts,
} from "@/server/job-list";
import { listCategories } from "@/server/categories";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Progetti · inKarma CRM" };

type Current = {
  stato?: string;
  assegnatario?: string;
  urgenza?: string;
  q?: string;
  categoria?: string[];
  servizio?: string[];
};

/** Project list. Filters live in the URL: `?categoria=a&categoria=b&servizio=x&stato=…&assegnatario=<userId>&urgenza=…&q=…` (several categories / services = any of them). */
export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const db = getDb();

  const status = parseStatusFilter(sp.stato);
  const urgency = parseUrgency(sp.urgenza);
  const users = listUsers(db);
  const assigneeParam = sp.assegnatario === "me" ? me.id : sp.assegnatario;
  const assigneeId = typeof assigneeParam === "string" && users.some((u) => u.id === assigneeParam) ? assigneeParam : undefined;

  const catalog = listCategories(db, { includeArchived: true });
  const categoryIds = parseIdList(sp.categoria, catalog.map((c) => c.id));
  const serviceIds = parseIdList(sp.servizio, catalog.flatMap((c) => c.services.map((s) => s.id)));
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) || undefined : undefined;

  const counts = statusCounts(db, { categoryIds, assigneeId, urgency, serviceIds, q });
  const perCategory = categoryCounts(db, { status, assigneeId, urgency, serviceIds, q });
  const rows = listJobs(db, { categoryIds, status, assigneeId, urgency, serviceIds, q });
  const { staleDays } = getSettings(db);

  const current: Current = {
    stato: status === "aperte" ? undefined : status,
    assegnatario: assigneeId,
    urgenza: urgency,
    q,
    categoria: categoryIds,
    servizio: serviceIds,
  };
  const href = (patch: Partial<Current>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) {
      for (const one of Array.isArray(v) ? v : [v]) if (one) p.append(k, one);
    }
    const s = p.toString();
    return `/progetti${s ? `?${s}` : ""}`;
  };
  const toggle = (list: string[] | undefined, id: string) => {
    const next = list?.includes(id) ? list.filter((x) => x !== id) : [...(list ?? []), id];
    return next.length ? next : undefined;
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
  // an archived category only shows while it still has projects here or is selected
  const categoryOptions: FilterOption[] = [
    { href: href({ categoria: undefined }), label: "Tutte", active: !categoryIds },
    ...catalog
      .filter((c) => !c.archived || categoryIds?.includes(c.id) || (perCategory[c.id] ?? 0) > 0)
      .map((c) => {
        const cls = categoryColorClass(c.color);
        return {
          href: href({ categoria: toggle(categoryIds, c.id) }),
          label: c.label,
          count: perCategory[c.id] ?? 0,
          active: !!categoryIds?.includes(c.id),
          multi: true,
          dot: cls.dot,
          activeClass: cls.selected,
        };
      }),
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
  const serviceGroups: FilterGroup[] = catalog
    .map((c) => ({
      label: c.label,
      options: c.services
        .filter((s) => !s.archived || serviceIds?.includes(s.id))
        .map((s) => ({ href: href({ servizio: toggle(serviceIds, s.id) }), label: s.label, active: !!serviceIds?.includes(s.id) })),
    }))
    .filter((g) => g.options.length > 0);
  const serviceLabels = catalog.flatMap((c) => c.services).filter((s) => serviceIds?.includes(s.id)).map((s) => s.label);
  const serviceSummary = serviceLabels.length === 0 ? "Tutti" : serviceLabels.length === 1 ? serviceLabels[0] : `${serviceLabels.length} servizi`;
  const filtered = status !== "aperte" || !!assigneeId || !!urgency || !!categoryIds || !!serviceIds || !!q;

  return (
    <>
      <PageHeader title="Progetti" />
      <div className="mb-4 space-y-3">
        <FilterChips label="Filtra per categoria" options={categoryOptions} />
        <FilterChips label="Filtra per stato" options={statusOptions} />
        <div className="flex flex-wrap items-center gap-2">
          {serviceGroups.length > 0 && <FilterGroupMenu label="Servizio" summary={serviceSummary} groups={serviceGroups} />}
          <FilterMenu label="Assegnatario" options={assigneeOptions} />
          <FilterMenu label="Urgenza" options={urgencyOptions} />
          <form action="/progetti" method="get" role="search" className="flex items-center gap-1.5">
            {/* the other filters stay when searching */}
            {Object.entries({ ...current, q: undefined }).flatMap(([k, v]) =>
              (Array.isArray(v) ? v : [v]).filter(Boolean).map((one) => <input key={`${k}:${one}`} type="hidden" name={k} value={one} />),
            )}
            <Input type="search" name="q" defaultValue={q ?? ""} placeholder="Cerca progetto o cliente" aria-label="Cerca progetti" className="h-11 w-56 md:h-8" />
            <Button type="submit" variant="outline" className="h-11 md:h-8">
              Cerca
            </Button>
          </form>
          {filtered && (
            <Link href="/progetti" className="inline-flex h-11 items-center px-2 text-sm text-muted-foreground underline-offset-4 hover:underline md:h-8">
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
