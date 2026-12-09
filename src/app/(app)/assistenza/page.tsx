import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import Link from "next/link";
import { AutoRefresh } from "@/components/tickets/staff/auto-refresh";
import { TicketList, type ListItem } from "@/components/tickets/staff/ticket-list";
import { FilterChips, FilterMenu, type FilterOption } from "@/components/job/list-filters";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getLocale, getT } from "@/i18n/server";
import labels from "@/i18n/messages/labels";
import ticketsPage from "@/i18n/messages/tickets-page";
import { getDb } from "@/db/client";
import { TICKET_CATEGORIES, TICKET_PRIORITIES, type TicketCategory, type TicketPriority } from "@/domain/tickets/types";
import { requireUser } from "@/lib/session";
import { canUseTickets, ticketConfig } from "@/server/tickets/core";
import { listTickets, parseTicketView, ticketAssignees, TICKET_VIEWS, type TicketFilter } from "@/server/tickets/staff";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ticketsPage);
  return { title: t("meta.list") };
}

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Support desk. Filters live in the URL: `?vista=…&categoria=…&priorita=0..3&assegnatario=<id|nessuno|me>&sla=ritardo|rischio&q=…&pagina=n`. */
export default async function AssistenzaPage({ searchParams }: { searchParams: Promise<Params> }) {
  const t = await getT(ticketsPage);
  const tl = await getT(labels);
  const locale = await getLocale();
  const me = await requireUser();
  const db = getDb();
  if (!canUseTickets(db, me)) forbidden();
  const sp = await searchParams;
  const config = ticketConfig(db);
  const assignees = ticketAssignees(db, me);

  const view = parseTicketView(one(sp.vista), me);
  const category = TICKET_CATEGORIES.find((c) => c === one(sp.categoria)) as TicketCategory | undefined;
  const prio = Number(one(sp.priorita));
  const priority = one(sp.priorita) !== undefined && (TICKET_PRIORITIES as readonly number[]).includes(prio) ? (prio as TicketPriority) : undefined;
  const assigneeParam = one(sp.assegnatario) === "me" ? me.id : one(sp.assegnatario);
  const assignee = assigneeParam === "nessuno" || assignees.some((a) => a.id === assigneeParam) ? assigneeParam : undefined;
  const sla = one(sp.sla) === "ritardo" || one(sp.sla) === "rischio" ? (one(sp.sla) as "ritardo" | "rischio") : undefined;
  const q = (one(sp.q) ?? "").trim().slice(0, 100) || undefined;
  const page = Math.max(1, Math.min(10_000, Math.trunc(Number(one(sp.pagina))) || 1));

  const filter: TicketFilter = { view, category, priority, assignee, sla, q };
  const now = new Date();
  const list = listTickets(db, me, filter, page, { now });

  const current: Record<string, string | undefined> = {
    vista: view === "da_gestire" ? undefined : view,
    categoria: category,
    priorita: priority === undefined ? undefined : String(priority),
    assegnatario: assignee,
    sla,
    q,
  };
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return `/assistenza${s ? `?${s}` : ""}`;
  };

  const views = { da_gestire: "today", miei: "mine", non_assegnati: "unassigned", in_attesa: "waiting", risolti: "resolved", tutti: "all", spam: "spam", da_confermare: "toConfirm" } as const;
  const tabs: FilterOption[] = TICKET_VIEWS.filter((v) => v !== "da_confermare" || me.role === "admin").map((v) => ({
    href: href({ vista: v === "da_gestire" ? undefined : v, pagina: undefined }),
    label: t(`view.${views[v]}`),
    count: list.counts[v],
    active: v === view,
  }));
  const categoryOptions: FilterOption[] = [
    { href: href({ categoria: undefined }), label: t("filter.all"), active: !category },
    ...TICKET_CATEGORIES.map((c) => ({ href: href({ categoria: c }), label: tl(`tickets.category.${c}`), active: category === c })),
  ];
  const priorityOptions: FilterOption[] = [
    { href: href({ priorita: undefined }), label: t("filter.all"), active: priority === undefined },
    ...[...TICKET_PRIORITIES].reverse().map((p) => ({ href: href({ priorita: String(p) }), label: labels[locale].tickets.priority[p], active: priority === p })),
  ];
  const assigneeOptions: FilterOption[] = [
    { href: href({ assegnatario: undefined }), label: t("filter.allAssignees"), active: !assignee },
    { href: href({ assegnatario: me.id }), label: t("filter.me"), active: assignee === me.id },
    { href: href({ assegnatario: "nessuno" }), label: t("filter.unassigned"), active: assignee === "nessuno" },
    ...assignees.filter((a) => a.id !== me.id).map((a) => ({ href: href({ assegnatario: a.id }), label: a.name, active: assignee === a.id })),
  ];
  const slaOptions: FilterOption[] = [
    { href: href({ sla: undefined }), label: t("filter.all"), active: !sla },
    { href: href({ sla: "ritardo" }), label: t("filter.late"), active: sla === "ritardo" },
    { href: href({ sla: "rischio" }), label: t("filter.atRisk"), active: sla === "rischio" },
  ];
  const filtered = !!(category || priority !== undefined || assignee || sla || q);
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));

  const items: ListItem[] = list.rows.map((r) => ({
    id: r.id,
    code: r.code,
    subject: r.subject,
    aiSummary: r.aiSummary,
    status: r.status,
    category: r.category,
    priority: r.priority,
    blocking: r.blocking,
    requesterName: r.requesterName,
    customerName: r.customer?.name ?? null,
    assigneeName: r.assignee?.name ?? null,
    needsReply: r.needsReply,
    sla: { state: r.sla.state, remainingMs: r.sla.remainingMs },
    updatedAt: r.updatedAt.getTime(),
  }));

  return (
    <>
      <AutoRefresh />
      <PageHeader
        title={t("title")}
        actions={
          me.role === "admin" ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/impostazioni/assistenza">{t("settings")}</Link>
            </Button>
          ) : undefined
        }
      />
      {!config.ready && (
        <p role="status" className="mb-4 rounded-xl border border-mail-important/40 bg-mail-important/10 px-4 py-3 text-sm">
          {config.settings.enabled
            ? t("notice.enabledNoMailbox")
            : t("notice.disabled")}
        </p>
      )}
      <div className="mb-4 space-y-3">
        <FilterChips label={t("filter.view")} options={tabs} />
        <div className="flex flex-wrap items-center gap-2">
          <FilterMenu label={t("filter.category")} options={categoryOptions} />
          <FilterMenu label={t("filter.priority")} options={priorityOptions} />
          <FilterMenu label={t("filter.assignee")} options={assigneeOptions} />
          <FilterMenu label={t("filter.sla")} options={slaOptions} />
          <form action="/assistenza" method="get" role="search" className="flex items-center gap-1.5">
            {Object.entries({ ...current, q: undefined }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
            <Input type="search" name="q" defaultValue={q ?? ""} placeholder={t("filter.search")} aria-label={t("filter.searchAria")} className="h-11 w-60 md:h-8" />
            <Button type="submit" variant="outline" className="h-11 md:h-8">{t("filter.searchButton")}</Button>
          </form>
          {filtered && (
            <Link href={href({ categoria: undefined, priorita: undefined, assegnatario: undefined, sla: undefined, q: undefined, pagina: undefined })} className="inline-flex h-11 items-center px-2 text-sm text-muted-foreground underline-offset-4 hover:underline md:h-8">
              {t("filter.reset")}
            </Link>
          )}
        </div>
      </div>
      <TicketList items={items} assignees={assignees} now={now.getTime()} empty={filtered ? t("empty.filtered") : t("empty.view")} />
      {pages > 1 && (
        <nav aria-label={t("pager.aria")} className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={href({ pagina: String(page - 1) })} className="underline-offset-4 hover:underline">{t("pager.previous")}</Link> : <span />}
          <span className="text-muted-foreground">{t.plural("pager.summary", list.total, { page, pages, total: list.total })}</span>
          {page < pages ? <Link href={href({ pagina: String(page + 1) })} className="underline-offset-4 hover:underline">{t("pager.next")}</Link> : <span />}
        </nav>
      )}
    </>
  );
}
