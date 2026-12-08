import { Search, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NewCustomerDialog } from "@/components/customer/new-customer-dialog";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { getFormat, getT } from "@/i18n/server";
import type { Translator } from "@/i18n/translate";
import customersPages from "@/i18n/messages/customers-pages";
import { requireUser } from "@/lib/session";
import { listCustomers, type CustomerListRow } from "@/server/customers";

type PagesT = Translator<typeof customersPages.it>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(customersPages);
  return { title: t("list.metaTitle") };
}

const title = (c: CustomerListRow) => (c.kind === "azienda" && c.companyName ? c.companyName : c.name);

function Jobs({ c, t }: { c: CustomerListRow; t: PagesT }) {
  if (c.jobCount === 0) return <span className="text-muted-foreground">{t("list.noJobs")}</span>;
  return (
    <span>
      {t.plural("list.jobs", c.jobCount)}
      {c.openJobs > 0 && <span className="text-muted-foreground">{t.plural("list.open", c.openJobs)}</span>}
    </span>
  );
}

/** Customers: searchable list (GET `?q=`, works without JS). */
export default async function ClientiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser();
  const t = await getT(customersPages);
  const fmt = await getFormat();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const rows = listCustomers(getDb(), q);

  return (
    <>
      <PageHeader title={t("list.title")} actions={<NewCustomerDialog />} />
      <form role="search" action="/clienti" className="mb-4 flex max-w-xl gap-2">
        <Input
          name="q"
          type="search"
          defaultValue={q}
          aria-label={t("list.searchLabel")}
          placeholder={t("list.searchPlaceholder")}
          className="h-11 md:h-9"
          autoComplete="off"
          enterKeyHint="search"
        />
        <Button type="submit" variant="outline" className="h-11 md:h-9">
          <Search aria-hidden />
          {t("list.search")}
        </Button>
      </form>
      {q && (
        <p className="mb-3 text-sm text-muted-foreground">
          {rows.length === 0 ? t("list.noneFor", { query: q }) : t.plural("list.foundFor", rows.length, { query: q })} ·{" "}
          <Link href="/clienti" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline md:min-h-0">
            {t("list.showAll")}
          </Link>
        </p>
      )}
      {rows.length === 0 ? (
        !q && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Users className="size-6" aria-hidden />
            </span>
            <p className="font-medium">{t("list.emptyTitle")}</p>
            <p className="max-w-xs text-sm text-muted-foreground">{t("list.emptyHint")}</p>
          </div>
        )
      ) : (
        <>
          <ul className="divide-y rounded-lg border md:hidden">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/clienti/${c.id}`} className="block space-y-0.5 px-3 py-3 active:bg-muted/60">
                  <span className="block truncate font-medium">{title(c)}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {[c.kind === "azienda" && c.companyName ? c.name : null, c.phone, c.email].filter(Boolean).join(" · ")}
                  </span>
                  <span className="block text-xs">
                    <Jobs c={c} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>{t("list.columns.client")}</TableHead>
                  <TableHead>{t("list.columns.phone")}</TableHead>
                  <TableHead>{t("list.columns.email")}</TableHead>
                  <TableHead>{t("list.columns.jobs")}</TableHead>
                  <TableHead className="text-right">{t("list.columns.last")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} className="relative">
                    <TableCell className="max-w-64 truncate">
                      <Link href={`/clienti/${c.id}`} className="font-medium underline-offset-4 after:absolute after:inset-0 hover:underline">
                        {title(c)}
                      </Link>
                      {c.kind === "azienda" && c.companyName && <span className="ml-2 text-muted-foreground">{c.name}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{c.phone ?? "—"}</TableCell>
                    <TableCell className="max-w-56 truncate">{c.email ?? "—"}</TableCell>
                    <TableCell>
                      <Jobs c={c} t={t} />
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground tabular-nums">
                      {c.lastJobAt ? fmt.date(c.lastJobAt) : "—"}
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
