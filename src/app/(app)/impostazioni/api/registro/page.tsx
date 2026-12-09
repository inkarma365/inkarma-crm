import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SettingsCard } from "@/components/settings/section";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import messages from "@/i18n/messages/api-settings";
import { getLocale, getT } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { formatDateTime } from "@/lib/format";
import { requireAdmin } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AUDIT_STATUS_FILTERS, listApiKeys, queryAudit } from "@/server/api/admin";
import { auditFiltersFrom } from "./filters";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(messages))("meta.log") };
}

const PAGE_SIZE = 50;
const field = "h-11 w-full rounded-md border border-input bg-transparent px-2 text-sm md:h-9";

export default async function ApiAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const locale = await getLocale();
  const t = tFor(messages, locale);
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
        title={t("log.allRequests")}
        description={t("log.description")}
        action={
          <a href={`/impostazioni/api/registro/export${qs({})}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")} download>
            <Download aria-hidden />
            {t("log.export")}
          </a>
        }
      >
        <form method="get" className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label={t("log.filters")}>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("log.key")}
            <select name="chiave" className={field} defaultValue={filters.keyId ?? ""}>
              <option value="">{t("log.allKeys")}</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("log.status")}
            <select name="stato" className={field} defaultValue={filters.status ?? ""}>
              <option value="">{t("log.allStatuses")}</option>
              {AUDIT_STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {t(`log.statusFilter.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("log.operation")}
            <input name="operazione" className={field} defaultValue={filters.operation ?? ""} placeholder="customers.get" />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("log.from")}
            <input name="dal" type="date" className={field} defaultValue={filters.from ?? ""} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("log.to")}
            <input name="al" type="date" className={field} defaultValue={filters.to ?? ""} />
          </label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
            <button type="submit" className={cn(buttonVariants(), "h-11 md:h-8")}>
              {t("log.filter")}
            </button>
            <Link href="/impostazioni/api/registro" className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              {t("log.reset")}
            </Link>
          </div>
        </form>

        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("log.empty")}</p>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("log.when")}</TableHead>
                  <TableHead>{t("log.key")}</TableHead>
                  <TableHead>{t("log.operation")}</TableHead>
                  <TableHead>{t("log.resource")}</TableHead>
                  <TableHead>{t("log.status")}</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead className="text-right">ms</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(r.at, locale)}</TableCell>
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

        <nav aria-label={t("log.pages")} className="mt-4 flex items-center justify-between gap-2 text-sm">
          {page > 1 ? (
            <Link href={`/impostazioni/api/registro${qs({ pagina: page - 1 })}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              {t("log.newer")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">{t("log.page", { page })}</span>
          {more ? (
            <Link href={`/impostazioni/api/registro${qs({ pagina: page + 1 })}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              {t("log.older")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </SettingsCard>
      <p className="text-sm text-muted-foreground">
        <Link href="/impostazioni/api" className="underline underline-offset-2">
          {t("log.back")}
        </Link>
      </p>
    </div>
  );
}
