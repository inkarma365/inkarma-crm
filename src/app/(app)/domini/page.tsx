import { Globe, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DomainFormDialog } from "@/components/domain/domain-form-dialog";
import { ExpiryBadge, LastCheck, SiteStatusDot } from "@/components/domain/site-status";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { displayDomainName } from "@/domain/domain-name";
import { romeDateKey } from "@/domain/rome-time";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DOMAIN_FILTERS, domainKpis, listDomains, type DomainFilter, type DomainListRow } from "@/server/domains";

export const metadata: Metadata = { title: "Domini · inKarma CRM" };

const FILTER_LABELS: Record<DomainFilter, string> = {
  tutti: "Tutti",
  problemi: "Con problemi",
  in_scadenza: "In scadenza (60 gg)",
  non_gestiti: "Non gestiti da noi",
};

const href = (filter: DomainFilter, q: string) => {
  const p = new URLSearchParams();
  if (filter !== "tutti") p.set("filtro", filter);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `/domini?${s}` : "/domini";
};

function Kpi({ label, value, tone }: { label: string; value: number; tone?: "bad" | "warn" }) {
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "text-2xl font-semibold tabular-nums",
          value > 0 && tone === "bad" && "text-red-700 dark:text-red-400",
          value > 0 && tone === "warn" && "text-amber-700 dark:text-amber-400",
        )}
      >
        {value}
      </p>
    </div>
  );
}

const Registrar = ({ d }: { d: DomainListRow }) => <>{d.registrar ?? <span className="text-muted-foreground">—</span>}</>;

/** All domains of all customers: site status, expiry, registrar and DNS at a glance. GET `?q=&filtro=` works without JS. */
export default async function DominiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const filter = DOMAIN_FILTERS.find((f) => f === sp.filtro) ?? "tutti";
  const db = getDb();
  const now = new Date();
  const today = romeDateKey(now);
  const all = listDomains(db, {}, today);
  const rows = q || filter !== "tutti" ? listDomains(db, { q, filter }, today) : all;
  const kpi = domainKpis(all);
  const counts: Record<DomainFilter, number> = {
    tutti: all.length,
    problemi: all.filter((d) => d.hasProblem).length,
    in_scadenza: all.filter((d) => d.daysLeft !== null && d.daysLeft <= 60).length,
    non_gestiti: all.filter((d) => !d.managedByUs).length,
  };

  return (
    <>
      <PageHeader title="Domini" actions={<DomainFormDialog />} />

      <dl className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Riepilogo">
        <Kpi label="Domini" value={kpi.total} />
        <Kpi label="Siti con problemi" value={kpi.problems} tone="bad" />
        <Kpi label="In scadenza entro 30 giorni" value={kpi.expiring} tone="warn" />
        <Kpi label="Scaduti" value={kpi.expired} tone="bad" />
      </dl>

      <form role="search" action="/domini" className="mb-3 flex max-w-xl gap-2">
        {filter !== "tutti" && <input type="hidden" name="filtro" value={filter} />}
        <Input
          name="q"
          type="search"
          defaultValue={q}
          aria-label="Cerca domini"
          placeholder="Dominio o cliente"
          className="h-11 md:h-9"
          autoComplete="off"
          enterKeyHint="search"
        />
        <Button type="submit" variant="outline" className="h-11 md:h-9">
          <Search aria-hidden />
          Cerca
        </Button>
      </form>

      <nav aria-label="Filtri" className="mb-4 flex flex-wrap gap-2">
        {DOMAIN_FILTERS.map((f) => (
          <Link
            key={f}
            href={href(f, q)}
            aria-current={f === filter ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm md:min-h-8",
              f === filter ? "border-foreground/30 bg-muted font-semibold" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            {FILTER_LABELS[f]}
            <span className="tabular-nums text-muted-foreground">{counts[f]}</span>
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Globe className="size-6" aria-hidden />
          </span>
          <p className="font-medium">{all.length === 0 ? "Nessun dominio ancora" : "Nessun dominio trovato"}</p>
          <p className="max-w-xs text-sm text-muted-foreground">
            {all.length === 0 ? "Aggiungi il primo con «Nuovo dominio»: scadenza e DNS si leggono da soli." : "Prova con un altro filtro o un'altra ricerca."}
          </p>
        </div>
      ) : (
        <>
          {/* phones */}
          <ul className="divide-y rounded-lg border md:hidden">
            {rows.map((d) => (
              <li key={d.id}>
                <Link href={`/domini/${d.id}`} className="block space-y-1.5 px-3 py-3 active:bg-muted/60">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium">{displayDomainName(d.name)}</span>
                    <SiteStatusDot domain={d} />
                  </span>
                  <span className="block truncate text-sm text-muted-foreground">{d.customerLabel}</span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <ExpiryBadge expiryKey={d.expiryKey} daysLeft={d.daysLeft} />
                    {!d.managedByUs && <span className="text-xs text-muted-foreground">Non gestito da noi</span>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[d.registrar, d.dnsProvider && `DNS ${d.dnsProvider}`].filter(Boolean).join(" · ") || "Registrar e DNS non ancora letti"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {/* tablets and desktop */}
          <div className="hidden overflow-hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Sito</TableHead>
                  <TableHead>Dominio</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Scadenza</TableHead>
                  <TableHead>Registrar</TableHead>
                  <TableHead>DNS</TableHead>
                  <TableHead className="text-right">Ultimo controllo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => (
                  <TableRow key={d.id} className="relative">
                    <TableCell>
                      <SiteStatusDot domain={d} />
                    </TableCell>
                    <TableCell className="max-w-56 truncate">
                      <Link href={`/domini/${d.id}`} className="font-medium underline-offset-4 after:absolute after:inset-0 hover:underline">
                        {displayDomainName(d.name)}
                      </Link>
                      {!d.managedByUs && <span className="ml-2 text-xs text-muted-foreground">non gestito</span>}
                    </TableCell>
                    <TableCell className="max-w-48 truncate">
                      <Link href={`/clienti/${d.customerId}`} className="relative z-10 underline-offset-4 hover:underline">
                        {d.customerLabel}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <ExpiryBadge expiryKey={d.expiryKey} daysLeft={d.daysLeft} />
                    </TableCell>
                    <TableCell className="max-w-44 truncate">
                      <Registrar d={d} />
                    </TableCell>
                    <TableCell className="max-w-36 truncate">{d.dnsProvider ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-right text-sm whitespace-nowrap">
                      <LastCheck at={d.monitorEnabled ? d.siteCheckedAt : null} now={now} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
