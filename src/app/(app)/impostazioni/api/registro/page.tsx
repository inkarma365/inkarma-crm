import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SettingsCard } from "@/components/settings/section";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { formatDateTime } from "@/lib/format";
import { requireAdmin } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AUDIT_STATUS_FILTERS, listApiKeys, queryAudit } from "@/server/api/admin";
import { auditFiltersFrom } from "./filters";

export const metadata: Metadata = { title: "Registro API · inKarma CRM" };

const PAGE_SIZE = 50;
const STATUS_LABEL: Record<(typeof AUDIT_STATUS_FILTERS)[number], string> = {
  ok: "Riuscite (< 400)",
  "401": "401 Non autenticata",
  "403": "403 Permesso negato",
  "404": "404 Non trovata",
  "422": "422 Dati non validi",
  "429": "429 Troppe richieste",
  "5xx": "Errori del server (5xx)",
};

const field = "h-11 w-full rounded-md border border-input bg-transparent px-2 text-sm md:h-9";

export default async function ApiAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);
  const filters = auditFiltersFrom({ get: one });
  const page = Math.max(1, Math.floor(Number(one("pagina")) || 1));
  const db = getDb();
  const rows = queryAudit(db, filters, { limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
  const more = rows.length > PAGE_SIZE;
  const shown = rows.slice(0, PAGE_SIZE);
  const keys = listApiKeys(db, new Date());

  const qs = (extra: Record<string, string | number>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ chiave: filters.keyId, stato: filters.status, operazione: filters.operation, dal: filters.from, al: filters.to })) {
      if (v) u.set(k, v);
    }
    for (const [k, v] of Object.entries(extra)) u.set(k, String(v));
    const s = u.toString();
    return s ? `?${s}` : "";
  };

  return (
    <div className="grid gap-5">
      <SettingsCard
        id="api-registro"
        title="Registro delle richieste"
        description="Una riga per ogni richiesta autenticata, conservata 90 giorni. Mai corpi, query o credenziali."
        action={
          <a href={`/impostazioni/api/registro/export${qs({})}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")} download>
            <Download aria-hidden />
            Esporta CSV
          </a>
        }
      >
        <form method="get" className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Filtri del registro">
          <label className="grid gap-1.5 text-sm font-medium">
            Chiave
            <select name="chiave" className={field} defaultValue={filters.keyId ?? ""}>
              <option value="">Tutte</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Stato
            <select name="stato" className={field} defaultValue={filters.status ?? ""}>
              <option value="">Tutti</option>
              {AUDIT_STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Operazione
            <input name="operazione" className={field} defaultValue={filters.operation ?? ""} placeholder="customers.get" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Dal
            <input name="dal" type="date" className={field} defaultValue={filters.from ?? ""} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Al
            <input name="al" type="date" className={field} defaultValue={filters.to ?? ""} />
          </label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
            <button type="submit" className={cn(buttonVariants(), "h-11 md:h-8")}>
              Filtra
            </button>
            <Link href="/impostazioni/api/registro" className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              Azzera
            </Link>
          </div>
        </form>

        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna richiesta con questi filtri.</p>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Chiave</TableHead>
                  <TableHead>Operazione</TableHead>
                  <TableHead>Risorsa</TableHead>
                  <TableHead>Stato</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead className="text-right">ms</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(r.at)}</TableCell>
                    <TableCell>{r.keyName}</TableCell>
                    <TableCell>
                      <span className="font-mono text-xs">{r.method}</span> {r.operationId ?? "—"}
                    </TableCell>
                    <TableCell className="max-w-48 truncate">{r.resourceType ? `${r.resourceType} ${r.resourceId ?? ""}` : "—"}</TableCell>
                    <TableCell>
                      <Badge variant={r.status >= 400 ? "destructive" : "outline"}>{r.status}</Badge>
                      {r.errorCode && <span className="ml-1.5 text-xs text-muted-foreground">{r.errorCode}</span>}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{r.ip ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.durationMs}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <nav aria-label="Pagine del registro" className="mt-4 flex items-center justify-between gap-2 text-sm">
          {page > 1 ? (
            <Link href={`/impostazioni/api/registro${qs({ pagina: page - 1 })}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              Più recenti
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">Pagina {page}</span>
          {more ? (
            <Link href={`/impostazioni/api/registro${qs({ pagina: page + 1 })}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              Più vecchie
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </SettingsCard>
      <p className="text-sm text-muted-foreground">
        <Link href="/impostazioni/api" className="underline underline-offset-2">
          Torna a chiavi e account
        </Link>
      </p>
    </div>
  );
}
